// =============================================================================
// Statements a figure misleads without (the December 2026 pilot): an acquisition inside the trailing figures, which
// Fidelity National's memo argued from as growth, and why peers lead, which Caterpillar's left out. On frozen inputs.
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acquisitionSinceYearEnd } from "@/data/mapping/acquisitions";
import type { CompanyFinancials } from "@/data/model";
import { fillSlots, memoInputFor, type MemoWorkspace } from "@/workspace/memoAtoms";
import { memoEvidence, memoPrompt, memoRelations, type MemoEvidence } from "@/workspace/memoRelations";

const { companies }: { companies: Record<string, { workspace: MemoWorkspace }> } = JSON.parse(readFileSync(join(__dirname, "../fixtures/memoRelations/dec18.json"), "utf8"));
/** A company's evidence with its filed figures changed first. */
function evidence(ticker: string, change: (company: CompanyFinancials) => void = () => undefined): MemoEvidence {
  const workspace = structuredClone(companies[ticker]!.workspace);
  change(workspace.company);
  const e = memoEvidence("operating", memoInputFor(workspace));
  if (!e.ok) throw new Error(e.refused.reason);
  return e;
}
const statement = (e: MemoEvidence, kind: string) => e.statements.find((s) => s.kind === kind);
const said = (e: MemoEvidence) => { const s = statement(e, "trailing-acquisition"); return s && fillSlots(s.text, new Map(e.atoms.map((a) => [a.key, a]))); };

/** The warning as the data layer words it, for a deal closed on `day`. */
const warned = (day: string) => (company: CompanyFinancials) => {
  const line = (value: number) => ({ value, source: { kind: "derived", formula: "Test." } });
  const sheets = { annual: { balanceSheets: [{ date: "2025-12-31", totalDebt: line(5e9), totalAssets: line(36e9) }] }, ltm: { balanceSheet: { date: "2026-11-30", totalDebt: line(12e9) } } } as unknown as CompanyFinancials;
  const filings = { form: ["8-K"], accessionNumber: ["0000000000-26-000001"], filingDate: [day], reportDate: [day], items: ["2.01"], primaryDocDescription: ["CURRENT REPORT"] };
  company.warnings.push(acquisitionSinceYearEnd(sheets, filings)!);
};
/** Goodwill and intangibles on the latest sheet, set to a share of the assets a year before above what stood there then. */
const bought = (goodwill: number, intangibles = 0) => (company: CompanyFinancials) => {
  const after = company.ltm.balanceSheet!, before = company.quarterly.balanceSheets.find((s) => s.date === "2025-09-30")!;
  const own = (sheet: typeof after, share: number, key: "goodwill" | "intangibleAssets") => ({ ...sheet[key]!, value: before[key]!.value! + share * before.totalAssets!.value! });
  const next = { ...after, goodwill: own(after, goodwill, "goodwill"), intangibleAssets: own(after, intangibles, "intangibleAssets") };
  company.ltm.balanceSheet = next;
  company.annual.balanceSheets = company.annual.balanceSheets.map((s) => (s.date === next.date ? next : s));
};

describe("an acquisition in the trailing figures", () => {
  it("is dated from the data layer's own warning, and stands with every trailing figure and the values worked out from them", () => {
    const e = evidence("ANET", warned("2026-01-09"));
    expect(said(e)).toBe("An acquisition completed on Jan 9, 2026 is in trailing revenue and earnings only from that date, while the latest balance sheet already carries what was paid for it. Trailing revenue growth includes the acquired revenue.");
    const keys = statement(e, "trailing-acquisition")!.statedWith!;
    expect(keys).toEqual(expect.arrayContaining(["company.revenueGrowth", "company.revenue", "company.ebitda", "peers.evEbitda.value.median"]));
    // The forecast, the price and the buyout are not read off the trailing year's growth.
    expect(keys.filter((key) => /^(?:dcf|market|lbo|history)\./.test(key))).toEqual([]);
    for (const key of keys) expect(e.atoms.some((a) => a.key === key), key).toBe(true);
  });

  it("completed after the trailing period, is in none of it, and qualifies only the values its funding is taken off", () => {
    const e = evidence("ANET", warned("2026-11-16"));
    expect(said(e)).toBe("An acquisition completed on Nov 16, 2026 is in none of the trailing figures, which end before it.");
    const keys = statement(e, "trailing-acquisition")!.statedWith!;
    expect(keys).toContain("peers.evEbitda.value.median");
    expect(keys.filter((key) => key.startsWith("company."))).toEqual([]);
  });

  it("is read from the balance sheets where no filing dates it, and then qualifies growth alone", () => {
    const e = evidence("ANET", bought(0.1, 0.06));
    expect(said(e)).toBe("Trailing revenue growth includes acquired revenue: goodwill and intangibles rose with an acquisition in the year to Sep 30, 2026.");
    expect(statement(e, "trailing-acquisition")!.statedWith).toEqual(["company.revenueGrowth"]);
  });

  it.each<[string, (company: CompanyFinancials) => void]>([
    ["nothing was bought", () => undefined],
    ["goodwill and intangibles together rose by no more than the growth estimate's threshold", bought(0.1, 0.04)],
    ["only intangibles rose, as with a licence", bought(0.04, 0.3)],
    ["goodwill is on one sheet alone, which is no movement", (company) => { bought(0.2)(company); for (const s of [...company.quarterly.balanceSheets, ...company.annual.balanceSheets]) if (s.date === "2025-09-30") s.goodwill = null as never; }],
  ])("is not stated where %s", (_, change) => {
    const e = evidence("ANET", change);
    expect(said(e)).toBeUndefined();
    expect(e.atoms.some((a) => a.key.startsWith("company.acquisition"))).toBe(false);
  });

  it("is a statement the writer can cite, and one more pass changes nothing", () => {
    const e = evidence("ANET", warned("2026-01-09"));
    expect(memoPrompt(e)).toMatch(/\nS\d+ An acquisition completed on \{F\d+\} is in trailing revenue/);
    expect(memoRelations(e)).toEqual(e);
    // The relations and the reviewer's notes are what they were, with the warning's own note beside them.
    const plain = evidence("ANET");
    expect(e.relations).toEqual(plain.relations);
    expect(e.context.length).toBeGreaterThanOrEqual(plain.context.length);
  });
});

describe("why peers lead", () => {
  it("stands with the first value of either method, only where peers lead", () => {
    const keys = statement(evidence("CAT"), "lead")!.statedWith!;
    expect(keys).toEqual(expect.arrayContaining(["dcf.value.base", "peers.priceEarnings.value.median"]));
    expect(keys.filter((key) => !/^(?:peers\.\w+|dcf)\.value\./.test(key))).toEqual([]);
    expect(statement(evidence("ANET"), "lead")?.statedWith).toBeUndefined();
  });
});
