// =============================================================================
// MEMO ATOMS
// The memo's facts (memoFacts) as single figures, for the memo lane's slot drafts (plan step 2). A range, a pair or a
// note is split into atoms; each atom is one figure in the memo display format, with a stable key, its exact value,
// unit, period, source and basis. The notes become short plain statements whose figures are atoms. Pure.
//
// This layer sits beside memoFacts and changes nothing it gives Claude or the site: the published briefs, their
// evidence digests and every page read memoFacts alone. memoRelations.ts builds the comparisons on these atoms.
// =============================================================================

import { SLOT } from "./slotMemo";
import type { CompanyFinancials } from "@/data/model";
import { toHistoricalFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { MULTIPLE_LABEL, type MultipleKind } from "@/engines/comps/engine";
import { limitations, transactionNote } from "@/data/universe/transactionNotes";
import { statistics } from "@/engines/shared/statistics";
import { growthSteps, STEP_GOODWILL, upsideOneOff } from "@/engines/shared/defaults";
import { toDcfHistoricals } from "@/engines/dcf/fromFinancials";
import { calculateDCF, discountStress } from "@/engines/dcf/engine";
import { latest } from "@/engines/shared/financials";
import { DEAL_MULTIPLE_LABEL, includedInPrecedents, type DealMultipleKind } from "@/engines/precedents/engine";
import { adjustedFinancials } from "./adjustments";
import { industrialDebt } from "./capital";
import { displayCurrency, longDate, millions, multiple, percent, perShare, withSign } from "./format";
import { doubtsIn } from "./headlineBand";
import { headlineWithComps, type CompanyLens } from "./lens";
import { memoFacts, type MemoFactsInput, type ModelFact } from "./memoFacts";
import { entryFigures, entryOptions, evaluate, SPONSOR_RETURN_BAND, type WorkspaceInputs } from "./model";
import { peerFigures } from "./peers";
import { filedLineSource, peerSources, UNITS_INCOME_LABEL } from "./peerSources";
import { compsFor, precedentsFor, type PeerData } from "./relative";
import type { FigureSource } from "./store";
import { FILING_LAG_DAYS, plusDays } from "@/data/mapping/acquisitions";
import { ACQUISITION_WARNING } from "./tables/adjustments";
import { periodLabel } from "./tables/statements";
import { caseValuationNotice } from "./valuationNotice";

// ── Types ───────────────────────────────────────────────────────────────────

/**
 * What a figure measures across: the perimeter of the business, or the population, it describes. Two figures are
 * compared only on one basis (memoRelations.ts refuses any other comparison).
 *
 * - consolidated: the whole company as it files. Its reported figures; the DCF's when the DCF values the whole company;
 *   revenue growth, which every DCF applies to consolidated revenue; and every value per share of its equity, from any
 *   method, with the share price, which is the market's price for that same share.
 * - dcf-ex-finance-arm: the DCF's industrial perimeter for a consolidated captive (Caterpillar, Deere, GM): the finance
 *   arm's EBITDA and D&A out of every projected year, its debt and cash out of net debt. Its margins still divide by
 *   consolidated revenue, so none is the industrial business's own margin.
 * - net-of-finance-receivables: a captive's claims as the comparables take them, consolidated debt less the arm's
 *   receivables.
 * - peers: the peer group's own multiples.
 * - deals: the eligible precedent deals' own multiples, premiums and counts.
 * - announcements: every library announcement, excluded offers included: for comparison only.
 * - buyout: a sponsor's leveraged buyout of the company, on its own terms.
 * - market: the market's close itself (its date).
 */
export type Basis =
  | "consolidated"
  | "dcf-ex-finance-arm"
  | "net-of-finance-receivables"
  | "peers"
  | "deals"
  | "announcements"
  | "buyout"
  | "market";

export const BASES: readonly Basis[] = [
  "consolidated", "dcf-ex-finance-arm", "net-of-finance-receivables", "peers", "deals", "announcements", "buyout", "market",
];

export type AtomUnit = "per-share" | "millions" | "billions" | "percent" | "multiple" | "years" | "count" | "date";

interface AtomBase {
  /** Stable across weeks and list order: names what the figure is, never where it sits or what it is this week. */
  key: string;
  /** What the figure is, in words. */
  label: string;
  /** The same, as a noun phrase for a sentence: "the base-case DCF value per share". */
  phrase: string;
  /** Sample for a median or quartile, with the contributing peers' actual price dates. */
  sample?: { count: number; countKey: string; prices?: { ticker: string; asOf: string | null }[] };
  /** Memo display: "$472.19", "24.6%", "12.9x", "Dec 18, 2026". */
  text: string;
  unit: AtomUnit;
  /** What is measured: two figures are compared only when they measure the same thing on the same basis. */
  measure: string;
  /** The period or date it covers: "LTM Sep 2026", "forecast year 1", "Dec 18, 2026 close". */
  period: string;
  basis: Basis;
  /** Where it comes from: a filing tag, a dated quote, a model formula or an input's basis. */
  source: FigureSource;
  /** The memo fact it is (or one end of), by the label memoFacts gives it. */
  fact?: { label: string; part?: "low" | "high" };
  /** The note it was read from, by statement key. */
  note?: string;
  /** What a figure solved for the share price holds fixed. */
  assumes?: string;
}

export interface NumberAtom extends AtomBase {
  unit: Exclude<AtomUnit, "date">;
  /** The exact value, unrounded where the model has it; a fraction for a percentage, $ millions for "millions". */
  value: number;
  /** The value exactly as `text` shows it, in the same units: what a reader can check and what comparisons use. */
  shown: number;
  /** Decimals `text` shows, in the unit as written (a percentage's in percent). */
  decimals: number;
}

export interface DateAtom extends AtomBase {
  unit: "date";
  iso: string;
}

export type Atom = NumberAtom | DateAtom;

/** A pair of atoms read as one range, low end first. */
export interface AtomRange {
  key: string;
  phrase: string;
  low: string;
  high: string;
}

/** A note restated as a short plain sentence for the memo. Figures are slots, `{atom.key}`, never typed digits. */
export interface Statement {
  key: string;
  kind: string;
  text: string;
  atoms: string[];
  /** The fact it restates, exactly as the site shows it. */
  from: { label: string; value: string };
  /** Figures that mislead without it: a memo states it in the first paragraph that uses one of them (scripts/memos/slots.ts). */
  statedWith?: string[];
}

/** A note not restated: kept as context for a reviewer, with no figure in it offered to the memo. */
export interface ContextNote {
  key: string;
  label: string;
  text: string;
}

/** A figure the memo does not get, and why: never a zero in its place. */
export interface Absent {
  key: string;
  reason: string;
}

export type RefusalCode = "not-operating" | "filing-hold" | "withheld" | "no-share-price" | "unsupported-currency" | "invalid-input";

export interface Refusal {
  code: RefusalCode;
  reason: string;
}

export interface MemoAtoms {
  ok: true;
  lead?: "dcf" | "comps" | "none";
  flatPaths?: ("growth" | "margin")[];
  beforeStockComp?: boolean;
  atoms: Atom[];
  ranges: AtomRange[];
  statements: Statement[];
  context: ContextNote[];
  absent: Absent[];
}

export type MemoAtomsResult = MemoAtoms | { ok: false; refused: Refusal };

// ── Figures as shown ────────────────────────────────────────────────────────

/** A figure as the app writes it, back to a number in the atom's units: "(1.2%)" → −0.012, "$(5) million" → −5. */
export function shownValue(text: string, unit: Exclude<AtomUnit, "date">): number | null {
  const digits = text.replace(/[^0-9.]/g, "");
  if (!/^\d+(\.\d+)?$/.test(digits)) return null;
  const negative = /\(.*\d.*\)/.test(text) || /[−-]\s*[$£€]?\d/.test(text);
  const number = Number(digits) * (negative ? -1 : 1);
  // A percentage as a fraction, rounded to the digits it has, so "24.6%" is 0.246 exactly as a decimal.
  return unit === "percent" ? Number((number / 100).toFixed(decimalsOf(text) + 2)) : number;
}

/** Decimals a figure is written with, in its unit as written. */
export function decimalsOf(text: string): number {
  const match = /\d\.(\d+)/.exec(text);
  return match ? match[1]!.length : 0;
}

/** The integer number of the smallest step `text` shows: what comparisons of shown figures are made on. */
export function scaleOf(atom: NumberAtom): number {
  return 10 ** (atom.decimals + (atom.unit === "percent" ? 2 : 0));
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** Small counts and spans in words, so a statement or sentence carries no typed digit. */
export const inWords = (n: number): string => NUMBER_WORDS[n] ?? String(n);

/** Fills `{key}` slots with the atoms' text. A slot with no atom is left as written, so a check can find it. */
export function fillSlots(template: string, atoms: ReadonlyMap<string, Atom> | readonly Atom[]): string {
  const byKey = atoms instanceof Map ? atoms : new Map((atoms as readonly Atom[]).map((atom) => [atom.key, atom]));
  return template.replace(SLOT, (slot, key: string) => byKey.get(key)?.text ?? slot);
}

/** A slot: `{dcf.value.base}`. */
export { SLOT };

export const slotsIn = (template: string): string[] => [...template.matchAll(SLOT)].map((match) => match[1]!);

// ── The company's workspace, as the memo reads it ───────────────────────────

/** What a loaded operating workspace holds that the memo reads (WorkspaceData, in the shape briefs.ts reads it). */
export interface MemoWorkspace {
  company: CompanyFinancials;
  quote: MarketQuote | null;
  defaults: WorkspaceInputs;
  notes: string[];
  lens?: CompanyLens;
  peerSeed?: Record<string, PeerData>;
}

/** The memo facts' input for an operating workspace, exactly as scripts/briefs.ts builds it for the published briefs. */
export function memoInputFor({ company, quote, defaults: inputs, notes, lens, peerSeed }: MemoWorkspace): MemoFactsInput {
  const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  const price = quote?.price ?? null;
  const subject = {
    ...peerFigures(f, company.identity.name, income ? periodLabel(income) : "Latest", price),
    ticker: company.identity.ticker,
    sources: peerSources(company, f, price),
  };
  return {
    company, quote, inputs, notes, lens, subject,
    results: evaluate(f, quote, inputs),
    comps: compsFor(subject, inputs, peerSeed ?? {}),
    precedents: precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash),
  };
}

// ── Refusals ────────────────────────────────────────────────────────────────

/** Why a company gets no atoms at all, or null. Only an operating company with a valuation shown and a price gets them. */
export function refusalFor(kind: string, input: MemoFactsInput | null): Refusal | null {
  if (kind !== "operating" || !input) {
    return { code: "not-operating", reason: `Memo atoms and relations cover operating companies only; the ${kind} model is outside their scope.` };
  }
  const { company, lens, subject, results, comps, quote } = input;
  if (lens?.filingHold) {
    return { code: "filing-hold", reason: "The valuation is withheld pending SEC filings under review, so the memo states no model value to relate." };
  }
  const withheld = caseValuationNotice(company, lens, subject.ebitda, results.dcf.base, comps.result.implied);
  if (withheld) return { code: "withheld", reason: `The valuation is withheld, so the memo states no model value to relate: ${withheld}` };
  if (company.currency !== "USD" || displayCurrency() !== "USD") return { code: "unsupported-currency", reason: "Memo comparisons require USD statements and USD display." };
  if (!quote || !Number.isFinite(quote.price) || quote.price <= 0 || perShare(quote.price) === "$0.00") return { code: "no-share-price", reason: "There is no share price, so nothing can be compared with the market." };
  return null;
}

// ── Atoms from the memo facts ───────────────────────────────────────────────

type Case = "downside" | "base" | "upside";
const MULTIPLE_KIND = Object.fromEntries(Object.entries(MULTIPLE_LABEL).map(([kind, label]) => [label, kind])) as Record<string, MultipleKind>;
const DEAL_KIND: Record<string, DealMultipleKind | "premium"> = {
  ...Object.fromEntries(Object.entries(DEAL_MULTIPLE_LABEL).map(([kind, label]) => [label, kind as DealMultipleKind])),
  "Offer premium": "premium",
};
const RETURN_KEY: Record<string, "minimum" | "demanding"> = {
  [percent(SPONSOR_RETURN_BAND.minimum, 0)]: "minimum",
  [percent(SPONSOR_RETURN_BAND.demanding, 0)]: "demanding",
};

const model = (formula: string): FigureSource => ({ kind: "model", formula });
const derived = (formula: string): FigureSource => ({ kind: "derived", formula });
const dollars = (millionsValue: number): string => withSign(millions(millionsValue)) + " million";

/** The shared state while one company's atoms are built. */
interface Build {
  input: MemoFactsInput;
  facts: ModelFact[];
  atoms: Map<string, Atom>;
  ranges: AtomRange[];
  statements: Statement[];
  context: ContextNote[];
  absent: Absent[];
  /** The DCF's own perimeter: the industrial business for a consolidated captive, else the whole company. */
  dcfBasis: Basis;
  /** The close every value is dated to: "Dec 18, 2026 close", or the analyst's price. */
  close: string;
  /** The trailing period the reported figures cover: "LTM Sep 2026". */
  ltm: string;
  /** The note being read, for its figures' sources. */
  noteText: string;
}

interface NumberSpec {
  key: string;
  label: string;
  phrase: string;
  unit: NumberAtom["unit"];
  measure: string;
  period: string;
  basis: Basis;
  source: FigureSource;
  value: number | null | undefined;
  /** How the app writes the value; must give `text` exactly. */
  format: (value: number) => string;
  text?: string;
  fact?: AtomBase["fact"];
  note?: string;
  assumes?: string;
}

/**
 * Adds a figure as an atom, or records why it is absent. The text is the memo fact's own where there is one, and the
 * model's exact value must format to it: an atom never disagrees with the fact it is.
 */
function put(build: Build, spec: NumberSpec): NumberAtom | null {
  const { value } = spec;
  if (value === null || value === undefined || !Number.isFinite(value)) {
    build.absent.push({ key: spec.key, reason: "The model has no value for it." });
    return null;
  }
  const original = spec.text ?? spec.format(value);
  const text = spec.unit === "millions" ? dollars(value).replace(/^\$\(([^)]+)\)/, (_, amount) => `($${amount})`)
    : spec.unit === "multiple" ? multiple(value)
    : spec.unit === "percent" && !["discount-rate", "terminal-growth", "terminal-share"].includes(spec.measure) ? percent(value)
    : original;
  const shown = shownValue(text, spec.unit);
  if (shown === null || spec.format(value) !== original) {
    build.absent.push({ key: spec.key, reason: `Its text (${text}) is not the model's value as the app writes it (${spec.format(value)}).` });
    return null;
  }
  if (build.atoms.has(spec.key)) {
    build.absent.push({ key: spec.key, reason: "A second figure under the same key; the first is kept." });
    return null;
  }
  const atom: NumberAtom = {
    key: spec.key, label: spec.label, phrase: spec.phrase, text, unit: spec.unit, measure: spec.measure, period: spec.period,
    basis: spec.basis, source: spec.source, value, shown, decimals: decimalsOf(text),
    ...(spec.fact ? { fact: spec.fact } : {}), ...(spec.note ? { note: spec.note } : {}), ...(spec.assumes ? { assumes: spec.assumes } : {}),
  };
  build.atoms.set(atom.key, atom);
  return atom;
}

/** A figure that is a memo fact: its text, label and source are the fact's own. */
function fromFact(build: Build, fact: ModelFact, spec: Omit<NumberSpec, "label" | "source" | "text" | "fact"> & { label?: string }): NumberAtom | null {
  return put(build, { ...spec, label: spec.label ?? fact.label, source: fact.source!, text: fact.value, fact: { label: fact.label } });
}

/** A memo fact that is a range, "$374.30 to $567.76": one atom for each end. */
function rangeFromFact(build: Build, fact: ModelFact, spec: {
  key: string; phrase: string; endPhrase: (end: "low" | "high") => string; measure: string; basis: Basis; low: number | null; high: number | null;
}): void {
  const [lowText, highText, ...rest] = fact.value.split(" to ");
  if (!lowText || !highText || rest.length) {
    build.absent.push({ key: spec.key, reason: `"${fact.value}" is not a range of two figures.` });
    return;
  }
  const end = (part: "low" | "high", text: string, value: number | null) => put(build, {
    key: `${spec.key}.${part}`, label: `${fact.label}, ${part === "low" ? "lower" : "upper"} end`, phrase: spec.endPhrase(part),
    unit: "per-share", measure: spec.measure, period: build.close, basis: spec.basis, source: fact.source!, value, format: perShare, text,
    fact: { label: fact.label, part },
  });
  const low = end("low", lowText, spec.low);
  const high = end("high", highText, spec.high);
  if (low && high) build.ranges.push({ key: spec.key, phrase: spec.phrase, low: low.key, high: high.key });
}

/** Every figure memoFacts gives, as atoms, with the words beside them as statements or context. */
function atomsFromFacts(build: Build): void {
  const { input } = build;
  const { subject, results, inputs, quote, comps, precedents } = input;
  const base = results.dcf.base;
  const sponsor = results.sponsorPrice.base;
  for (const which of ["minimum", "demanding"] as const) {
    if (!results.lbo.base.ok || build.atoms.has("lbo.targetReturn." + which)) continue;
    put(build, { key: `lbo.targetReturn.${which}`, label: `Sponsor's target yearly return, ${which}`,
      phrase: `the sponsor's ${which} annual return target`, unit: "percent", measure: "irr", period: "holding period", basis: "buyout",
      source: { kind: "input", basis: "SPONSOR_RETURN_BAND" }, value: SPONSOR_RETURN_BAND[which], format: percent });
  }
  const M = 1_000_000;
  for (const fact of build.facts) {
    const { label } = fact;
    let m: RegExpExecArray | null;
    if (!fact.source) {
      wordsFact(build, fact);
      continue;
    }
    // ── The company ──
    if (label === "Revenue, " + subject.period) {
      fromFact(build, fact, { key: "company.revenue", phrase: subject.period.startsWith("LTM") ? "revenue over the last twelve months" : "revenue over the latest fiscal year", unit: "millions", measure: "revenue", period: subject.period, basis: "consolidated", value: subject.revenue === null ? null : subject.revenue / M, format: dollars });
    } else if (label === "EBITDA, " + subject.period) {
      fromFact(build, fact, { key: "company.ebitda", phrase: subject.period.startsWith("LTM") ? "EBITDA over the last twelve months" : "EBITDA over the latest fiscal year", unit: "millions", measure: "ebitda", period: subject.period, basis: "consolidated", value: subject.ebitda === null ? null : subject.ebitda / M, format: dollars });
    } else if (label === "EBITDA margin, " + subject.period) {
      fromFact(build, fact, { key: "company.ebitdaMargin", phrase: subject.period.startsWith("LTM") ? "the last twelve months' EBITDA margin" : "the latest fiscal year's EBITDA margin", unit: "percent", measure: "ebitda-margin", period: subject.period, basis: "consolidated", value: subject.revenue && subject.ebitda !== null ? subject.ebitda / subject.revenue : null, format: (v) => percent(v) });
    } else if (label === "Net income, " + subject.period || (subject.unitsIncome && label === UNITS_INCOME_LABEL + ", " + subject.period)) {
      // peerFigures grosses up exchangeable units for P/E, and an Up-C's fact says so. Keep the filing's ownership here,
      // sourced to the filed line itself, not to the sum that grosses it up.
      const income = input.company.ltm.incomeStatement ?? input.company.annual.incomeStatements.at(-1);
      const net = income?.netIncome?.value;
      put(build, { key: "company.netIncome", label: "Net income on the filing basis, " + subject.period,
        phrase: "net income on the filing basis", unit: "millions", measure: "net-income", period: subject.period,
        basis: "consolidated", value: net == null ? null : net / M, format: dollars,
        source: subject.unitsIncome ? filedLineSource(input.company, "netIncome", "Net income") : fact.source });
    } else if (label === "Net debt plus noncontrolling interests and preferred stock, latest balance sheet") {
      fromFact(build, fact, { key: "company.claims", phrase: "net debt plus noncontrolling interests and preferred stock", unit: "millions", measure: "net-debt-and-claims", period: "latest balance sheet", basis: claimsBasis(input.company), value: subject.netDebtAndOtherClaims === null ? null : subject.netDebtAndOtherClaims / M, format: dollars });
    } else if (label === "Share price, entered by the analyst" || (quote && label === "Share price, " + longDate(quote.asOf))) {
      fromFact(build, fact, { key: "market.price", phrase: "the share price", unit: "per-share", measure: "per-share", period: build.close, basis: "consolidated", value: quote?.price, format: perShare });
    }
    // ── Discounted cash flow ──
    else if ((m = /^DCF value per share, (downside|base|upside) case$/.exec(label))) {
      const c = m[1] as Case;
      fromFact(build, fact, { key: `dcf.value.${c}`, phrase: `the ${c}-case DCF value per share`, unit: "per-share", measure: "per-share", period: build.close, basis: "consolidated", value: results.dcf[c].impliedSharePrice, format: perShare });
    } else if (label === "DCF enterprise value, base case") {
      fromFact(build, fact, { key: "dcf.enterpriseValue", phrase: "the base-case DCF enterprise value", unit: "millions", measure: "enterprise-value", period: build.close, basis: build.dcfBasis, value: base.enterpriseValue, format: dollars });
    } else if (label === "DCF discount rate (WACC)") {
      fromFact(build, fact, { key: "dcf.wacc", phrase: "the DCF's discount rate (WACC)", unit: "percent", measure: "discount-rate", period: "forecast and terminal years", basis: build.dcfBasis, value: base.wacc.wacc, format: (v) => percent(v, 2) });
    } else if (label === "DCF terminal growth rate") {
      fromFact(build, fact, { key: "dcf.terminalGrowth", phrase: "the DCF's terminal growth rate", unit: "percent", measure: "terminal-growth", period: "after the forecast", basis: build.dcfBasis, value: inputs.dcf.terminalGrowthRate, format: (v) => percent(v, 2) });
    } else if (label === "DCF exit multiple of EBITDA") {
      fromFact(build, fact, { key: "dcf.exitMultiple", phrase: "the DCF's exit multiple of EBITDA", unit: "multiple", measure: "multiple:evEbitda", period: "final forecast year", basis: build.dcfBasis, value: inputs.dcf.exitMultiple, format: (v) => multiple(v) });
    } else if (label === "Share of DCF enterprise value that is terminal value, base case") {
      fromFact(build, fact, { key: "dcf.terminalShare", phrase: "the share of the base-case DCF enterprise value that is terminal value", unit: "percent", measure: "terminal-share", period: build.close, basis: build.dcfBasis, value: base.terminalValue.tvAsPctOfEV, format: (v) => percent(v, 0) });
    } else if (label === "DCF projection horizon") {
      fromFact(build, fact, { key: "dcf.horizon", phrase: "the DCF's projection horizon", unit: "years", measure: "horizon", period: "forecast", basis: build.dcfBasis, value: inputs.shared.projectionYears, format: (v) => v + " years" });
    } else if ((m = /^Projected revenue growth, (first|final) year, base case$/.exec(label))) {
      const year = m[1] === "first" ? base.projectedFinancials[0] : base.projectedFinancials.at(-1);
      fromFact(build, fact, { key: `dcf.growth.${m[1]}`, phrase: `the base case's ${m[1]}-year revenue growth`, unit: "percent", measure: "revenue-growth", period: forecastYear(build, m[1] as "first" | "final"), basis: "consolidated", value: year?.revenueGrowthRate, format: (v) => percent(v) });
    } else if ((m = /^Projected EBITDA margin, (first|final) year, base case$/.exec(label))) {
      const year = m[1] === "first" ? base.projectedFinancials[0] : base.projectedFinancials.at(-1);
      fromFact(build, fact, { key: `dcf.margin.${m[1]}`, phrase: `the base case's ${m[1]}-year EBITDA margin`, unit: "percent", measure: "ebitda-margin", period: forecastYear(build, m[1] as "first" | "final"), basis: build.dcfBasis, value: year?.ebitdaMargin, format: (v) => percent(v) });
    } else if (label === "Compound annual revenue growth over the forecast, base case") {
      const cumulative = base.projectedFinancials.reduce((product, year) => product * (1 + year.revenueGrowthRate), 1);
      fromFact(build, fact, { key: "dcf.growth.compound", phrase: "the base case's compound annual revenue growth over the forecast", unit: "percent", measure: "revenue-growth", period: forecastYears(build), basis: "consolidated", value: cumulative > 0 ? cumulative ** (1 / base.projectedFinancials.length) - 1 : null, format: (v) => percent(v) });
    } else if (label === "Capital spending as a share of revenue, first year, base case") {
      const first = base.projectedFinancials[0];
      fromFact(build, fact, { key: "dcf.capexShare.first", phrase: "the base case's first-year capital spending as a share of revenue", unit: "percent", measure: "capex-share", period: forecastYear(build, "first"), basis: "consolidated", value: first && first.revenue > 0 ? first.capex / first.revenue : null, format: (v) => percent(v) });
    } else if ((m = /^Unlevered free cash flow, (first|final) year, base case$/.exec(label))) {
      const year = m[1] === "first" ? base.projectedFinancials[0] : base.projectedFinancials.at(-1);
      fromFact(build, fact, { key: `dcf.ufcf.${m[1]}`, phrase: `the base case's ${m[1]}-year unlevered free cash flow`, unit: "millions", measure: "ufcf", period: forecastYear(build, m[1] as "first" | "final"), basis: build.dcfBasis, value: year?.ufcf, format: dollars });
    } else if ((m = /^DCF value per share with WACC one percentage point (lower|higher)$/.exec(label))) {
      const shift = m[1] === "lower" ? -0.01 : 0.01;
      fromFact(build, fact, { key: `dcf.value.wacc${m[1] === "lower" ? "Lower" : "Higher"}`, phrase: `the base-case DCF value per share with WACC one percentage point ${m[1]}`, unit: "per-share", measure: "per-share", period: build.close, basis: "consolidated", value: discountStress(base, results.dcfAssumptions.base, shift), format: perShare });
    } else if (label === "Yearly revenue growth the share price implies, on the DCF's other assumptions") {
      fromFact(build, fact, {
        key: "dcf.implied.growth", phrase: "the yearly revenue growth the share price implies", unit: "percent", measure: "revenue-growth", period: forecastYears(build), basis: "consolidated",
        value: base.reverseDCF.impliedRevenueCAGR, format: (v) => percent(v),
        assumes: "One revenue growth rate in every projected year, with the base case's margins, D&A, capital spending, working capital, tax and discount rate held.",
      });
    }
    // ── Leveraged buyout ──
    else if ((m = /^Buyout return to the sponsor \(IRR\), (downside|base|upside) case$/.exec(label))) {
      const result = results.lbo[m[1] as Case];
      fromFact(build, fact, { key: `lbo.irr.${m[1]}`, phrase: `the sponsor's ${m[1]}-case buyout return (IRR)`, unit: "percent", measure: "irr", period: "holding period", basis: "buyout", value: result.ok ? result.output.returns.grossIrr : null, format: (v) => percent(v) });
    } else if (label === "Buyout multiple of money, base case") {
      const lbo = results.lbo.base;
      fromFact(build, fact, { key: "lbo.moic", phrase: "the sponsor's base-case multiple of money", unit: "multiple", measure: "moic", period: "holding period", basis: "buyout", value: lbo.ok ? lbo.output.returns.grossMoic : null, format: (v) => multiple(v, 2) });
    } else if (label === "Buyout entry multiple of EBITDA") {
      const lbo = results.lbo.base;
      fromFact(build, fact, { key: "lbo.entryMultiple", phrase: "the buyout's entry multiple of EBITDA", unit: "multiple", measure: "multiple:evEbitda", period: "entry", basis: "buyout", value: lbo.ok ? lbo.output.entryValuation.entryMultiple : null, format: (v) => multiple(v) });
    } else if (label === "Buyout exit multiple of EBITDA, base case") {
      const lbo = results.lbo.base;
      fromFact(build, fact, { key: "lbo.exitMultiple", phrase: "the buyout's base-case exit multiple of EBITDA", unit: "multiple", measure: "multiple:evEbitda", period: "exit", basis: "buyout", value: lbo.ok ? lbo.output.exitAnalysis.exitMultiple : null, format: (v) => multiple(v) });
    } else if (label === "Buyout holding period") {
      fromFact(build, fact, { key: "lbo.holding", phrase: "the buyout's holding period", unit: "years", measure: "horizon", period: "holding period", basis: "buyout", value: inputs.deal.exitYear, format: (v) => v + " years" });
    } else if ((m = /^Price per share a sponsor could pay for a (\d+%) yearly return, base case$/.exec(label)) && RETURN_KEY[m[1]!]) {
      const which = RETURN_KEY[m[1]!]!;
      const target = build.atoms.get(`lbo.targetReturn.${which}`);
      fromFact(build, fact, { key: `lbo.sponsorPrice.${which}`, phrase: `the base-case price per share a sponsor could pay for a ${target ? `{${target.key}}` : m[1]} yearly return`, unit: "per-share", measure: "per-share", period: build.close, basis: "consolidated", value: which === "minimum" ? sponsor.atMinimumReturn : sponsor.atDemandingReturn, format: perShare });
    }
    // ── Trading comparables ──
    else if ((m = /^Peers' median (.+)$/.exec(label)) && MULTIPLE_KIND[m[1]!]) {
      const kind = MULTIPLE_KIND[m[1]!]!;
      const range = comps.result.implied.find((r) => r.kind === kind);
      fromFact(build, fact, { key: `peers.${kind}.median`, phrase: `the peers' median ${m[1]}`, unit: "multiple", measure: `multiple:${kind}`, period: build.close, basis: "peers", value: range?.mid.multiple, format: (v) => multiple(v) });
    } else if ((m = /^Value per share on peers' (.+), lower to upper quartile$/.exec(label)) && MULTIPLE_KIND[m[1]!]) {
      const kind = MULTIPLE_KIND[m[1]!]!;
      const range = comps.result.implied.find((r) => r.kind === kind);
      rangeFromFact(build, fact, {
        key: `peers.${kind}.value`, phrase: `values per share on the peers' lower to upper quartile ${m[1]}`, measure: "per-share", basis: "consolidated",
        endPhrase: (end) => `the value per share on the peers' ${end === "low" ? "lower" : "upper"} quartile ${m![1]}`,
        low: range?.low.perShare ?? null, high: range?.high.perShare ?? null,
      });
    } else if ((m = /^Value per share on peers' median (.+)$/.exec(label)) && MULTIPLE_KIND[m[1]!]) {
      const kind = MULTIPLE_KIND[m[1]!]!;
      const range = comps.result.implied.find((r) => r.kind === kind);
      fromFact(build, fact, { key: `peers.${kind}.value.median`, phrase: `the value per share on the peers' median ${m[1]}`, unit: "per-share", measure: "per-share", period: build.close, basis: "consolidated", value: range?.mid.perShare, format: perShare });
    }
    // ── Precedent transactions ──
    else if (label === "Precedent transactions: eligible deals") {
      fromFact(build, fact, { key: "deals.eligible", phrase: "the number of eligible precedent deals", unit: "count", measure: "count:deals", period: "deal library", basis: "deals", value: precedents.deals.filter(includedInPrecedents).length, format: String });
    } else if ((m = /^Deals' median (.+)$/.exec(label)) && DEAL_KIND[m[1]!]) {
      const kind = DEAL_KIND[m[1]!]!;
      const range = precedents.implied.find((r) => r.method === kind);
      fromFact(build, fact, kind === "premium"
        ? { key: "deals.premium.median", phrase: "the deals' median offer premium", unit: "percent", measure: "offer-premium", period: "deal library", basis: "deals", value: range?.applied.mid, format: (v) => percent(v, 0) }
        : { key: `deals.${kind}.median`, phrase: `the deals' median ${m[1]}`, unit: "multiple", measure: `multiple:${kind}`, period: "deal library", basis: "deals", value: range?.applied.mid, format: (v) => multiple(v) });
    } else if ((m = /^Value per share on deals' (.+), lower to upper quartile$/.exec(label)) && DEAL_KIND[m[1]!]) {
      const kind = DEAL_KIND[m[1]!]!;
      const range = precedents.implied.find((r) => r.method === kind);
      const words = kind === "premium" ? "offer premiums" : m[1]!;
      rangeFromFact(build, fact, {
        key: `deals.${kind}.value`, phrase: `values per share on the deals' lower to upper quartile ${words}`, measure: "per-share", basis: "consolidated",
        endPhrase: (end) => `the value per share on the deals' ${end === "low" ? "lower" : "upper"} quartile ${kind === "premium" ? "offer premium" : words}`,
        low: range?.low ?? null, high: range?.high ?? null,
      });
    } else {
      build.absent.push({ key: `fact:${label}`, reason: "A figure memoFacts gives that no atom maps: teach memoAtoms.ts its key before relying on it." });
    }
  }
}

const forecastYear = (build: Build, which: "first" | "final"): string =>
  which === "first" ? "forecast year one" : `forecast year ${inWords(build.input.results.dcf.base.projectedFinancials.length)}`;
const forecastYears = (build: Build): string => `forecast years one to ${inWords(build.input.results.dcf.base.projectedFinancials.length)}`;

/** A captive's comparables take consolidated debt less the finance arm's receivables (peerFigures, industrialDebt). */
function claimsBasis(company: CompanyFinancials): Basis {
  const financials = toHistoricalFinancials(company);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const debt = sheet?.totalDebt;
  return typeof debt === "number" && Number.isFinite(debt) && industrialDebt(financials, debt).receivables ? "net-of-finance-receivables" : "consolidated";
}

// ── New facts: the close, the implied margin, the forecast's average margin ──

function newFacts(build: Build): void {
  const { quote, results, company, subject } = build.input;
  const base = results.dcf.base;
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  if (income && periodLabel(income) === subject.period) {
    const period: DateAtom = {
      key: "company.period", label: "Period the reported figures cover", phrase: "the reported period", text: subject.period, unit: "date",
      measure: "period", period: subject.period, basis: "consolidated", iso: income.date,
      source: derived(`The latest income statement's period, ending ${income.date}, as the Financials tab labels it.`),
    };
    build.atoms.set(period.key, period);
  } else build.absent.push({ key: "company.period", reason: "No income statement labels the reported figures' period." });
  if (quote && !quote.manual) {
    const atom: DateAtom = {
      key: "market.close", label: "Closing date of the share price", phrase: "the close", text: longDate(quote.asOf), unit: "date",
      measure: "date", period: build.close, basis: "market", source: { kind: "market", source: quote.source, asOf: quote.asOf }, iso: quote.asOf,
    };
    build.atoms.set(atom.key, atom);
  } else build.absent.push({ key: "market.close", reason: quote ? "The share price was entered by hand, so it has no close." : "There is no share price." });
  const hasDcf = build.atoms.has("dcf.value.base");
  if (!hasDcf) {
    build.absent.push({ key: "dcf.margin.average", reason: "The memo states no DCF result." }, { key: "dcf.implied.margin", reason: "The memo states no DCF result." });
    return;
  }
  const years = base.projectedFinancials;
  put(build, {
    key: "dcf.margin.average", label: "Projected EBITDA margin, average of the forecast years, base case", phrase: "the base case's average EBITDA margin over the forecast",
    unit: "percent", measure: "ebitda-margin", period: forecastYears(build), basis: build.dcfBasis,
    source: model("The average of the projected years' EBITDA margin, as the DCF tab sets it beside the margin the price implies."),
    value: years.length ? years.reduce((sum, year) => sum + year.ebitdaMargin, 0) / years.length : null, format: (v) => percent(v),
  });
  const implied = base.reverseDCF.impliedEbitdaMargin;
  if (implied === null || implied === undefined || !Number.isFinite(implied)) {
    build.absent.push({ key: "dcf.implied.margin", reason: "No single EBITDA margin from −50% to 95%, held in every projected year, returns the share price on the DCF's other assumptions." });
    return;
  }
  put(build, {
    key: "dcf.implied.margin", label: "EBITDA margin the share price implies, held in every projected year, on the DCF's other assumptions",
    phrase: "the EBITDA margin the share price implies", unit: "percent", measure: "ebitda-margin", period: forecastYears(build), basis: build.dcfBasis,
    source: model("The single EBITDA margin, the same in every projected year, at which the base-case DCF value equals the share price, found by search from −50% to 95%. See the DCF tab."),
    value: implied, format: (v) => percent(v),
    assumes: "One EBITDA margin held in every projected year, with the base case's revenue growth, D&A, capital spending, working capital, tax and discount rate held"
      + (build.dcfBasis === "dcf-ex-finance-arm" ? ", and the finance arm's EBITDA out of every year as in the DCF." : "."),
  });
}

// ── Notes, restated ─────────────────────────────────────────────────────────

const NUM = String.raw`[−-]?[\d,]+(?:\.\d+)?`;

/** A figure read from a note: the existing atom when it is the same figure, else a new atom from the note. */
function noteFigure(build: Build, noteKey: string, printed: string, spec: Omit<NumberSpec, "value" | "format" | "text" | "source"> & {
  /** An atom that is this figure, if the note's rounding of its value gives `printed`. */
  same?: string;
  /** The model's exact value of the figure the note prints, if the model has it: it must round to `printed`. */
  exact?: number | null;
  source?: FigureSource;
}): NumberAtom | null {
  const parsed = shownValue(printed, spec.unit);
  const rounds = (value: number): boolean => parsed !== null && roundsTo(value, parsed, printed, spec.unit);
  if (spec.same) {
    const existing = build.atoms.get(spec.same);
    if (existing && existing.unit !== "date" && existing.unit === spec.unit && rounds(existing.value)) return existing;
    if (existing) {
      build.absent.push({ key: `${noteKey}:${spec.key}`, reason: `The note prints ${printed}, which is not ${existing.text} as the model has it.` });
      return null;
    }
  }
  if (spec.exact !== undefined && (spec.exact === null || !rounds(spec.exact))) {
    build.absent.push({ key: spec.key, reason: `The note prints ${printed}, which the model's own value does not round to.` });
    return null;
  }
  const { key, label, phrase, unit, measure, period, basis } = spec;
  return put(build, {
    key, label, phrase, unit, measure, period, basis, value: spec.exact ?? parsed, text: printed, format: () => printed, note: noteKey,
    source: spec.source ?? derived(`As the note on the starting assumptions states it: "${build.noteText}".`),
  });
}

/** Whether `value`, rounded as `printed` is written, is the figure printed. */
function roundsTo(value: number, parsed: number, printed: string, unit: NumberAtom["unit"]): boolean {
  const scale = unit === "percent" ? 100 : 1;
  const decimals = decimalsOf(printed);
  return Number((value * scale).toFixed(decimals)) === Number((parsed * scale).toFixed(decimals));
}

function state(build: Build, fact: ModelFact, kind: string, key: string, text: string): void {
  const atoms = slotsIn(text);
  if (atoms.some((slot) => !build.atoms.has(slot)) || build.statements.some((statement) => statement.key === key)) {
    keepAsContext(build, fact);
    return;
  }
  build.statements.push({ key, kind, text, atoms, from: { label: fact.label, value: fact.value } });
}

/** FNV-1a: a short, stable name for a note kept as context. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function keepAsContext(build: Build, fact: ModelFact): void {
  const group = fact.label.replace(/[^A-Za-z]+/g, "-").replace(/-+$/, "").toLowerCase();
  let key = `context.${group}.${shortHash(fact.value.replace(/\d/g, "#"))}`;
  if (build.context.some((note) => note.key === key)) key += "." + shortHash(fact.value);
  if (build.context.some((note) => note.key === key && note.text === fact.value)) return;
  build.absent.push({ key, reason: `${fact.label} retained for review only. No verified statement for this note.` });
  build.context.push({ key, label: fact.label, text: fact.value });
}

const TERMINAL_CAVEAT = "The present value of cash flows beyond the explicit forecast accounts for most of enterprise value. Test the discount rate and the selected terminal assumptions.";
const UTILITY_NOTE = /^Regulated utilities invest more than they earn while their rate base grows, so an unlevered DCF often comes out low or negative\./;
const MANAGED_CARE = /^A managed care insurer, or a group that owns one: its long-term investments back its medical reserves/;
const CAPTIVE = /^The consolidated figures include a captive finance arm\. To estimate industrial cash flow, the DCF removes the arm's EBITDA and D&A/;

/** A fact with no source: a name, a method word, a caveat or a note. Known notes are restated; the rest are context. */
function wordsFact(build: Build, fact: ModelFact): void {
  const { label, value } = fact;
  build.noteText = value;
  // SEC industry labels can be abbreviated or truncated. Do not turn them into prose.
  if (label === "Industry") return keepAsContext(build, fact);
  if (label === "Trading comparables: peers") {
    const names = listed(build.input.comps.peers.map((peer) => peer.name));
    return state(build, fact, "peers", "statement.peers", `The peers are ${names.replace(/\.+$/, "")}.`);
  }
  if (caveat(build, fact)) return;
  if (label === "DCF terminal value method") return state(build, fact, "terminal-method", "statement.terminalMethod", `The DCF's terminal value uses ${value}.`);
  const method = NO_RESULT[label];
  if (method && value.startsWith("No result")) {
    // The reason stays beside it as context: it is the app's own words, and may hold figures the memo does not get.
    keepAsContext(build, fact);
    return state(build, fact, "no-result", `statement.noResult.${method}`, `The ${label === "DCF" ? "DCF" : label.toLowerCase()} gives no result.`);
  }
  if (label === "Caveat" && value === TERMINAL_CAVEAT && build.atoms.has("dcf.terminalShare")) {
    return state(build, fact, "terminal-share", "statement.terminalShare", "Terminal value is {dcf.terminalShare} of the base-case DCF enterprise value.");
  }
  if (label === "Precedent methodology") return precedentNote(build, fact);
  if (label === "Caveat on the buyout") return buyoutNote(build, fact);
  if (label === "Note on the starting assumptions") return startingNote(build, fact);
  keepAsContext(build, fact);
}

const NO_RESULT: Record<string, string> = { DCF: "dcf", "Leveraged buyout": "lbo", "Trading comparables": "comps", "Precedent transactions": "precedents" };

const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

function precedentNote(build: Build, fact: ModelFact): void {
  const { value } = fact;
  let m: RegExpExecArray | null;
  const count = (key: string, printed: string, label: string, phrase: string, statement: string, basis: Basis = "deals") =>
    noteFigure(build, statement, printed, { key, same: key, label, phrase, unit: "count", measure: "count", period: "deal library", basis, source: derived(`As the precedent methodology note states it: "${value}".`) });
  if ((m = /^Library outcomes · (\d+) completed, (\d+) excluded\. Only completed library acquisitions enter the valuation, using terms at announcement\.$/.exec(value))) {
    const eligible = build.atoms.get("deals.eligible");
    if (!eligible || eligible.unit === "date" || eligible.value !== Number(m[1])) return keepAsContext(build, fact);
    const excluded = Number(m[2]) && count("deals.excluded", m[2]!, "Library announcements left out", "the library announcements left out", "statement.dealOutcomes");
    return state(build, fact, "deal-outcomes", "statement.dealOutcomes",
      `The precedent values use {deals.eligible} completed library deals on their announcement terms.`
      + (excluded ? ` The library excludes {deals.excluded} other ${excluded.value === 1 ? "announcement" : "announcements"}.` : ""));
  }
  if (value.startsWith("For comparison only · All ")) {
    const library = build.input.precedents.deals.filter((deal) => deal.id.startsWith("lib-"));
    const all = count("announcements.count", String(library.length), "All library announcements", "all library announcements", "statement.announcements", "announcements");
    const parts: string[] = [];
    for (const kind of ["evEbitda", "premium"] as const) {
      const premium = kind === "premium";
      const stats = statistics(library.map((deal) => premium ? deal.premium : deal.multiples.evEbitda));
      if (!stats || stats.count < 3) continue;
      const label = premium ? "offer premium" : "EV / EBITDA";
      const key = `announcements.${kind}`;
      const n = count(key + ".count", String(stats.count), `Announcements with ${label}`, `observations of ${label}`, "statement.announcements", "announcements");
      const median = put(build, { key: key + ".median", label: `Median ${label} including excluded offers`, phrase: `the median ${label} including excluded offers`,
        unit: premium ? "percent" : "multiple", measure: premium ? "offer-premium" : "multiple:evEbitda", period: "deal library", basis: "announcements",
        source: derived(`Median of usable ${label} observations including excluded offers.`), value: stats.median, format: premium ? percent : multiple });
      if (median && n) {
        median.sample = { count: stats.count, countKey: n.key };
        parts.push(`a median ${label} of {${median.key}} from {${n.key}} observations`);
      }
    }
    if (!all || !parts.length) return keepAsContext(build, fact);
    return state(build, fact, "announcements", "statement.announcements",
      `Including excluded offers, the {announcements.count} announcements give ${parts.join(" and ")}. These medians do not enter the valuation.`);
  }
  if ((m = /^EV \/ EBITDA: (\d+) of (\d+) deals are above (\d+)x and are left out as not meaningful\.$/.exec(value))) {
    const left = count("deals.evEbitda.notMeaningful", m[1]!, "Deals left out of EV / EBITDA as not meaningful", "the deals left out of EV / EBITDA as not meaningful", "statement.dealsNotMeaningful");
    const all = count("deals.eligible", m[2]!, "Eligible deals, as the precedent methodology counts them", "the eligible deals", "statement.dealsNotMeaningful");
    const cap = noteFigure(build, "statement.dealsNotMeaningful", m[3]! + "x", { key: "deals.evEbitda.meaningfulCap", label: "EV / EBITDA above which a deal's multiple is not meaningful", phrase: "the EV / EBITDA above which a deal's multiple is left out", unit: "multiple", measure: "multiple:evEbitda", period: "deal library", basis: "deals", source: derived(`As the precedent methodology note states it: "${value}".`) });
    if (!left || !all || !cap) return keepAsContext(build, fact);
    return state(build, fact, "deals-not-meaningful", "statement.dealsNotMeaningful",
      `{deals.evEbitda.notMeaningful} of the {deals.eligible} deals ${left.value === 1 ? "has an EV / EBITDA above {deals.evEbitda.meaningfulCap} and is" : "have an EV / EBITDA above {deals.evEbitda.meaningfulCap} and are"} left out of that multiple as not meaningful.`);
  }
  if ((m = /^(EV \/ Revenue|EV \/ EBITDA): (\d+) of (\d+) deals have this multiple; at least (\d+) are needed\.$/.exec(value)) ||
      (m = /^(Offer premium): (\d+) of (\d+) deals state a premium; at least (\d+) are needed\.$/.exec(value))) {
    const kind = DEAL_KIND[m[1]!]!;
    const what = m[1] === "Offer premium" ? "an offer premium" : `an ${m[1]}`;
    const have = count(`deals.${kind}.count`, m[2]!, `Deals with ${what}`, `the deals with ${what}`, `statement.dealsTooFew.${kind}`);
    const all = count("deals.eligible", m[3]!, "Eligible deals, as the precedent methodology counts them", "the eligible deals", `statement.dealsTooFew.${kind}`);
    const needed = count("deals.minimum", m[4]!, "Fewest deals a method needs", "the fewest deals a method needs", `statement.dealsTooFew.${kind}`);
    if (!have || !all || !needed) return keepAsContext(build, fact);
    return state(build, fact, "deals-too-few", `statement.dealsTooFew.${kind}`,
      `Only {${have.key}} of the {deals.eligible} deals ${m[1] === "Offer premium" ? (have.value === 1 ? "states" : "state") + " an offer premium" : `${have.value === 1 ? "has" : "have"} an ${m[1]}`}, fewer than the {deals.minimum} needed, so that method gives no value.`);
  }
  keepAsContext(build, fact);
}

function buyoutNote(build: Build, fact: ModelFact): void {
  const m = /^At about (\$[\d,]+ billion) of enterprise value on these terms, this would be far larger than any buyout done so far \(the largest have been around (\$\d+ billion)\), so what a sponsor could pay is for reference only and is not weighed with the other methods\.$/.exec(fact.value);
  if (!m) return keepAsContext(build, fact);
  const source = derived(`As the buyout caveat states it: "${fact.value}".`);
  const size = noteFigure(build, "statement.buyoutTooLarge", m[1]!, { key: "lbo.enterpriseValue", label: "Enterprise value of the buyout on these terms", phrase: "the buyout's enterprise value on these terms", unit: "billions", measure: "enterprise-value", period: "entry", basis: "buyout", source });
  const largest = noteFigure(build, "statement.buyoutTooLarge", m[2]!, { key: "lbo.largestDone", label: "Enterprise value of the largest buyouts done so far, about", phrase: "the largest buyouts done so far", unit: "billions", measure: "enterprise-value", period: "to date", basis: "buyout", source });
  if (!size || !largest) return keepAsContext(build, fact);
  state(build, fact, "buyout-too-large", "statement.buyoutTooLarge",
    "At about {lbo.enterpriseValue} of enterprise value, the buyout would be far larger than any done so far (around {lbo.largestDone}), so sponsor prices and returns are for reference only.");
}

function startingNote(build: Build, fact: ModelFact): void {
  const { value } = fact;
  const { results } = build.input;
  let m: RegExpExecArray | null;
  if (UTILITY_NOTE.test(value)) {
    return state(build, fact, "utility", "statement.utility", "For a regulated utility an unlevered DCF often comes out low or negative.");
  }
  if (MANAGED_CARE.test(value)) {
    return state(build, fact, "managed-care", "statement.managedCare", "Long-term investments back medical reserves, so they are not counted as cash.");
  }
  if (CAPTIVE.test(value)) {
    return state(build, fact, "captive", "statement.captive",
      "The DCF values the industrial business: it takes the finance arm's EBITDA and D&A out of every projected year, nets only the industrial business's own debt and cash, and adds the arm at its price to book.");
  }
  if ((m = /^([A-Z][A-Z.-]*) excluded from peers\. /.exec(value))) {
    return state(build, fact, "peer-excluded", `statement.peerExcluded.${m[1]}`, `${m[1]} is left out of the peer group.`);
  }
  // A consolidated captive's margin note: the DCF's own margins first, then the consolidated company's (captiveMarginNotes).
  const arm = results.financeArm;
  if (arm && (m = new RegExp(`^The default DCF's EBITDA margin (?:runs from (${NUM})% in year one to (${NUM})% in the final year|is (${NUM})% in every year), measured against consolidated revenue\\. The default DCF estimates industrial cash flow by removing (.+?) EBITDA \\((${NUM})% of consolidated revenue\\) and D&A from each projected year\\. Capital spending and working capital use consolidated ratios\\.(?: For the consolidated company, (.*))?$`).exec(value))) {
    const first = noteFigure(build, "statement.dcfMargin", (m[1] ?? m[3]!) + "%", { key: "dcf.margin.first", same: "dcf.margin.first", label: "Projected EBITDA margin, first year, base case", phrase: "the base case's first-year EBITDA margin", unit: "percent", measure: "ebitda-margin", period: forecastYear(build, "first"), basis: build.dcfBasis });
    const final = noteFigure(build, "statement.dcfMargin", (m[2] ?? m[3]!) + "%", { key: "dcf.margin.final", same: "dcf.margin.final", label: "Projected EBITDA margin, final year, base case", phrase: "the base case's final-year EBITDA margin", unit: "percent", measure: "ebitda-margin", period: forecastYear(build, "final"), basis: build.dcfBasis });
    const share = noteFigure(build, "statement.financeArm", m[5]! + "%", { key: "dcf.financeArm.ebitdaShare", exact: arm.ebitdaShare, label: `${possessiveOf(arm.arm)} EBITDA as a share of consolidated revenue`, phrase: `${possessiveOf(arm.arm)} EBITDA as a share of consolidated revenue`, unit: "percent", measure: "finance-arm-ebitda-share", period: "last twelve months", basis: "consolidated", source: model(arm.ebitdaBasis) });
    if (first && final && share && m[4] === possessiveOf(arm.arm)) {
      state(build, fact, "dcf-margin", "statement.dcfMargin", first.key === final.key || first.text === final.text
        ? `The DCF's EBITDA margin is {${first.key}} in every year, measured against consolidated revenue.`
        : `The DCF's EBITDA margin runs from {${first.key}} in year one to {${final.key}} in the final year, measured against consolidated revenue.`);
      state(build, fact, "finance-arm", "statement.financeArm", `The DCF takes ${possessiveOf(arm.arm)} EBITDA, {dcf.financeArm.ebitdaShare} of consolidated revenue, and its D&A out of every projected year; capital spending and working capital use consolidated ratios.`);
      if (m[6]) marginNote(build, fact, m[6].charAt(0).toUpperCase() + m[6].slice(1), true);
      return;
    }
    return keepAsContext(build, fact);
  }
  if (marginNote(build, fact, value, false)) return;
  if ((m = new RegExp(`^Historical revenue growth of (${NUM})% a year over the last (year|\\d+ years) is (held to|capped at) (${NUM})% for the first projected year`).exec(value))) {
    const span = m[2] === "year" ? 1 : Number(m[2]!.split(" ")[0]);
    const years = build.input.company.annual.incomeStatements;
    const start = years.at(-span - 1);
    const end = years.at(-1);
    const from = start?.revenue?.value;
    const to = end?.revenue?.value;
    const excluded = growthSteps(toHistoricalFinancials(build.input.company));
    const contiguous = start && years.slice(-span).every((year, i) =>
      year.fiscalYear === start.fiscalYear + i + 1 && !excluded.some((step) => step.fiscalYear === year.fiscalYear));
    const rate = contiguous && start && end && from && from > 0 && to && to > 0 && end.fiscalYear - start.fiscalYear === span
      ? (to / from) ** (1 / span) - 1 : null;
    const history = noteFigure(build, "statement.growthHeld", m[1]! + "%", { key: "history.growth", exact: rate, source: derived(`Revenue at ${end?.date} divided by revenue at ${start?.date}, raised to 1/${span}, less one.`), label: `Compound annual revenue growth over the last ${span === 1 ? "year" : `${span} years`}, as the starting assumptions measure it`, phrase: "the company's historical revenue growth", unit: "percent", measure: "revenue-growth", period: span === 1 ? "last fiscal year" : `last ${inWords(span)} fiscal years`, basis: "consolidated" });
    const held = noteFigure(build, "statement.growthHeld", m[4]! + "%", { key: "dcf.growth.first", same: "dcf.growth.first", label: "Projected revenue growth, first year, base case", phrase: "the base case's first-year revenue growth", unit: "percent", measure: "revenue-growth", period: forecastYear(build, "first"), basis: "consolidated" });
    if (!history || !held) return keepAsContext(build, fact);
    return state(build, fact, "growth-held", "statement.growthHeld",
      `Revenue grew {history.growth} a year over the last ${span === 1 ? "fiscal year" : `${inWords(span)} fiscal years`}. The base case ${m[3] === "held to" ? "holds" : "caps"} first-year growth at {${held.key}}${m[3] === "held to" ? " because of the company's size" : ""}, then fades it to the long-run rate.`);
  }
  if ((m = new RegExp(`^Net debt in the default DCF is (${NUM}) million( \\(net cash\\))?: the industrial business's own debt of (${NUM}) million .*? less its own cash of (${NUM}) million`).exec(value)) && arm) {
    const source = derived(`As the note on the starting assumptions states it: "${value}".`);
    const netDebt = noteFigure(build, "statement.dcfNetDebt", m[1]! + " million", { key: "dcf.netDebt", exact: results.dcfAssumptions.base.netDebt, label: "Net debt in the DCF", phrase: "signed DCF net debt", unit: "millions", measure: "net-debt", period: "latest balance sheet", basis: "dcf-ex-finance-arm", source });
    const debt = noteFigure(build, "statement.dcfNetDebt", m[3]! + " million", { key: "dcf.industrialDebt", label: "The industrial business's own debt", phrase: "the industrial business's own debt", unit: "millions", measure: "debt", period: "latest balance sheet", basis: "dcf-ex-finance-arm", source });
    const cash = noteFigure(build, "statement.dcfNetDebt", m[4]! + " million", { key: "dcf.industrialCash", label: "The industrial business's own cash", phrase: "the industrial business's own cash", unit: "millions", measure: "cash", period: "latest balance sheet", basis: "dcf-ex-finance-arm", source });
    if (!netDebt || !debt || !cash || Math.abs(debt.value - cash.value - netDebt.value) > 1) return keepAsContext(build, fact);
    if (netDebt.value < 0) {
      put(build, { key: "dcf.netCash", label: "Net cash added by the DCF", phrase: "industrial net cash", unit: "millions", measure: "net-cash",
        period: netDebt.period, basis: netDebt.basis, source: derived("Negative of signed industrial net debt."), value: -netDebt.value, format: dollars });
      delete netDebt.note;
    }
    const bridge = netDebt.value < 0 ? "adds net cash of {dcf.netCash}" : "subtracts net debt of {dcf.netDebt}";
    return state(build, fact, "dcf-net-debt", "statement.dcfNetDebt",
      `The DCF ${bridge} based on industrial debt of {dcf.industrialDebt} and cash of {dcf.industrialCash}. It excludes ${possessiveOf(arm.arm)} debt and cash and adds the arm at its price to book.`);
  }
  keepAsContext(build, fact);
}

const possessiveOf = (name: string): string => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/** The starting assumptions' margin notes (generateSharedOperatingDefaults). True when the note was restated. */
function marginNote(build: Build, fact: ModelFact, text: string, consolidated: boolean): boolean {
  let m: RegExpExecArray | null;
  const noteKey = consolidated ? "statement.marginPath.consolidated" : "statement.marginPath";
  const ltm = (printed: string) => noteFigure(build, noteKey, printed, { key: "company.ebitdaMargin", same: "company.ebitdaMargin", label: "EBITDA margin, " + build.ltm, phrase: "the last twelve months' EBITDA margin", unit: "percent", measure: "ebitda-margin", period: build.ltm, basis: "consolidated" });
  const average = (printed: string, years: number) => noteFigure(build, noteKey, printed, { key: "history.margin.average", label: `EBITDA margin, ${years}-year average, as the starting assumptions measure it`, phrase: `the ${inWords(years)}-year average EBITDA margin`, unit: "percent", measure: "ebitda-margin", period: `${inWords(years)}-year average`, basis: "consolidated" });
  const before = consolidated ? "Before removing the finance arm, the consolidated assumptions" : "The base case";
  if ((m = new RegExp(`^Margins start at the last twelve months' \\(EBITDA (${NUM})% of revenue\\) and move in equal steps to the (\\d+)-year average \\((${NUM})%\\) by the final year`).exec(text))) {
    const a = ltm(m[1]! + "%");
    const years = Number(m[2]);
    const b = average(m[3]! + "%", years);
    if (!a || !b) return false;
    state(build, fact, "margin-path", noteKey,
      `${before} start${consolidated ? "" : "s"} the EBITDA margin at the trailing level of {${a.key}} and move${consolidated ? "" : "s"} it in equal steps to the ${inWords(years)}-year average of {${b.key}} by the final year.`);
    return true;
  }
  if ((m = new RegExp(`^Margins are (the last twelve months'|the latest year's) \\(EBITDA (${NUM})% of revenue\\) in every year, not rising back to the (\\d+)-year average \\((${NUM})%\\)`).exec(text))) {
    const latest = m[1] === "the last twelve months'" ? ltm(m[2]! + "%") : noteFigure(build, noteKey, m[2]! + "%", { key: "history.margin.latestYear", label: "EBITDA margin, latest fiscal year", phrase: "the latest fiscal year's EBITDA margin", unit: "percent", measure: "ebitda-margin", period: "latest fiscal year", basis: "consolidated" });
    const years = Number(m[3]);
    const b = average(m[4]! + "%", years);
    if (!latest || !b) return false;
    state(build, fact, "margin-held", noteKey, `${before} hold${consolidated ? "" : "s"} the EBITDA margin at ${m[1]} {${latest.key}} in every year, not returning it to the ${inWords(years)}-year average of {${b.key}}.`);
    return true;
  }
  if ((m = new RegExp(`^Margins are (the last twelve months'|the latest year's) \\(EBITDA (${NUM})% of revenue\\), not the (\\d+)-year average \\((${NUM})%\\): the company has turned profitable`).exec(text))) {
    const latest = m[1] === "the last twelve months'" ? ltm(m[2]! + "%") : noteFigure(build, noteKey, m[2]! + "%", { key: "history.margin.latestYear", label: "EBITDA margin, latest fiscal year", phrase: "the latest fiscal year's EBITDA margin", unit: "percent", measure: "ebitda-margin", period: "latest fiscal year", basis: "consolidated" });
    const years = Number(m[3]);
    const b = average(m[4]! + "%", years);
    if (!latest || !b) return false;
    state(build, fact, "margin-turned-profitable", noteKey, `${before} use${consolidated ? "" : "s"} ${m[1]} EBITDA margin of {${latest.key}} in every year, not the ${inWords(years)}-year average of {${b.key}}, because the company has turned profitable.`);
    return true;
  }
  if ((m = new RegExp(`^Margins are the (\\d+)-year average's \\(operating margin (${NUM})%\\), not (the last twelve months'|the latest year's) \\((${NUM})%\\), which is more than (${NUM}) times that average`).exec(text))) {
    const years = Number(m[1]);
    const avg = noteFigure(build, noteKey, m[2]! + "%", { key: "history.operatingMargin.average", label: `Operating margin, ${years}-year average, as the starting assumptions measure it`, phrase: `the ${inWords(years)}-year average operating margin`, unit: "percent", measure: "operating-margin", period: `${inWords(years)}-year average`, basis: "consolidated" });
    const peak = noteFigure(build, noteKey, m[4]! + "%", { key: "history.operatingMargin.latest", label: `Operating margin, ${m[3] === "the last twelve months'" ? build.ltm : "latest fiscal year"}`, phrase: `${m[3]} operating margin`, unit: "percent", measure: "operating-margin", period: m[3] === "the last twelve months'" ? build.ltm : "latest fiscal year", basis: "consolidated" });
    if (!avg || !peak) return false;
    state(build, fact, "margin-cycle", noteKey, `${before} use${consolidated ? "" : "s"} the ${inWords(years)}-year average operating margin of {${avg.key}}, not ${m[3]} {${peak.key}}, which ${consolidated ? "they treat" : "it treats"} as a cyclical peak.`);
    return true;
  }
  return false;
}

// ── The atoms ───────────────────────────────────────────────────────────────

/**
 * A company's memo facts as atoms, with its notes restated, or why it gets none. `kind` is the company's kind as loaded
 * (loadCompany): only "operating" has memo facts of this shape.
 */
export function memoAtoms(kind: string, input: MemoFactsInput | null): MemoAtomsResult {
  try {
    return buildAtoms(kind, input);
  } catch {
    return { ok: false, refused: { code: "invalid-input", reason: "Could not verify this company's memo inputs." } };
  }
}

function buildAtoms(kind: string, input: MemoFactsInput | null): MemoAtomsResult {
  const refused = refusalFor(kind, input);
  if (refused || !input) return { ok: false, refused: refused ?? { code: "not-operating", reason: "No operating workspace." } };
  const { quote, subject, results } = input;
  const build: Build = {
    input,
    facts: memoFacts(input),
    atoms: new Map(),
    ranges: [],
    statements: [],
    context: [],
    absent: [],
    dcfBasis: results.financeArm ? "dcf-ex-finance-arm" : "consolidated",
    close: quote && !quote.manual ? `${longDate(quote.asOf)} close` : "the share price entered",
    ltm: subject.period,
    noteText: "",
  };
  // Figures first, so a note can reuse the atom that is its own figure; then the words.
  const words = build.facts.filter((fact) => !fact.source);
  build.facts = build.facts.filter((fact) => fact.source);
  atomsFromFacts(build);
  newFacts(build);
  build.facts = words;
  atomsFromFacts(build);
  // A figure read from a note serves the statement that restates it: if no statement uses it, the note is context and
  // the figure is not offered.
  const years = results.dcf.base.projectedFinancials;
  const flatPaths: NonNullable<MemoAtoms["flatPaths"]> = [];
  // Numerical dust in EBITDA ÷ revenue is not a change in the assumed margin.
  const flat = (rates: number[]) => rates.length > 1 && rates.every((r) => Math.abs(r - rates[0]!) < 1e-12);
  if (flat(years.map((y) => y.ebitdaMargin))) flatPaths.push("margin");
  if (flat(years.map((y) => y.revenueGrowthRate))) flatPaths.push("growth");
  const lead = headline(build);
  samples(build);
  checkGrowth(build);
  watchInputs(build, lead);
  recentAcquisition(build);
  // Where peers lead for a reason of the company's own, the two methods' values mislead without it.
  if (lead === "comps") statedWith(build, "lead", (key) => /^(?:peers\.\w+|dcf)\.value\./.test(key));
  if (results.sponsorPrice.base.tooLarge && !build.statements.some((s) => s.kind === "buyout-too-large")) {
    state(build, { group: "lbo", label: "Buyout size", value: results.sponsorPrice.base.tooLarge },
      "buyout-too-large", "statement.buyoutTooLarge", "The buyout size makes sponsor results illustrative only.");
  }
  if (!(results.dcf.base.enterpriseValue > 0) && build.atoms.delete("dcf.terminalShare")) {
    build.absent.push({ key: "dcf.terminalShare", reason: "A share of non-positive enterprise value is not meaningful." });
  }
  const used = new Set(build.statements.flatMap((statement) => statement.atoms));
  for (const atom of [...build.atoms.values()]) {
    if (atom.note && !used.has(atom.key)) build.atoms.delete(atom.key);
  }
  for (const s of build.statements) if (s.statedWith) s.statedWith = s.statedWith.filter((key) => build.atoms.has(key));
  const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return {
    ok: true, lead, flatPaths, beforeStockComp: Boolean(input.inputs.ebitdaBeforeStockComp),
    atoms: [...build.atoms.values()].sort(byKey),
    ranges: build.ranges.sort(byKey),
    statements: build.statements.sort(byKey),
    context: build.context.sort(byKey),
    absent: build.absent.sort(byKey),
  };
}

// The reliability statement: this opening, then one sentence for each thing the model's warning doubts (`doubtsIn`).
const FLAGGED = "The model flags valuation reliability.";
const DCF_FAR = "The base DCF is far from the share price and should be treated as a sensitivity check.";
/** Alone, the one reliability statement that leaves a side on another method as firm as its evidence. */
export const DCF_DOUBTED = `${FLAGGED} ${DCF_FAR}`;
/** The warning about the figures themselves, and what an unknown warning reads as. */
export const UNDER_REVIEW = `${FLAGGED} The valuation depends on assumptions under review.`;
/** The sentences that make any side tentative, and not only one resting on the value they name. */
export const DOUBTS_ALL = ["The valuation depends on assumptions under review.", "The valuation depends on a close-call assumption and should be treated as tentative."] as const;

function reliability(review: string, keepsLead: boolean): string {
  const doubts = doubtsIn(review, keepsLead);
  return [FLAGGED,
    doubts.assumptions && DOUBTS_ALL[0],
    doubts.closeCall && DOUBTS_ALL[1],
    doubts.peers && `The value per share on the peers' median ${doubts.peers} is far from the share price and should be treated as tentative.`,
    doubts.ebitda && "The share price implies an unusual multiple of trailing EBITDA, so any value based on that EBITDA should be treated as tentative.",
    doubts.dcf && DCF_FAR].filter(Boolean).join(" ");
}

// Some default decisions leave the engine only as notes. Recognise the decision, never
// copy its figures. Unknown variants remain in context with an explicit absence.
function caveat(build: Build, fact: ModelFact): boolean {
  const { company, inputs, results, lens } = build.input;
  const note = fact.value;
  const warn = company.warnings.find((warning) => warning.message === note);
  const say = (kind: string, text: string) => {
    state(build, fact, kind, "statement." + kind, text);
    return true;
  };
  if (lens?.review === note) return say("reliability", reliability(note, lens.reviewKeepsLead === true));
  if (lens?.differentLens === note) return say("differentLens", "The company's business calls for a different valuation method from a standard operating DCF.");
  if (warn?.code === "debt-carried-forward") return say("debtEstimate", "Debt is carried forward from an earlier balance sheet, so current net debt is an estimate.");
  if (warn?.code === "mixed-reporting-basis") return say("mixedPeriods", "Quarterly and trailing figures may mix reporting bases. The implied fourth quarter is unusual.");
  if (warn?.code === "history-restated" && warn.period) {
    const year = company.annual.incomeStatements.find((y) => "FY" + y.fiscalYear === warn.period);
    if (!year) return false;
    build.atoms.set("history.restated", { key: "history.restated", unit: "date", iso: year.date, text: warn.period,
      label: "First restated year", phrase: "the first restated year", period: warn.period, measure: "period", basis: "consolidated", source: derived(note) });
    return say("restated", "The restated history starts in {history.restated}. Growth across that break is excluded.");
  }
  if (fact.label === "Buyout return constraint" && results.sponsorPrice.base.demandingReason === note) {
    return say("returnConstraint", "The buyout model finds no entry price for a {lbo.targetReturn.demanding} return on these terms.");
  }
  if (fact.label !== "Note on the starting assumptions") return false;
  if (/^The effective tax rate |^No profitable year to measure/.test(note)) {
    put(build, { key: "dcf.taxRate", label: "Base operating tax rate", phrase: "the model tax rate", unit: "percent",
      measure: "tax-rate", period: forecastYears(build), basis: build.dcfBasis, value: inputs.shared.taxRate, format: percent,
      source: model("Tax rate in the shared operating assumptions.") });
    return say("tax", (note.startsWith("No profitable") ? "No profitable year supports a measured tax rate." : "The historical effective tax rate is unusually high in at least one year.")
      + " The model uses {dcf.taxRate}.");
  }
  if (/^Growth is measured over |^First-year growth is assumed .*leaving out/.test(note)) {
    const acquisitions = growthSteps(toHistoricalFinancials(company)).filter((s) => s.kind === "acquisition" && note.includes("to FY" + s.fiscalYear + ", revenue up"));
    if (acquisitions.length) {
      const periods = acquisitions.map((step) => {
        const year = company.annual.incomeStatements.find((y) => y.fiscalYear === step.fiscalYear)!;
        const key = "history.acquisition.fy" + year.fiscalYear;
        build.atoms.set(key, { key, unit: "date", iso: year.date, text: "FY" + step.fiscalYear, label: "Acquisition year excluded from growth",
          phrase: "an excluded growth year", period: year.date, measure: "period", basis: "consolidated", source: derived(step.why) });
        return "{" + key + "}";
      });
      return say("acquisition", "Acquisition effects exclude growth into " + listed(periods) + " from the historical trend.");
    }
    return say("excludedGrowth", "The growth assumption excludes breaks in the reported revenue history.");
  }
  if (/^Growth is measured from .*pandemic/.test(note)) return say("rebound", "The growth estimate excludes pandemic rebound years.");
  if (/left out of the margins and the cycle test/.test(note)) return say("excludedMargins", "An unusually weak year is excluded from the margin history and cycle test.");
  if (/^Year one's EBITDA .*twelve months/.test(note)) return say("oneOff", "The starting margin uses fiscal history because the latest twelve months may reflect a temporary dip.");
  if (note.includes("a commodity price spike")) return say("commodity", "The model treats the latest period as a commodity spike and starts from fiscal revenue and historical margins.");
  if (note.includes("a chip business in the down-leg")) return say("chipCycle", "The forecast starts in a semiconductor downturn and assumes no full return to peak revenue.");
  if (note.includes("is left out of the starting margin") && upsideOneOff(adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments))) {
    return say("oneOff", "The model excludes an unusually high margin from its starting assumptions as a possible one-off gain.");
  }
  if (transactionNote(company, build.input.quote?.asOf) === note && note.includes("released results through")) {
    const release = limitations[company.identity.ticker]!;
    build.atoms.set("company.releasePeriod", { key: "company.releasePeriod", label: "Earnings release period end",
      phrase: "the earnings release period end", text: longDate(release.through), unit: "date", iso: release.through,
      period: release.through, measure: "period", basis: "consolidated", source: derived("SEC " + release.accession) });
    return say("release", "The earnings release through {company.releasePeriod} postdates the filed statements used here.");
  }
  if (note.startsWith("Affiliate review.")) return say("affiliate", "The model flags the treatment of affiliate earnings for review.");
  return false;
}

function headline(build: Build) {
  const { lens, subject, results, comps } = build.input;
  const base = results.dcf.base;
  const choice = headlineWithComps(lens, { ltmEbitda: subject.ebitda, terminalShare: base.terminalValue.tvAsPctOfEV,
    dcfValue: base.errors.length ? null : base.impliedSharePrice }, comps.result.implied);
  const reason = lens?.utility ? "regulated investment can depress free cash flow"
    : lens?.managedCare ? "earnings reflect the managed care business"
    : lens?.captiveFinance ? "consolidated EBITDA includes a finance arm"
    : lens?.differentLens ? "the standard DCF is a poor fit for this business"
    : lens?.review && !lens.reviewKeepsLead ? "the model figures are under review"
    : subject.ebitda !== null && subject.ebitda < 0 ? "trailing EBITDA is negative"
    : "the DCF depends heavily on terminal value";
  const lead = choice.lead;
  const text = lead === "comps" ? `Peer ${MULTIPLE_LABEL[choice.multiple]} leads because ${reason}.`
    : lead === "none" ? "Neither method gives a meaningful headline value."
    : choice.notMeaningful ? "The DCF leads because the peer method gives no positive value."
    : "The DCF leads under the standard operating model. Peer multiples serve as a cross-check.";
  state(build, { label: "Headline method", value: choice.reason ?? choice.notMeaningful ?? text, group: "dcf" }, "lead", "statement.lead", text);

  return lead;
}

/** Goodwill itself up by at least this share of total assets: the rise is a business bought, not only a licence or a patent. The acquisition warning's own floor (acquisitions.ts). */
const PURCHASE = 0.05;

/**
 * An acquisition the trailing figures do not mention (FIS: trailing growth of 23.6%, with a business bought in January
 * inside it). The acquisition warning proves one: what is said then follows from its date and the ends of the trailing
 * period and of the latest balance sheet. Without a warning, goodwill and intangibles up by more than the growth
 * estimate's own threshold (STEP_GOODWILL) over a year only suggest one, so what was measured is said, and that growth
 * may include acquired revenue. Sets which figures mislead without it (`AFFECTED`).
 */
function recentAcquisition(build: Build): void {
  const { company } = build.input;
  const growth = build.atoms.has("company.revenueGrowth");
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  if (!income) return;
  const date = (key: string, iso: string, phrase: string, source: FigureSource) => build.atoms.set(key, { key, unit: "date", iso, text: longDate(iso),
    label: phrase.charAt(0).toUpperCase() + phrase.slice(1), phrase, period: iso, measure: "date", basis: "consolidated", source });
  const say = (label: string, value: string, text: string, affected: (key: string) => boolean) => {
    state(build, { group: "company", label, value }, "trailing-acquisition", "statement.trailingAcquisition", text);
    statedWith(build, "trailing-acquisition", affected);
  };

  const warning = company.warnings.find((w) => w.code === ACQUISITION_WARNING);
  // Saved warnings from before the field name the day in words.
  const completed = warning && (warning.event ?? /\bcompleted on (\d{4}-\d{2}-\d{2})\b/.exec(warning.message)?.[1]);
  const reported = warning && /\(8-K filed (\d{4}-\d{2}-\d{2}),/.exec(warning.message)?.[1];
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1);
  // Without the day it closed, only its bounds are known: a filing follows the closing by up to FILING_LAG_DAYS.
  const [first, last] = [completed ?? (reported && plusDays(reported, -FILING_LAG_DAYS)), completed ?? reported];
  const closedBy = (end: string): boolean | null => (last! <= end ? true : first! > end ? false : null);
  const onSheet = first && sheet ? closedBy(sheet.date) : null;
  if (warning && first && onSheet !== null) {
    date("company.acquisitionDate", (completed ?? reported)!, completed ? "the acquisition's completion" : "the filing that reported the acquisition", derived(warning.message));
    const deal = `An acquisition ${completed ? "completed" : "reported"} on {company.acquisitionDate}`;
    const inTrailing = closedBy(income.date);
    const [either, debt] = [(key: string) => AFFECTED.trailing.test(key) || AFFECTED.netDebt.test(key), (key: string) => AFFECTED.netDebt.test(key)];
    const paid = onSheet ? "while the latest balance sheet already carries what was paid for it" : "and is not on the latest balance sheet, which predates it";
    return say("Acquisition and the trailing figures", warning.message,
      inTrailing ? `${deal} is in trailing revenue and earnings only from ${completed ? "that date" : "its completion"}, ${paid}.${growth ? " Trailing revenue growth includes the acquired revenue." : ""}`
      // The bounds fall either side of the period's end: whether any of it is inside is not known.
      : inTrailing === null ? `${deal} is in trailing revenue and earnings only from its completion, if at all, ${paid}.`
      : onSheet ? `${deal} is not in trailing revenue and earnings, which end before it, ${paid}.`
      : `${deal} is in neither trailing revenue and earnings nor the latest balance sheet: both predate it.`, inTrailing === false ? debt : either);
  }
  if (!growth) return;
  type Sheet = CompanyFinancials["annual"]["balanceSheets"][number];
  const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const yearBefore = (sheet: Sheet) => [...company.quarterly.balanceSheets, ...company.annual.balanceSheets].find((s) => Math.abs(days(s.date, sheet.date) - 365) <= 20);
  /** The lines that rose together, by enough, or null. */
  const risen = (before: Sheet | undefined, after: Sheet): string | null => {
    const assets = before?.totalAssets?.value;
    const [from, to] = [before?.goodwill?.value, after.goodwill?.value];
    if (!assets || !(assets > 0) || from == null || to == null || !(to - from > PURCHASE * assets)) return null;
    // Intangibles count, and are named, only where both sheets state them: a line on one sheet alone is no movement.
    const [had, has] = [before?.intangibleAssets?.value, after.intangibleAssets?.value];
    const both = had != null && has != null;
    return to - from + (both ? has - had : 0) > STEP_GOODWILL * assets ? (both ? "Goodwill and intangible assets together" : "Goodwill") : null;
  };
  // Both spans lie inside the two trailing years that growth compares, so a business bought is in more of the later one.
  for (const sheet of [company.ltm.balanceSheet, company.annual.balanceSheets.at(-1)]) {
    const lines = sheet && sheet.date <= income.date && days(sheet.date, income.date) < 366 ? risen(yearBefore(sheet), sheet) : null;
    if (!sheet || !lines) continue;
    date("company.goodwillDate", sheet.date, "the balance sheet that shows the rise in goodwill",
      derived(`${lines} at ${sheet.date} less a year earlier, against total assets then: above ${STEP_GOODWILL * 100}%.`));
    // Undated, it qualifies growth alone: nothing says whether the trailing year holds all of the business or part of it.
    return say("Rise in goodwill", `${lines} rose by more than ${STEP_GOODWILL * 100}% of total assets in the year to ${sheet.date}.`,
      `${lines} rose in the year to {company.goodwillDate}, so trailing revenue growth may include acquired revenue.`, (key) => key === "company.revenueGrowth");
  }
}

/**
 * The figures worked out from each of the two things an acquisition moves at different times: the trailing period's
 * revenue and earnings, which the forecast also starts from, and the latest balance sheet's net debt. A growth rate,
 * margin or discount rate the model assumes is neither. A test moves each input and holds this to every figure that
 * moves with it (memoRelations.statedWith.test.ts). A figure the relations work out from these is added there (DERIVED_ATOMS).
 */
export const AFFECTED = {
  trailing: /^(?:company\.(?:revenue|revenueGrowth|ebitda|ebitdaMargin|netIncome)|(?:peers\.\w+|deals\.ev\w+)\.value\.\w+|dcf\.(?:enterpriseValue|(?:value|ufcf|implied)\.\w+)|lbo\.(?:entryMultiple|enterpriseValue|moic|(?:irr|sponsorPrice)\.\w+))$/,
  netDebt: /^(?:company\.claims|(?:peers|deals)\.ev\w+\.value\.\w+|dcf\.(?:netDebt|(?:value|implied)\.\w+)|lbo\.(?:entryMultiple|enterpriseValue|moic|(?:irr|sponsorPrice)\.\w+))$/,
};

/** Names the figures that mislead without the statement of this kind (`Statement.statedWith`). */
function statedWith(build: Build, kind: string, affected: (key: string) => boolean): void {
  const statement = build.statements.find((s) => s.kind === kind), keys = [...build.atoms.keys()].filter(affected).sort();
  if (statement && keys.length) statement.statedWith = keys;
}

function samples(build: Build) {
  const { comps, precedents, quote } = build.input;
  const sampleSize = (family: "peers" | "deals", method: string, count: number) => {
    const key = `${family}.${method}.count`;
    if (build.atoms.has(key)) return key;
    const label = method === "premium" ? "offer premium" : MULTIPLE_LABEL[method as MultipleKind];
    const phrase = `${family} contributing to median ${label}`;
    put(build, { key, label: phrase, phrase, unit: "count", measure: "sample-count", basis: family, value: count,
      period: family === "peers" ? "peer sample" : "deal library", source: derived("Count of usable " + label + " observations."), format: String });
    return key;
  };
  for (const atom of [...build.atoms.values()]) {
    const [family, method] = atom.key.split(".");
    if (family === "peers" && !atom.key.endsWith(".count")) {
      const kind = method as MultipleKind;
      const count = comps.result.statistics[kind]?.count;
      const prices = comps.result.peers.filter((p) => p.multiples[kind] !== null).map(({ ticker }) =>
        ({ ticker, asOf: comps.peers.find((p) => p.ticker === ticker)?.priceAsOf ?? null }));
      if (!count || prices.length !== count) throw new Error("Missing peer sample");
      atom.sample = { count, prices, countKey: sampleSize("peers", kind, count) };
      const dates = [...new Set(prices.map((p) => p.asOf ? longDate(p.asOf) : "undated"))].sort();
      atom.period = "Peer prices: " + dates.join(", ");
    }
    if (family === "deals" && /\.(median|value\.(low|high))$/.test(atom.key)) {
      const count = precedents.statistics[method as keyof typeof precedents.statistics]?.count;
      if (!count) throw new Error("Missing deal sample");
      atom.sample = { count, countKey: sampleSize("deals", method!, count) };
      if (method === "premium" && atom.unit === "per-share") {
        atom.label += " (own price plus takeover premium)";
        atom.assumes = "Share price multiplied by one plus the offer premium. No independent valuation.";
      }
    }
  }
  for (const peer of comps.peers) {
    if (!peer.priceAsOf || !quote || peer.priceAsOf >= quote.asOf) continue;
    const key = "market.peer." + peer.ticker;
    build.atoms.set(key, { key, unit: "date", iso: peer.priceAsOf, text: longDate(peer.priceAsOf), label: peer.name + " earlier close",
      phrase: "the earlier peer close", period: peer.priceAsOf, measure: "date", basis: "market", source: derived("Peer price as of " + peer.priceAsOf) });
    state(build, { label: "Older peer price", value: peer.priceAsOf, group: "comps" }, "olderPeer", "statement.olderPeer." + peer.ticker,
      `The peer price for ${peer.ticker} is from the earlier close on {${key}}.`);
  }

}

function checkGrowth(build: Build) {
  const { company, inputs, quote, results } = build.input;
  const base = results.dcf.base;
  const raw = toHistoricalFinancials(company);
  const growth = build.atoms.get("dcf.implied.growth");
  if (!growth) build.absent.push({ key: "dcf.implied.growth", reason: "No usable implied growth solution." });
  if (growth && growth.unit !== "date" && quote) {
    const f = adjustedFinancials(raw, inputs.ebitdaAdjustments);
    const entry = entryFigures(f, entryOptions(inputs, quote.price));
    const market = quote.price * entry.dilutedShares;
    const { historicals } = toDcfHistoricals(f, { price: quote.price, marketCap: quote.marketCap ?? market, enterpriseValue: market + entry.netDebt });
    const a = results.dcfAssumptions.base;
    const reprice = (rates: number[]) => {
      const rerun = calculateDCF(historicals, { ...a, revenueGrowthRates: rates });
      return rerun.errors.length ? NaN : rerun.impliedSharePrice;
    };
    // Check both the solved constant path and the actual base path with a one-basis-point bump.
    const flat = Array<number>(a.projectionYears).fill(growth.value);
    const price = reprice(flat);
    const higher = (rates: number[]) => reprice(rates.map((rate) => rate + 0.0001));
    const solved = Math.abs(price - quote.price) < 0.005;
    if (!solved || !(higher(flat) > price && higher(a.revenueGrowthRates) > base.impliedSharePrice)) {
      build.atoms.delete(growth.key);
      build.absent.push({ key: growth.key, reason: solved ? "The DCF does not rise with faster growth on both the solved and base paths." : "The solution does not reproduce the price." });
    }
  }

}

function watchInputs(build: Build, lead: MemoAtoms["lead"]) {
  const { company, results, subject } = build.input;
  const base = results.dcf.base;
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  const flags = new Set(build.statements.map((s) => s.kind));
  const omit = (what: string, reason: string) => build.absent.push({ key: "watch." + what, reason });
  const why = lead !== "dcf" ? "DCF does not lead the valuation."
    : !(base.impliedSharePrice > 0) || !build.atoms.has("dcf.value.base") ? "No positive base DCF."
    : flags.has("commodity") || flags.has("release") || flags.has("mixedPeriods") ? "The reported and forecast bases may differ."
    : null;
  if (why) {
    omit("growth", why);
    omit("margin", why);
    return;
  }
  // Material for a reproducible filing watch means any change to EBITDA, even
  // one too small to change the printed margin. Require the filing bridge too.
  const op = income?.operatingIncome?.value;
  const da = income?.depreciationAndAmortization?.value;
  if (results.financeArm || flags.has("oneOff") || !income?.revenue?.value || op == null || da == null || subject.ebitda !== op + da ||
      subject.ebitda !== income?.ebitda?.value || subject.sources?.ebitda?.kind === "estimated") {
    omit("margin", "Requires unadjusted operating income plus D&A on the same consolidated basis.");
  }
  const fy = company.annual.incomeStatements.at(-1);
  const qs = company.quarterly.incomeStatements.filter((q) => income && q.date <= income.date).slice(-8);
  const sum = (rows: typeof qs) => rows.reduce((total, q) => total + (q.revenue?.value ?? NaN), 0);
  const now = income?.revenue?.value;
  const prior = sum(qs.slice(0, 4));
  const first = base.projectedFinancials[0];
  const ytd = fy ? sum(qs.filter((q) => q.date > fy.date)) : NaN;
  const consecutive = qs.every((q, i) => {
    if (i === 0) return true;
    const days = (Date.parse(q.date) - Date.parse(qs[i - 1]!.date)) / 86_400_000;
    return days >= 80 && days <= 100;
  });
  if (!now || !first || !consecutive || qs.length !== 8 || qs.at(-1)?.date !== income?.date || sum(qs.slice(-4)) !== now || !(prior > 0) ||
      !fy?.revenue?.value || !(ytd < fy.revenue.value * (1 + first.revenueGrowthRate))) {
    omit("growth", "Cannot reconcile two trailing years or year-to-date sales already reach the annual growth benchmark.");
  } else {
    put(build, { key: "company.revenueGrowth", label: "Trailing revenue growth year over year", phrase: "trailing revenue growth", unit: "percent",
      measure: "revenue-growth", period: subject.period, basis: "consolidated", value: now / prior - 1, format: percent,
      source: derived(`Four quarters through ${income.date} divided by four quarters through ${qs[3]!.date}, less one.`) });
  }
}
