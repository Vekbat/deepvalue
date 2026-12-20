import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import type { calculateSecurities } from "./construct";
import type { Updates } from "./liveFilings";
import type { Check } from "./pendingFilings";

type Market = ReturnType<typeof calculateSecurities> & { rates: unknown };
export type Finding = NonNullable<Check["reconciliation"]>;

/**
 * Run the real model reconciliation before accepting a batch of mapped reports. Workspace assembly
 * imports its reference files once per process. An isolated copy lets the trial regenerate peers and
 * read the new closes, rates and leverage without touching the published baseline or its module caches.
 * Only findings attributed to mapped members can reject a report. A failed process without a complete
 * reconciliation, or a failure in a shared input, still stops the run.
 */
export function auditMapped(mapped: Updates, market?: Market, root = process.cwd()) {
  const findings = new Map<string, Finding>();
  if (!Object.keys(mapped).length) return findings;
  const cwd = mkdtempSync(join(tmpdir(), "mapped-models-"));
  try {
    for (const path of ["src", "scripts", "tsconfig.json", "package.json"])
      cpSync(join(root, path), join(cwd, path), { recursive: true });
    symlinkSync(join(process.cwd(), "node_modules"), join(cwd, "node_modules"), "dir");
    const file = (path: string) => join(cwd, "src/data", path + ".json");
    const put = (path: string, data: unknown) => writeFileSync(file(path), JSON.stringify(data) + "\n");
    if (market) {
      for (const [t, snapshot] of Object.entries(market.snapshots)) put("demo/" + t, snapshot);
      put("demo/peers", market.peers);
      put("reference/yields", market.rates);
      put("reference/betas", market.betas);
      put("reference/listedMinorities", market.minorities);
      put("universe/manifest", market.members);
    }
    for (const [ticker, financials] of Object.entries(mapped)) {
      assert(/^[A-Z][A-Z0-9-]{0,9}$/.test(ticker) && ticker === financials.identity.ticker);
      const snapshot: CompanySnapshot = JSON.parse(readFileSync(file("demo/" + ticker), "utf8"));
      put("demo/" + ticker, { ...snapshot, financials });
    }
    const options = { cwd, timeout: 600_000, env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd,
      DATA_MODE: "demo", NODE_OPTIONS: '--require="' + join(cwd, "scripts/refresh/offline.cjs") + '"' } };
    const args = ["--conditions=react-server", "--import", "tsx"];
    execFileSync(process.execPath, [...args, "scripts/universe/peer-multiples.ts"], options);
    execFileSync(process.execPath, [...args, "scripts/universe/lens-figures.ts", "--multiples-only"], options);
    const out = join(cwd, "audit.json");
    const run = spawnSync(process.execPath, [...args, "scripts/refresh/reconcile.ts", "--out", out], options);
    if (run.error) throw run.error;
    assert(run.status === 0 || run.status === 1, "Interrupted mapping audit");
    if (run.stderr.length) process.stderr.write(run.stderr);
    const report: Awaited<ReturnType<typeof import("./reconcile").reconcile>> = JSON.parse(readFileSync(out, "utf8"));
    assert(run.status === (report.ok ? 0 : 1) && (report.ok || report.issues.length), "Incomplete mapping audit");
    for (const t of Object.keys(mapped)) {
      assert(report.companies.some(c => c.ticker === t), t + " was not reconciled");
      const issue = report.issues.find(i => i.ticker === t);
      if (issue) findings.set(t, {gate: issue.gate, period: issue.period});
    }
    return findings;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
