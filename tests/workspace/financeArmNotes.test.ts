// =============================================================================
// Every margin and every net debt a starting-assumption note gives for the DCF is the DCF's own figure, for every
// operating company in the saved data (423 of the 500 on the Dec 18, 2026 snapshot; the other 77 are banks, insurers,
// REITs and sums of the parts, which have no DCF of this kind).
//
// Caterpillar, Deere and GM consolidate a captive finance arm. Their DCF takes the arm's EBITDA out of every projected
// year and nets the industrial business's own debt and cash (withFinanceArm and captiveDcf), so a note written on the
// consolidated figures does not describe it. Their notes give the default DCF's own figures, say that the arm is taken
// out, and call the consolidated figures consolidated.
//
// The expected values are the DCF engine's output, or worked here from the saved filings: never the note code's.
// =============================================================================

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { hasSnapshot, UNIVERSE } from "@/data/universe";
import type { DCFOutput } from "@/engines/dcf";
import type { FieldNote } from "@/engines/shared/defaults";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { buildWorkbook, DCF_ROW, SHEET } from "@/export/build";
import { evaluateWorkbook } from "@/export/formulas";
import { columnLetter, findSheet, shown } from "@/export/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import type { CaptiveFigures } from "@/workspace/kinds/operating";
import { captiveMarginNotes, evaluate, netDebtNote, type WorkspaceInputs, type WorkspaceResults } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { setDcfSetting, setShared } from "@/workspace/store";
import { dcfProjectionRows } from "@/workspace/tables/dcf";

vi.mock("server-only", () => ({}));
const { assembleWorkspace, loadCompany } = await import("@/workspace/load");

const M = 1_000_000;
const CAPTIVES = ["CAT", "DE", "GM"] as const;

interface Company {
  ticker: string;
  /** The statements the DCF runs on: as filed, with the starting EBITDA adjustments. */
  financials: HistoricalFinancials;
  inputs: WorkspaceInputs;
  notes: string[];
  fieldNotes: FieldNote[];
  base: DCFOutput;
  /** The net debt the base case's equity bridge takes off, in millions. */
  netDebt: number;
  hasArm: boolean;
  /** For the captives only: the whole workspace, to export. */
  workspace?: { data: WorkspaceData; results: WorkspaceResults };
}

const companies: Company[] = [];

function forCompany(ticker: string, data: WorkspaceData): Company {
  const { company, quote, defaults: inputs, notes, fieldNotes } = data;
  const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const results = evaluate(financials, quote, inputs);
  return {
    ticker, financials, inputs, notes, fieldNotes,
    base: results.dcf.base,
    netDebt: results.dcfAssumptions.base.netDebt,
    hasArm: results.financeArm != null,
    ...(results.financeArm ? { workspace: { data, results } } : {}),
  };
}

beforeAll(async () => {
  const source = resolveDataSources({ DATA_MODE: "demo" });
  for (const { ticker } of UNIVERSE.entries.filter(hasSnapshot)) {
    const w = await loadCompany(ticker, source);
    if (!w.ok) throw new Error(`${ticker} did not load: ${w.failure.kind}`);
    if (w.kind !== "operating") continue;
    companies.push(forCompany(ticker, w.data));
  }
}, 600_000);

// ── Reading what a note attributes to the DCF ──────────────────────────────

/** "1,324", "−7,575", "-5.2" as a number. */
const num = (text: string): number => Number(text.replace(/[−–]/g, "-").replaceAll(",", ""));
const decimalsOf = (text: string): number => text.split(".")[1]?.length ?? 0;
const NUMBER = String.raw`[−-]?[\d,]+(?:\.\d+)?`;

type Measure = "ebitdaMargin" | "ebitMargin" | "yearOneEbitda" | "netDebt";
interface Claim {
  measure: Measure;
  /** The projected years it is claimed for. */
  years: "first" | "last" | "every";
  /** As printed: a margin in percent, an amount in millions. */
  value: number;
  /** The rounding the note printed it with, in the claim's own units. */
  tolerance: number;
}

const claim = (measure: Measure, years: Claim["years"], printed: string): Claim => ({
  measure, years, value: num(printed), tolerance: 0.5 * 10 ** -decimalsOf(printed) + 1e-9,
});

/**
 * The margins a note attributes to the DCF's projection, or null when the note is not a shape this test knows: a new
 * kind of margin note must be taught here before it can pass. A note that gives margins only for the past (a year left
 * out, the twelve months set aside) or for the consolidated company, beside a DCF that takes a finance arm out, claims
 * nothing about the DCF.
 */
function marginClaims(note: string): Claim[] | null {
  let m: RegExpExecArray | null;
  // The default DCF of a consolidated captive, as its note gives it.
  if ((m = new RegExp(`^The default DCF's EBITDA margin runs from (${NUMBER})% in year one to (${NUMBER})% in the final year`).exec(note))) {
    return [claim("ebitdaMargin", "first", m[1]!), claim("ebitdaMargin", "last", m[2]!)];
  }
  if ((m = new RegExp(`^The default DCF's EBITDA margin is (${NUMBER})% in every year`).exec(note))) return [claim("ebitdaMargin", "every", m[1]!)];
  if (note.startsWith("The default DCF estimates industrial cash flow by removing ")) return [];
  // The consolidated company's margins, beside the DCF's: nothing about the DCF itself.
  if (note.startsWith("For the consolidated company, ")) return [];
  if ((m = new RegExp(`^Margins start at the last twelve months' \\(EBITDA (${NUMBER})% of revenue\\) and move in equal steps to the \\d+-year average \\((${NUMBER})%\\) by the final year`).exec(note))) {
    return [claim("ebitdaMargin", "first", m[1]!), claim("ebitdaMargin", "last", m[2]!)];
  }
  if ((m = new RegExp(`^Margins are (?:the last twelve months'|the latest year's) \\(EBITDA (${NUMBER})% of revenue\\)`).exec(note))) return [claim("ebitdaMargin", "every", m[1]!)];
  if ((m = new RegExp(`(?:^M|, and m)argins are the \\d+-year average's \\(operating margin (${NUMBER})%\\)`).exec(note))) return [claim("ebitMargin", "every", m[1]!)];
  if ((m = new RegExp(`^Year one's EBITDA of about (${NUMBER}) million \\(a (${NUMBER})% margin\\)`).exec(note))) {
    return [claim("yearOneEbitda", "first", m[1]!), claim("ebitdaMargin", "first", m[2]!)];
  }
  if ((m = /^Operating income is not available for any recent year; margins are placeholders \((\d+)% EBITDA\)/.exec(note))) return [claim("ebitdaMargin", "every", m[1]!)];
  // The past only: which years the margins are taken from, or a period left out of them.
  if (/^Margins (?:and the cycle tests )?use FY\d{4} to FY\d{4}, leaving out /.test(note)) return [];
  if (/^FY\d{4} \(EBITDA margin [−-]?\d+\.\d%\)(?: and FY\d{4} \(EBITDA margin [−-]?\d+\.\d%\))* (?:is|are) left out of the margins/.test(note)) return [];
  if (/^(?:The last twelve months'|FY\d{4}'s) EBITDA margin of [−-]?\d+\.\d% is left out of the starting margin/.test(note)) return [];
  return null;
}

// Only the debt assumptions from load.ts and lens.ts, never a figure in a coverage or hold notice.
const isDebtNote = (note: string) => /^(?:Net debt (?:is consolidated debt of |in the default DCF )|A managed care insurer,|Its long-term investments of )/.test(note);

function netDebtClaims(note: string, financials: HistoricalFinancials): Claim[] | null {
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const cash = ((sheet?.cashAndCashEquivalents ?? 0) + (sheet?.shortTermInvestments ?? 0)) / M;
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^Net debt in the default DCF is (${NUMBER}) million`).exec(note))) return [claim("netDebt", "every", m[1]!)];
  // Debt less the finance arm's receivables less cash and short-term investments: the arithmetic it states.
  if ((m = new RegExp(`^Net debt is consolidated debt of (${NUMBER}) million less the finance arm's receivables of (${NUMBER}) million \\(.*?\\), less cash and short-term investments\\.`).exec(note))) {
    return [{ measure: "netDebt", years: "every", value: num(m[1]!) - num(m[2]!) - cash, tolerance: 1 }];
  }
  // Long-term investments held against reserves are not cash: debt less cash and short-term investments only.
  if (/net debt is debt less cash and short-term investments only/.test(note)) {
    return [{ measure: "netDebt", years: "every", value: (sheet?.totalDebt ?? 0) / M - cash, tolerance: 0.5 }];
  }
  return null;
}

const pick = (base: DCFOutput, claimed: Claim): { label: string; values: number[] } | null => {
  const years = base.projectedFinancials;
  if (!years.length) return null;
  const chosen = claimed.years === "first" ? [years[0]!] : claimed.years === "last" ? [years.at(-1)!] : years;
  switch (claimed.measure) {
    case "ebitdaMargin": return { label: "EBITDA margin, %", values: chosen.map((y) => y.ebitdaMargin * 100) };
    case "ebitMargin": return { label: "EBIT margin, %", values: chosen.map((y) => y.ebitMargin * 100) };
    case "yearOneEbitda": return { label: "year one's EBITDA, millions", values: chosen.map((y) => y.ebitda) };
    case "netDebt": return null;
  }
};

/** Each note's claims checked against the company's base-case DCF: the failures, in words. */
function mismatches(c: Company): string[] {
  const out: string[] = [];
  const margins = c.fieldNotes.filter(n => n.field === "margins").map(n => n.message);
  const debt = c.notes.filter(isDebtNote);
  for (const note of [...margins, ...debt]) {
    const margin = margins.includes(note);
    if (margin && !c.notes.includes(note)) out.push(`${c.ticker}: missing margin note: ${note.slice(0, 90)}`);
    const claims = margin ? marginClaims(note) : netDebtClaims(note, c.financials);
    if (claims === null) {
      out.push(`${c.ticker}: unknown ${margin ? "margin" : "net debt"} note: ${note.slice(0, 90)}`);
      continue;
    }
    for (const claimed of claims) {
      if (!Number.isFinite(claimed.value)) {
        out.push(`${c.ticker}: a note's ${claimed.measure} could not be read: ${note.slice(0, 90)}`);
        continue;
      }
      if (claimed.measure === "netDebt") {
        if (Math.abs(claimed.value - c.netDebt) > claimed.tolerance) {
          out.push(`${c.ticker}: a note gives net debt of ${claimed.value.toFixed(0)} million; the DCF takes off ${c.netDebt.toFixed(0)} million`);
        }
        continue;
      }
      const actual = pick(c.base, claimed);
      if (!actual) {
        out.push(`${c.ticker}: a note gives a margin for a DCF with no projection`);
        continue;
      }
      const off = actual.values.find((value) => Math.abs(value - claimed.value) > claimed.tolerance);
      if (off !== undefined) {
        out.push(`${c.ticker}: a note gives ${actual.label} ${claimed.value} (${claimed.years}); the DCF has ${off.toFixed(2)}`);
      }
    }
  }
  return out;
}

describe("the starting-assumption notes against the DCF they describe", () => {
  it("reads every operating company in the saved data", () => {
    expect(companies.length).toBeGreaterThan(UNIVERSE.entries.filter(hasSnapshot).length / 2);
    expect(companies.filter((c) => c.hasArm).map((c) => c.ticker)).toEqual(expect.arrayContaining([...CAPTIVES]));
  });

  it("gives, for every operating company, only margins and net debt that equal the DCF's own", () => {
    const failures = companies.flatMap(mismatches);
    expect(failures).toEqual([]);
  });

  it("reads projected margins outside the captives and debt for every captive", () => {
    const read = companies.filter((c) => c.fieldNotes.some(n => n.field === "margins" && (marginClaims(n.message) ?? []).length > 0));
    // A fiscal year-end can leave many companies without any projection note. No fixed share is required.
    expect(read.some(c => !c.hasArm)).toBe(true);
    for (const c of companies.filter(c => c.hasArm)) expect(c.notes.some(isDebtNote), c.ticker).toBe(true);
  });
});

describe("assumption note variants", () => {
  it("distinguishes historical one-offs from projections, and ignores unrelated notices", () => {
    const messages = [
      "FY2021 (EBITDA margin -3.2%) and FY2023 (EBITDA margin 4.5%) are left out of the margins and the cycle test",
      "FY2025's EBITDA margin of 42.1% is left out of the starting margin",
    ];
    for (const message of messages) expect(marginClaims(message)).toEqual([]);
    const c = companies[0]!;
    const notes = [...messages, "A margin review concerns net debt of 123 million."];
    expect(mismatches({ ...c, notes, fieldNotes: messages.map(message => ({ field: "margins", message })) })).toEqual([]);
    expect(marginClaims("Margins are a new projection shape.")).toBeNull();
  });

  it("describes flat, changing and empty projections without inventing a margin", () => {
    const c = companies.find(c => c.ticker === "CAT")!;
    const arm = { ...c.workspace!.results.financeArm!, arm: "Example Finance", ebitdaShare: 0.02 };
    const write = (path: number[], prior?: string) => {
      const notes = prior ? [prior] : [];
      const fields: FieldNote[] = notes.map(message => ({ field: "margins", message }));
      const projectedFinancials = path.map(ebitdaMargin => ({ ...c.base.projectedFinancials[0]!, ebitdaMargin }));
      captiveMarginNotes(notes, fields, { ...c.base, projectedFinancials }, arm);
      expect(fields).toEqual([{ field: "margins", message: notes[0] }]);
      return notes[0]!;
    };
    expect(write([0.2, 0.2001])).toContain("The default DCF's EBITDA margin is 20.0% in every year");
    const fade = write([0.2, 0.21], "Margins start at the last twelve months' (EBITDA 22.0% of revenue).");
    expect(fade).toContain("runs from 20.0% in year one to 21.0% in the final year");
    expect(fade).toContain("For the consolidated company, margins start at the last twelve months' (EBITDA 22.0% of revenue)");
    expect(fade).toContain("estimates industrial cash flow by removing Example Finance's EBITDA (2.0% of consolidated revenue) and D&A");
    expect(fade).toContain("Capital spending and working capital use consolidated ratios");
    const empty = write([]);
    expect(empty).toContain("estimates industrial cash flow");
    expect(empty).not.toMatch(/margin|NaN|undefined/);
    expect(marginClaims(empty)).toEqual([]);
  });

  it("subtracts counted investments, omits a breakdown that no longer ties, and labels only rounded net cash", () => {
    const c = companies.find(c => c.ticker === "GM")!;
    const dcf = { ...c.inputs.dcf, otherAdjustments: 125 };
    const write = (netDebt: number) => netDebtNote(c.financials, { investmentsAsCash: true, dcf: { ...dcf, netDebt } })!;
    const counted = write(dcf.netDebt);
    expect(counted).toContain(`is ${millions((dcf.netDebt - 125) * M)} million`);
    expect(counted).toContain("long-term investments of 125 million counted as cash");
    expect(write(dcf.netDebt + 100)).not.toMatch(/debt of|cash of|investments of/);
    expect(write(124.6)).toContain("is 0 million:");
    expect(write(124.4)).toContain("is −1 million (net cash)");
  });

  it("keeps the default notes tied to the starting model when a reader changes costs and debt", () => {
    const c = companies.find(c => c.ticker === "CAT")!;
    const inputs = setDcfSetting(setShared(c.inputs, "cogsPercent", 0, c.inputs.shared.cogsPercent[0]! + 0.02),
      "netDebt", c.inputs.dcf.netDebt + 100);
    const edited = evaluate(c.financials, c.workspace!.data.quote, inputs);
    expect(edited.dcf.base.projectedFinancials[0]!.ebitdaMargin).toBeCloseTo(c.base.projectedFinancials[0]!.ebitdaMargin - 0.02, 9);
    expect(edited.dcfAssumptions.base.netDebt).toBeCloseTo(c.netDebt + 100, 9);
    expect(c.notes.some(n => n.startsWith("The default DCF's EBITDA margin"))).toBe(true);
    expect(c.notes.some(n => n.startsWith("Net debt in the default DCF"))).toBe(true);
    expect(mismatches(c)).toEqual([]);
    expect(mismatches({ ...c, base: edited.dcf.base, netDebt: edited.dcfAssumptions.base.netDebt })).toEqual(
      expect.arrayContaining([expect.stringContaining("EBITDA margin"), expect.stringContaining("net debt")]));
  });
});

// ── The three captives, worked from the saved filings ──────────────────────

const lens = JSON.parse(readFileSync(new URL("../../src/data/reference/lens-figures.json", import.meta.url), "utf8")) as { captives: Record<string, CaptiveFigures> };
const longDay = (iso: string): string =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const millions = (x: number): string => (Math.round(x / M) || 0).toLocaleString("en-US").replace("-", "−");

describe.each(CAPTIVES)("%s's notes describe the DCF that takes its finance arm out", (ticker) => {
  const of = () => companies.find((c) => c.ticker === ticker)!;
  const figures = lens.captives[ticker]!;

  it("gives the default DCF's net debt: the industrial business's own debt less its own cash, as filed", () => {
    const c = of();
    const sheet = c.financials.ltm.balanceSheet ?? latest(c.financials.annual.balanceSheets)!;
    const debt = figures.industrialDebt.value;
    const cash = figures.industrialCash
      ? figures.industrialCash.value
      : (sheet.cashAndCashEquivalents ?? 0) + (sheet.shortTermInvestments ?? 0) - figures.armCash!.value;
    const counted = c.inputs.investmentsAsCash ? c.inputs.dcf.otherAdjustments : 0;
    const expected = (debt - cash) / M - counted;
    const notes = c.notes.filter(isDebtNote);
    expect(notes).toHaveLength(1);
    const note = notes[0]!;
    expect(note).toMatch(new RegExp(`^Net debt in the default DCF is ${millions(expected * M)} million`));
    expect(c.netDebt).toBeCloseTo(expected, 9);
    expect(note).toContain(`debt of ${millions(debt)} million`);
    expect(note).toContain(`cash of ${millions(cash)} million`);
    // Traceable to the filing: each figure's form and filing date.
    const filed = [...figures.industrialDebt.terms, ...(figures.industrialCash?.terms ?? [])].map((t) => `${t.figure.form} filed ${longDay(t.figure.filed)}`);
    for (const where of new Set(filed)) expect(note).toContain(where);
    if (figures.armCash) expect(note).toContain(`${figures.armCash.form} filed ${longDay(figures.armCash.filed)}`);
    expect(note).toContain(`${figures.arm.short}'`);
    expect(note).toMatch(/taken out/);
    expect(note).not.toMatch(/receivables/);
  });

  function checkMargins(c: Company) {
    const revenue = (c.financials.ltm.incomeStatement?.revenue ?? latest(c.financials.annual.incomeStatements)!.revenue!) / M;
    const armShare = figures.contribution.reduce((sum, line) => sum + line.value, 0) / M / revenue;
    const s = c.inputs.shared;
    const consolidated = s.cogsPercent.map((_, i) => 1 - s.cogsPercent[i]! - s.sgaPercent[i]! - s.rndPercent[i]! - s.otherOpexPercent[i]! - s.sbcPercent[i]!);
    const dcf = consolidated.map((margin) => margin - armShare);
    // The engine agrees with the arithmetic here.
    if (c.base.projectedFinancials.length) expect(c.base.projectedFinancials).toHaveLength(dcf.length);
    c.base.projectedFinancials.forEach((year, i) => expect(year.ebitdaMargin).toBeCloseTo(dcf[i]!, 9));
    const pct = (x: number) => (x * 100).toFixed(1);
    const margins = c.fieldNotes.filter((n) => n.field === "margins").map((n) => n.message);
    expect(margins.length).toBeGreaterThan(0);
    const first = margins[0]!;
    const claims = marginClaims(first);
    expect(claims?.map(claim => claim.years)).toEqual(
      !c.base.projectedFinancials.length ? [] : dcf.every(value => pct(value) === pct(dcf[0]!)) ? ["every"] : ["first", "last"]);
    expect(mismatches(c)).toEqual([]);
    expect(first).toContain(`${figures.arm.short}'`);
    expect(first).toContain(`${pct(armShare)}% of`);
    expect(first).toMatch(/consolidated revenue/);
    // The consolidated margins are named as the consolidated company's, and none is called the industrial business's.
    for (const note of margins.slice(1)) expect(note).toMatch(/^For the consolidated company, /);
    expect(margins.join("\n")).not.toMatch(/industrial (?:business's )?(?:EBITDA )?margin/i);
    // The same notes, in the list and beside the margin rows.
    for (const note of margins) expect(c.notes).toContain(note);
  }

  it("gives the default DCF's margins after deducting the arm's EBITDA from consolidated EBITDA", () => {
    checkMargins(of());
  });

  it("reconciles the projection just after a 10-K, with no newer twelve months", async () => {
    const { data } = of().workspace!;
    const company = structuredClone(data.company);
    company.ltm.incomeStatement = latest(company.annual.incomeStatements)!;
    company.ltm.cashFlowStatement = latest(company.annual.cashFlowStatements)!;
    company.ltm.balanceSheet = latest(company.annual.balanceSheets)!;
    const annual = forCompany(ticker, await assembleWorkspace(company, data.quote, data.sources));
    checkMargins(annual);
  });

  it("says in the projection's formulas that the arm's EBITDA and D&A come out of every year", () => {
    const c = of();
    const { results } = c.workspace!;
    const arm = results.financeArm!;
    const formula = (rows: ReturnType<typeof dcfProjectionRows>["rows"], key: string) =>
      (rows.find((row) => row.key === key)!.cells![0]!.source as { formula: string }).formula;
    const { rows } = dcfProjectionRows(c.base, results.dcfAssumptions.base, null, arm);
    expect(formula(rows, "ebitda")).toContain(`less ${figures.arm.short}'`);
    expect(formula(rows, "ebitda")).toContain(`at ${(arm.ebitdaShare * 100).toFixed(1)}% of revenue each year`);
    expect(formula(rows, "ebitda")).toContain("estimate industrial cash flow");
    expect(formula(rows, "ebitdaMargin")).toMatch(/consolidated company's/);
    expect(formula(rows, "da")).toContain(`at ${(arm.daShare * 100).toFixed(1)}% of revenue each year`);
    // Without the arm, the formulas are the ordinary company's.
    const plain = dcfProjectionRows(c.base, results.dcfAssumptions.base).rows;
    expect(formula(plain, "ebitda")).toBe("Revenue less cost of revenue, SG&A, R&D, other operating costs and stock-based compensation.");
  });

  it("exports the same notes, and a DCF sheet whose margins and net debt are the app's", () => {
    const c = of();
    const { data, results } = c.workspace!;
    const price = data.quote?.price ?? null;
    const subject = peerFigures(c.financials, data.company.identity.name, "LTM", price);
    const build = (lens: WorkspaceData["lens"]) => {
      const workbook = buildWorkbook({
        appName: "DeepValue",
        company: data.company,
        quote: data.quote,
        inputs: c.inputs,
        defaults: c.inputs,
        results,
        lens,
        subject,
        comps: compsFor(subject, c.inputs, data.peerSeed ?? {}),
        precedents: precedentsFor(subject, c.inputs.deals, price, c.inputs.investmentsAsCash),
        notes: data.notes,
        fieldNotes: data.fieldNotes,
        referenceNotes: data.referenceNotes,
        generatedOn: "2026-12-22",
        savedData: true,
      });
      evaluateWorkbook(workbook);
      return workbook;
    };
    const workbook = build(data.lens);
    // Every note, word for word, in the Notes sheet.
    const notes = [...findSheet(workbook, SHEET.notes).cells.values()].map((cell) => cell.value);
    for (const note of c.notes) expect(notes).toContain(note);
    // And the margin note beside the statements, as on the Financials tab.
    const statements = [...findSheet(workbook, SHEET.financials).cells.values()].map((cell) => String(cell.value ?? ""));
    const margin = data.fieldNotes.find((n) => n.field === "margins")!.message;
    expect(statements.some((value) => value.includes(margin))).toBe(true);
    // A held issuer's workbook leaves the valuation sheets out (Deere's, on the saved data): its DCF sheet is checked as
    // it will be exported once the hold ends.
    const held = data.lens?.filingHold != null;
    expect(workbook.sheets.some((entry) => entry.name === SHEET.dcf)).toBe(!held);
    const sheet = findSheet(held ? build({ ...data.lens!, filingHold: undefined }) : workbook, SHEET.dcf);
    const s = c.inputs.shared;
    c.base.projectedFinancials.forEach((year, i) => {
      const column = columnLetter(4 + i);
      expect(shown(sheet.cells.get(`${column}${DCF_ROW.ebitdaMargin}`)) as number).toBeCloseTo(year.ebitdaMargin, 9);
      const consolidated = 1 - s.cogsPercent[i]! - s.sgaPercent[i]! - s.rndPercent[i]! - s.otherOpexPercent[i]! - s.sbcPercent[i]!;
      expect(shown(sheet.cells.get(`${column}${DCF_ROW.baseMargin}`)) as number).toBeCloseTo(consolidated, 9);
    });
    const label = String(sheet.cells.get(`A${DCF_ROW.baseMargin}`)!.value);
    expect(label).toBe("Base EBITDA margin, consolidated");
    expect(label.length).toBeLessThan(sheet.widths[0]!);
    // The net debt the sheet takes off is the one the note gives.
    expect(shown(sheet.cells.get(`C${DCF_ROW.netDebt}`)) as number).toBeCloseTo(c.netDebt, 6);
    const debtNote = c.notes.find((note) => note.startsWith("Net debt in the default DCF is "))!;
    expect(debtNote).toContain(`is ${millions(c.netDebt * M)} million`);
  });
});
