// `npm run memos:slots -- request` on several companies, one of which cannot be drafted (scripts/memos/slotRequest.ts):
// it is said and left out, and the others are still written. Company loading is a stand-in; no key, no network.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../src/workspace/load", () => ({ loadCompany: async (ticker: string) => ticker === "XXB" ? { ok: false, failure: { kind: "not-found" } }
  : { ok: true, kind: "operating", data: { withheld: ticker === "XXC", company: { identity: { name: `Example ${ticker}` } } } } }));
vi.mock("../../src/workspace/memoRelations", async (original) => ({ ...await original<object>(), workspaceEvidence: (_: string, data: { withheld: boolean }) => data.withheld
  ? { ok: false, refused: { code: "withheld", reason: "The valuation is withheld" } } : evidence.AMAT }));

import { slotCommand } from "../../scripts/memos/slotRequest";
import type { SlotSubject } from "../../scripts/memos/slotPrompt";

const evidence = vi.hoisted(() => ({}) as Record<string, SlotSubject["evidence"]>);

it("skips a company it cannot draft, says why, and writes the others", async () => {
  evidence.AMAT = (await import("../helpers/memoProbe")).examples()[0]!.evidence;
  const out = mkdtempSync(join(tmpdir(), "memo-slot-request-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    writeFileSync(join(out, "XXC.memo.json"), "{}"); // an older run's: it must not outlive the skip
    expect(await slotCommand(["request", "XXB", "XXA", "XXC", "XXD", "--out", out])).toBe(0);
    for (const ticker of ["XXA", "XXD"]) expect(JSON.parse(readFileSync(join(out, `${ticker}.subject.json`), "utf8"))).toMatchObject({ ticker, company: `Example ${ticker}` });
    for (const name of ["XXB.subject.json", "XXC.subject.json", "XXC.memo.json"]) expect(existsSync(join(out, name)), name).toBe(false);
    const said = log.mock.calls.flat().join("\n");
    expect(said).toMatch(/XXB: skipped\. XXB did not load: not-found/);
    expect(said).toMatch(/XXC: skipped\. XXC has no slot evidence \(withheld\): The valuation is withheld/);
    expect(await slotCommand(["request", "XXB", "XXC", "--out", out])).toBe(2);
  } finally {
    log.mockRestore();
    rmSync(out, { recursive: true, force: true });
  }
}, 60_000);
