// =============================================================================
// Statements a figure misleads without (the December 2026 pilot): an acquisition inside the trailing figures, which
// Fidelity National's memo argued from as growth, and why peers lead, which Caterpillar's left out. On frozen inputs.
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acquisitionSinceYearEnd, plusDays } from "@/data/mapping/acquisitions";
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

/** The warning as the data layer words it, for a deal closed on `day` and reported under this title. */
const warned = (day: string, title = "CURRENT REPORT", dated = true) => (company: CompanyFinancials) => {
  const line = (value: number) => ({ value, source: { kind: "derived", formula: "Test." } });
  const sheets = { annual: { balanceSheets: [{ date: "2025-12-31", totalDebt: line(5e9), totalAssets: line(36e9) }] }, ltm: { balanceSheet: { date: "2026-11-30", totalDebt: line(12e9) } } } as unknown as CompanyFinancials;
  const filings = { form: ["8-K"], accessionNumber: ["0000000000-26-000001"], filingDate: [day], reportDate: [dated ? day : ""], items: ["2.01"], primaryDocDescription: [title] };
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
  const partial = "is in trailing revenue and earnings only from that date, while the latest balance sheet already carries what was paid for it. Trailing revenue growth includes the acquired revenue.";
  const stands = (e: MemoEvidence) => statement(e, "trailing-acquisition")!.statedWith!;

  it("is dated from the data layer's own warning, and stands with every figure worked out from the trailing year or the net debt", () => {
    const e = evidence("ANET", warned("2026-01-09"));
    expect(said(e)).toBe(`An acquisition completed on Jan 9, 2026 ${partial}`);
    // The margin and the buyout's entry multiple are partial-year figures too (Astra's review, B3), and the forecast starts from trailing revenue.
    expect(stands(e)).toEqual(expect.arrayContaining(["company.revenueGrowth", "company.revenue", "company.ebitda", "company.ebitdaMargin", "company.netIncome", "peers.evEbitda.value.median", "peers.priceEarnings.value.median", "lbo.entryMultiple", "dcf.value.base"]));
    // The price, the multiples of others and what the model assumes are not.
    expect(stands(e).filter((key) => /^(?:market|history|dcf\.(?:growth|margin|wacc$|terminal))|\.(?:median|count|premium)$/.test(key) && !/value\.median$/.test(key))).toEqual([]);
    for (const key of stands(e)) expect(e.atoms.some((a) => a.key === key), key).toBe(true);
  });

  it("is dated whatever its filing is titled, and stated without a day where the filing gives none", () => {
    expect(said(evidence("ANET", warned("2026-01-09", "Acquisition of Example Corp.")))).toBe(`An acquisition completed on Jan 9, 2026 ${partial}`);
    const undated = `${partial.replace("that date", "its completion")}`;
    expect(said(evidence("ANET", warned("2026-02-09", "CURRENT REPORT", false)))).toBe(`An acquisition reported on Feb 9, 2026 ${undated}`);
    const e = evidence("ANET", warned("2026-02-09", "Acquisition of Example Corp.", false));
    expect(said(e)).toBe(`An acquisition reported on Feb 9, 2026 ${undated}`);
    expect(stands(e)).toContain("company.ebitdaMargin");
  });

  it("takes the day from the warning's own field, and from its words where it was saved before that field", () => {
    const from = (change: (w: CompanyFinancials["warnings"][number]) => void) => said(evidence("ANET", (company) => { warned("2026-01-09")(company); change(company.warnings.at(-1)!); }));
    expect(from((w) => { w.message = w.message.replace("completed on 2026-01-09", "of another business"); })).toBe(`An acquisition completed on Jan 9, 2026 ${partial}`);
    expect(from((w) => { delete w.event; })).toBe(`An acquisition completed on Jan 9, 2026 ${partial}`);
  });

  // The latest statements can be of two dates: annual earnings stand in where the quarters do not add up. ANET's trailing period ends Sep 30, 2026.
  it.each<[string, string, string, string, boolean]>([
    ["wholly after the earnings end", "2026-10-11", "2026-11-30", "is not in trailing revenue and earnings, which end before it, while the latest balance sheet already carries what was paid for it.", false],
    ["on either side of the earnings' end", "2026-10-10", "2026-11-30", "is in trailing revenue and earnings only from its completion, if at all, while the latest balance sheet already carries what was paid for it.", true],
    ["by the earnings' end", "2026-09-30", "2026-11-30", `is in trailing revenue and earnings only from its completion, while the latest balance sheet already carries what was paid for it. Trailing revenue growth includes the acquired revenue.`, true],
  ])("without a closing day, says only what its bounds prove: %s", (_, filed, sheet, text, trailing) => {
    const e = evidence("ANET", (company) => { warned(filed, "Acquisition of Example Corp.", false)(company); company.ltm.balanceSheet = { ...company.ltm.balanceSheet!, date: sheet }; });
    expect(said(e)).toBe(`An acquisition reported on ${new Date(filed).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })} ${text}`);
    expect(stands(e)).toContain("dcf.value.base");
    expect(stands(e).includes("company.ebitdaMargin")).toBe(trailing);
  });
  it("without a closing day, is not stated where the balance sheet's own date falls inside its bounds", () => {
    const e = evidence("ANET", (company) => { warned("2026-10-05", "CURRENT REPORT", false)(company); company.ltm.balanceSheet = { ...company.ltm.balanceSheet!, date: plusDays("2026-10-05", -1) }; });
    expect(said(e)).toBeUndefined();
  });

  /** ANET's latest sheet is Sep 30, 2026, as its trailing period. */
  const closedAfter = (sheet: string) => evidence("ANET", (company) => { warned("2026-11-16")(company); company.ltm.balanceSheet = { ...company.ltm.balanceSheet!, date: sheet }; });
  it("completed after the trailing period and the latest balance sheet, is said to be in neither, and qualifies only what net debt is in", () => {
    const e = closedAfter("2026-09-30");
    expect(said(e)).toBe("An acquisition completed on Nov 16, 2026 is in neither trailing revenue and earnings nor the latest balance sheet: both predate it.");
    expect(stands(e)).toEqual(expect.arrayContaining(["peers.evEbitda.value.median", "dcf.value.base", "company.claims"]));
    // No debt is in a value on earnings, a margin or a growth rate.
    expect(stands(e).filter((key) => /priceEarnings|^company\.(?!claims)|premium/.test(key))).toEqual([]);
  });
  it("completed between the two, is on the balance sheet alone", () => {
    const e = closedAfter("2026-11-30");
    expect(said(e)).toBe("An acquisition completed on Nov 16, 2026 is not in trailing revenue and earnings, which end before it, while the latest balance sheet already carries what was paid for it.");
    expect(stands(e)).toEqual(stands(closedAfter("2026-09-30")));
  });

  it("is only suggested by the balance sheets where no filing reports one: what rose is said, and that growth may include it", () => {
    const e = evidence("ANET", bought(0.1, 0.06));
    expect(said(e)).toBe("Goodwill and intangible assets together rose in the year to Sep 30, 2026, so trailing revenue growth may include acquired revenue.");
    expect(stands(e)).toEqual(["company.revenueGrowth"]);
    expect(e.atoms.find((a) => a.key === "company.goodwillDate")!.phrase).toBe("the balance sheet that shows the rise in goodwill");
  });
  it("names intangibles only where both sheets state them", () => {
    const e = evidence("ANET", (company) => { bought(0.2)(company); company.ltm.balanceSheet = { ...company.ltm.balanceSheet!, intangibleAssets: null as never }; company.annual.balanceSheets = company.annual.balanceSheets.filter((s) => s.date !== "2026-09-30"); });
    expect(said(e)).toBe("Goodwill rose in the year to Sep 30, 2026, so trailing revenue growth may include acquired revenue.");
  });

  it.each<[string, (company: CompanyFinancials) => void]>([
    ["nothing was bought", () => undefined],
    ["goodwill and intangibles together rose by no more than the growth estimate's threshold", bought(0.1, 0.04)],
    ["only intangibles rose, as with a licence", bought(0.04, 0.3)],
    ["goodwill is on one sheet alone, which is no movement", (company) => { bought(0.2)(company); for (const s of [...company.quarterly.balanceSheets, ...company.annual.balanceSheets]) if (s.date === "2025-09-30") s.goodwill = null as never; }],
  ])("is not stated where %s", (_, change) => {
    const e = evidence("ANET", change);
    expect(said(e)).toBeUndefined();
    expect(e.atoms.some((a) => /^company\.(?:acquisition|goodwill)/.test(a.key))).toBe(false);
  });

  it("is still suggested by the balance sheets where a warning's words cannot be read", () => {
    const e = evidence("ANET", (company) => { bought(0.1, 0.06)(company); company.warnings.push({ code: "acquisition-since-year-end", severity: "warning", message: "Reworded.", period: "LTM" }); });
    expect(said(e)).toBe("Goodwill and intangible assets together rose in the year to Sep 30, 2026, so trailing revenue growth may include acquired revenue.");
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

describe("which figures an acquisition moves", () => {
  const values = (workspace: MemoWorkspace) => { const e = memoEvidence("operating", memoInputFor(workspace)); if (!e.ok) throw new Error(e.refused.reason); return new Map(e.atoms.flatMap((a) => ("value" in a ? [[a.key, a.value] as const] : []))); };
  type Line = { value?: number } | null | undefined;
  const move = (o: object, by: (value: number) => number, only: (key: string) => boolean = (key) => !/shares|rate/i.test(key)) => { for (const [key, line] of Object.entries(o) as [string, Line][]) if (only(key) && typeof line?.value === "number") line.value = by(line.value); };
  /** Every figure that changes when the model runs again with its assumptions held and this input moved. */
  const moved = (ticker: string, change: (w: MemoWorkspace) => void) => {
    const before = values(structuredClone(companies[ticker]!.workspace)), workspace = structuredClone(companies[ticker]!.workspace);
    change(workspace);
    const after = values(workspace);
    return [...before].filter(([key, x]) => after.has(key) && Math.abs(after.get(key)! - x) > 1e-9 * Math.max(1, Math.abs(x))).map(([key]) => key);
  };
  const cases = ["ANET", "ABT", "AMAT", "CARR", "DELL", "MOS"];
  // Read from a note on the starting assumptions, and restated with them.
  const noted = (key: string) => key.startsWith("history.");

  /** What the statement stands with in the final evidence, the figures the relations add included, for a deal in both statements or in neither. */
  const stands = (ticker: string, day: string) => {
    const e = evidence(ticker, (company) => { warned("2026-01-09")(company); company.warnings.at(-1)!.event = day; });
    return new Set(statement(e, "trailing-acquisition")!.statedWith);
  };

  it.each(cases)("is every figure that moves with trailing revenue and earnings: %s", (ticker) => {
    const keys = moved(ticker, ({ company }) => { for (const s of [company.ltm.incomeStatement!, ...company.quarterly.incomeStatements.slice(-4)]) move(s, (x) => x * 1.01); }), held = stands(ticker, "2026-01-09");
    expect(keys.filter((key) => !held.has(key) && !noted(key))).toEqual([]);
    for (const key of ["company.revenue", "dcf.value.base", "peers.evEbitda.value.median"]) expect(keys).toContain(key);
  });
  it.each(cases)("is every figure that moves with the latest net debt, and nothing on earnings alone: %s", (ticker) => {
    const keys = moved(ticker, ({ company, defaults }) => { move(company.ltm.balanceSheet!, (x) => x + 1e9, (key) => key === "totalDebt"); defaults.dcf.netDebt += 1_000; }), held = stands(ticker, "2027-06-30");
    expect(keys.filter((key) => !held.has(key))).toEqual([]);
    for (const key of ["company.claims", "dcf.value.base"]) expect(keys).toContain(key);
    expect([...keys, ...held].filter((key) => /priceEarnings/.test(key))).toEqual([]);
  });
  it("counts the figures the relations add: the share of the gap a discount rate closes moves with both", () => {
    const e = evidence("ANET", warned("2026-01-09"));
    expect(e.atoms.some((a) => a.key === "dcf.waccGap.closed")).toBe(true);
    for (const day of ["2026-01-09", "2027-06-30"]) expect(stands("ANET", day)).toContain("dcf.waccGap.closed");
    // Read again, it is neither lost nor added twice, and it goes where the inputs it is worked out from are not affected.
    expect(memoRelations(e).statements).toEqual(e.statements);
    const only = { ...e, statements: e.statements.map((s) => (s.statedWith ? { ...s, statedWith: ["company.revenueGrowth", "dcf.waccGap.closed"] } : s)) };
    expect(statement(memoRelations(only), "trailing-acquisition")!.statedWith).toEqual(["company.revenueGrowth"]);
  });
});

describe("why peers lead", () => {
  it("stands with the first value of either method, only where peers lead", () => {
    const keys = statement(evidence("CAT"), "lead")!.statedWith!;
    expect(keys).toEqual(expect.arrayContaining(["dcf.value.base", "peers.priceEarnings.value.median"]));
    // And with the share of the gap between them and the price that a discount rate closes.
    expect(keys.filter((key) => !/^(?:peers\.\w+|dcf)\.value\./.test(key) && key !== "dcf.waccGap.closed")).toEqual([]);
    expect(statement(evidence("ANET"), "lead")?.statedWith).toBeUndefined();
  });
});
