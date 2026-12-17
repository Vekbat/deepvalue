// The filing reader's backtest (scripts/refresh/filingReaderBacktest.ts): which reviewed December filings it reads, how
// it prices them and how it judges a decision against the reviewer's; and its dry run, offline from saved documents,
// which sends nothing. The paid mode is not run here: it needs a key and the owner's approval.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backtestFilings, compare, estimate } from "../../scripts/refresh/filingReaderBacktest";
import { ReaderPacket } from "../../scripts/refresh/filingReader";
import { digest } from "@/data/contentDigest";
import { COMPARABLES, packet } from "../helpers/filingReader";

const tally = (rows: { reviewer: string }[]) => rows.reduce<Record<string, number>>((t, r) => ({ ...t, [r.reviewer]: (t[r.reviewer] ?? 0) + 1 }), {});

describe("the filing reader's backtest", () => {
  it("reads the weekly reader's own December candidates, or with --all every member 8-K, each with the reviewer's decision", () => {
    const filings = backtestFilings();
    // The same 35 the replay a week later reads (filingReaderReplay.test.ts).
    expect(tally(filings)).toEqual({ authorization: 2, commitment: 2, declared: 6, "filed-basis": 7, governance: 8, guidance: 4, pending: 4, reconciled: 2 });
    const all = backtestFilings(true);
    expect(all.length).toBeGreaterThan(filings.length);
    expect(all.every(f => /^8-K(\/A)?$/.test(f.event.form))).toBe(true);
    // With --all it also faces the filings the reviewer withheld, Costco's results release among them.
    expect(all.some(f => f.symbol === "COST" && f.event.accession === "0000909832-26-000181" && f.reviewer === "withhold")).toBe(true);
    for (const f of all) expect(f.sources.length).toBeGreaterThan(0);
  });

  it("calls unsafe only a filing published that the reviewer withheld or noted", () => {
    const outcomes = ["clear", "note", "withhold"] as const;
    const verdicts = (reviewer: "governance" | "filed-basis" | "withhold") => outcomes.map(outcome => compare({ outcome }, reviewer));
    expect(verdicts("governance")).toEqual(["agrees", "stricter", "stricter"]);
    expect(verdicts("filed-basis")).toEqual(["unsafe", "agrees", "stricter"]);
    expect(verdicts("withhold")).toEqual(["unsafe", "unsafe", "agrees"]);
  });

  it("prices a run at most by every read's ceiling, and as expected at the cost estimate's central rates", () => {
    const text = "On December 15, 2026, the Company completed the issuance of $2 billion aggregate principal amount of senior notes.";
    const long = "<p>" + "The Company reported revenue of $1.1 billion and operating income of $300 million. ".repeat(4000) + "</p>";
    const packets = [packet(text, null), packet(text, long, { event: { ...packet(text, null).event, accession: "0000796343-26-000202" } })];
    const missing = ReaderPacket.parse({ ...packets[0]!, primary: undefined, exhibit: undefined, missing: "a document it links to is not on sec.gov",
      event: { ...packets[0]!.event, accession: "0000796343-26-000203" }, eventDigest: digest({ symbol: "ADBE", event: { ...packets[0]!.event, accession: "0000796343-26-000203" } }) });
    const cost = estimate([...packets, missing], COMPARABLES);
    expect([cost.filings, cost.missing]).toEqual([2, 1]);
    expect(cost.rows[1]!.truncated).toBe(true);
    expect(cost.worstCase).toBeGreaterThan(cost.firstCeilings);
    expect(cost.central).toBeLessThan(cost.firstCeilings);
    // The long exhibit is sent only up to its cap: its first read costs at most about $0.13, not a dollar.
    expect(cost.rows[1]!.first).toBeLessThan(0.15);
  });

  it("dry-runs offline from saved documents, and sends nothing without --confirm-spend, a key and no stop", () => {
    const dir = mkdtempSync(join(tmpdir(), "filing-backtest-"));
    try {
      const filings = backtestFilings();
      writeFileSync(join(dir, "packets.json"), JSON.stringify(filings.map(f =>
        packet("On " + f.event.filed + ", the Board of Directors of the Company approved an amendment to the bylaws.", null, f))));
      const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath,
        ["--conditions=react-server", "--import", "tsx", "scripts/refresh/filingReaderBacktest.ts", "--dir", dir, ...args],
        { encoding: "utf8", timeout: 120_000, env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: dir, ...env } });
      const dry = run([]);
      expect(dry.status, dry.stderr).toBe(0);
      expect(dry.stdout).toContain("35 reviewed December filing(s) the weekly reader would read; 35 with documents, 0 without.");
      expect(dry.stdout).toContain("Dry run: nothing was sent to Anthropic.");
      const saved = JSON.parse(readFileSync(join(dir, "estimate.json"), "utf8")) as { filings: number; worstCase: number };
      expect(saved.filings).toBe(35);
      expect(saved.worstCase).toBeLessThan(60);
      const keyless = run(["--confirm-spend"]);
      expect([keyless.status, keyless.stderr.trim()]).toEqual([2, "Filing reader backtest: ANTHROPIC_API_KEY is not set: nothing is sent"]);
      const stopped = run(["--confirm-spend"], { DEEPVALUE_STOP: "true", ANTHROPIC_API_KEY: "sk-ant-test-not-used" });
      expect([stopped.status, stopped.stderr.trim()]).toEqual([2, "Filing reader backtest: DEEPVALUE_STOP is true: nothing is sent"]);
      expect(run(["--max-dollars", "100"]).stderr).toContain("--max-dollars must be more than 0 and at most 60");
      expect(run(["--all"]).stderr).toContain("Set SEC_CONTACT_EMAIL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
