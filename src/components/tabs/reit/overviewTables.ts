// =============================================================================
// THE REIT OVERVIEW AND MEMO TABLES
// The value per share by method behind the football field's bars, the headline
// figures (value against the price, FFO and AFFO per share, NAV, the implied
// cap rate, P/FFO, the dividend and its payout, leverage), and the memo's facts
// by group. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials } from "@/data/model";
import type { ValuationRange } from "@/engines/football/engine";
import type { ReitResults } from "@/workspace/kinds/reit";
import type { KindMemoFact } from "@/workspace/kinds/types";
import { percent } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { tape, term } from "@/workspace/terms";
import { derivedCell, filedCell, filingTextCell, finite, meaningful, MEANINGFUL_MULTIPLE, MILLION, missingCell, modelCell } from "./cells";

const m = (value: number | null | undefined): number | null => (finite(value) ? value / MILLION : null);

export const METHOD_COLUMNS: SheetColumn[] = [
  { key: "low", label: "Low" },
  { key: "mid", label: "Central" },
  { key: "high", label: "High" },
];

/** The football field's bars named in words on the page: the multiple spelled out, its short form after it. */
const PLAIN_LABEL: Record<string, string> = {
  evToEbitda: "Peers' EV to EBITDA",
  priceToFfo: "Peers' price to FFO",
  priceToAffo: "Peers' price to AFFO",
  priceToNav: "Peers' price to NAV",
  dealPriceToFfo: "Deals' price to FFO",
};

/** A bar's name on the page: in words where the spec gives a short form. */
export const plainLabel = (range: Pick<ValuationRange, "id" | "label">): string => PLAIN_LABEL[range.id] ?? range.label;

/** What the short forms mean, said once at the head of the overview. */
export const REIT_TERMS =
  "NOI is net operating income, rent less the costs of running the properties; FFO (funds from operations) is net income with real estate depreciation and gains on sale taken out; AFFO (adjusted FFO) also takes off straight-line rent and the capital spent to keep the properties let; NAV (net asset value) is the properties at a cap rate (NOI ÷ value, the yield a buyer accepts) less debt and other claims; EBITDA here is EBITDA for real estate (EBITDAre).";

/** One row per football bar, in the chart's order, so every bar's figures can be selected. The market row reads its quote. */
export function methodRows(rows: ValuationRange[], quote: { source: string; asOf: string } | null): SheetRow[] {
  return rows.map((range) => {
    const market = range.method === "market";
    const source = market && quote ? { kind: "market" as const, source: quote.source, asOf: quote.asOf } : { kind: "model" as const, formula: `${range.label}: ${range.basis.charAt(0).toLowerCase()}${range.basis.slice(1)}` };
    return {
      key: range.id,
      label: plainLabel(range),
      cells: [
        { value: range.low, kind: "perShare", source },
        range.mid !== null ? { value: range.mid, kind: "perShare", source } : missingCell("perShare", market ? "A trading range has no central value." : "This method gives a range only."),
        { value: range.high, kind: "perShare", source },
      ],
    };
  });
}

/** The headline figures, one column. */
export function keyFigureRows(results: ReitResults, company: CompanyFinancials, quote: { source: string; asOf: string } | null): SheetRow[] {
  const { valuation, headline, sources, settings, figures } = results;
  const own = valuation.multiples;
  const ps = valuation.perShare;
  // P/FFO and the payout are on FFO per share as the 10-K reports it where it does, else on ours.
  const reportedYear = results.reportedFfo.fiscalYear ? `, fiscal ${results.reportedFfo.fiscalYear}` : "";
  const ffoUsed = ps.ffoBasis === "reported" ? `FFO per share as reported${reportedYear}` : "FFO per share and unit";
  const ffoTerm = ps.ffoBasis === "reported" ? `FFO per share as reported${reportedYear}` : "FFO per share and unit";
  const ffoForm = ps.ffoBasis === "reported" ? ("reported" as const) : ("derived" as const);
  const price = results.price;
  const lev = valuation.capRate.leverage;
  const noPrice = "No share price is available.";
  return [
    { key: "section-value", label: "Value against the price" },
    {
      key: "value",
      label: `Value per share: ${headline.method.charAt(0).toLowerCase()}${headline.method.slice(1)}`,
      style: "total",
      cells: [modelCell(headline.perShare, "perShare", `${headline.method}, on the settings in use${headline.fellBack ? `. ${headline.fellBack}` : ""}`, undefined, undefined, headline.fellBack ?? "No method gives a value.")],
    },
    { key: "price", label: "Share price", cells: [quote && price !== null ? { value: price, kind: "perShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } } : missingCell("perShare", noPrice)] },
    {
      key: "valueToPrice",
      label: "Value against the price",
      style: "ratio",
      cells: [modelCell(finite(headline.perShare) && price !== null ? headline.perShare / price - 1 : null, "percent", "Value per share ÷ share price − 1", tape(term("Value per share", headline.perShare, "perShare", "model"), term("Share price", price, "perShare", "market", "÷")), 1, noPrice)],
    },

    { key: "section-earnings", label: `Earnings, ${results.period?.isLtm ? "last twelve months" : (results.period?.label ?? "latest period")}` },
    { key: "noi", label: "Net operating income", cells: [filedCell(company, sources.noi, "millions", "Net operating income is not filed and cannot be derived.")] },
    {
      key: "ffoPerShare",
      label: "FFO per share and unit, ours",
      cells: [derivedCell(ps.ffoDerived, "perShare", "Nareit FFO ÷ (shares + operating partnership units). See the Financials tab.", tape(term("FFO", m(valuation.ffo.ffo), "millions", "derived"), term("Shares and units, millions", m(ps.sharesAndUnits), "shares", "derived", "÷")), undefined, valuation.ffo.reason ?? undefined)],
    },
    ...(finite(results.reportedFfo.perShare)
      ? [
          {
            key: "reportedFfoPerShare",
            label: `FFO per share as reported${results.reportedFfo.fiscalYear ? `, fiscal ${results.reportedFfo.fiscalYear}` : ""}${results.reportedFfo.oneOff ? ", one-off charge added back" : ""} (P/FFO uses it)`,
            cells: [filingTextCell(company, results.reportedFfo.source, results.reportedFfo, "perShare", "The filing gives no FFO per share.")],
          },
          ...(results.reportedFfo.oneOff
            ? [
                {
                  key: "printedFfoPerShare",
                  label: "FFO per share as printed, the one-off charge in it",
                  cells: [filingTextCell(company, results.reportedFfo.oneOff.printed, results.reportedFfo, "perShare", "The filing gives no FFO per share.")],
                },
              ]
            : []),
          {
            key: "reportedFfoGap",
            label: "Ours for the same year against the reported",
            style: "ratio" as const,
            cells: [
              derivedCell(
                results.reportedFfo.gapShare,
                "percent",
                "Our FFO per share and unit for the reported year ÷ the reported figure − 1: the cross-check",
                tape(term("Ours, same year", results.reportedFfo.oursPerShare, "perShare", "derived"), term("As reported", results.reportedFfo.perShare, "perShare", "reported", "÷")),
                1,
              ),
            ],
          },
        ]
      : []),
    ...(finite(results.reportedAffo.perShare)
      ? [
          {
            key: "reportedAffoPerShare",
            label: `AFFO per share as reported${results.reportedAffo.fiscalYear ? `, fiscal ${results.reportedAffo.fiscalYear}` : ""} (P/AFFO uses it)`,
            cells: [filingTextCell(company, results.reportedAffo.source, results.reportedAffo, "perShare", "The filing gives no AFFO per share.")],
          },
        ]
      : []),
    {
      key: "affoPerShare",
      label: "AFFO per share and unit, ours (approximate)",
      cells: [derivedCell(ps.affoDerived, "perShare", `FFO − straight-line rent − recurring capital expenditure${valuation.affo.recurringCapexBasis === "shareOfNoi" ? ` at ${percent(settings.recurringCapexShare, 0)} of NOI` : ""}, ÷ shares and units`, tape(term("AFFO", m(valuation.affo.affo), "millions", "derived"), term("Shares and units, millions", m(ps.sharesAndUnits), "shares", "derived", "÷")), undefined, valuation.affo.reason ?? undefined)],
    },

    { key: "section-nav", label: "Net asset value" },
    { key: "navPerShare", label: "NAV per share and unit", cells: [modelCell(ps.nav, "perShare", `In-place NOI at a ${percent(settings.capRate, 2)} cap rate, plus other assets, less what ranks ahead of the common. See the Net asset value tab.`, undefined, undefined, valuation.nav.reason ?? undefined)] },
    { key: "capRate", label: "Cap rate assumed, on in-place NOI", style: "ratio", cells: [{ value: settings.capRate, kind: "percent", decimals: 2, source: { kind: "input", basis: "Set on the Net asset value tab." } }] },
    { key: "impliedCapRate", label: "Cap rate the price implies, on in-place NOI", style: "ratio", cells: [modelCell(valuation.impliedCapRate, "percent", "(In-place NOI − G&A) ÷ what the price pays for the operating properties. See the Cap rate tab.", undefined, 2, "The price leaves nothing for the operating properties, or there is no price.")] },
    { key: "priceToNav", label: "Price ÷ NAV", style: "ratio", cells: [modelCell(own.priceToNav, "multiple", "Share price ÷ NAV per share and unit", undefined, 2, noPrice)] },

    { key: "section-multiples", label: "Price multiples" },
    { key: "priceToFfo", label: "P / FFO", cells: [meaningful(modelCell(own.priceToFfo, "multiple", `Share price ÷ ${ffoUsed}`, tape(term("Share price", price, "perShare", "market"), term(ffoTerm, ps.ffo, "perShare", ffoForm, "÷")), 1, noPrice), "priceToFfo")] },
    { key: "priceToAffo", label: "P / AFFO", cells: [meaningful(modelCell(own.priceToAffo, "multiple", "Share price ÷ AFFO per share and unit", tape(term("Share price", price, "perShare", "market"), term(ps.affoBasis === "reported" ? "AFFO per share, as reported" : "AFFO per share and unit, ours", ps.affo, "perShare", ps.affoBasis === "reported" ? "reported" : "derived", "÷")), 1, noPrice), "priceToAffo")] },
    { key: "evToEbitda", label: "EV / EBITDA", cells: [modelCell(own.evToEbitda, "multiple", "(Market value of shares and units + debt, preferred and other claims − cash) ÷ EBITDA for real estate", undefined, 1, noPrice)] },

    { key: "section-dividend", label: "Dividend" },
    { key: "dividendsPerShare", label: "Dividends per share", cells: [filedCell(company, sources.dividendsPerShare, "perShare", "No dividend per share is filed, and no dividends paid to derive one.")] },
    { key: "dividendYield", label: "Dividend yield, on dividends declared", style: "ratio", cells: [modelCell(own.dividendYield, "percent", "Dividends per share ÷ share price", tape(term("Dividends per share", ps.dividends, "perShare", "reported"), term("Share price", price, "perShare", "market", "÷")), 1, noPrice)] },
    { key: "payoutOfFfo", label: "Payout of FFO", style: "ratio", cells: [derivedCell(own.payoutRatio, "percent", `Dividends per share ÷ ${ffoUsed}`, tape(term("Dividends per share", ps.dividends, "perShare", "reported"), term(ffoTerm, ps.ffo, "perShare", ffoForm, "÷")))] },
    { key: "payoutOfAffo", label: "Payout of AFFO", style: "ratio", cells: [derivedCell(own.affoPayoutRatio, "percent", "Dividends per share ÷ AFFO per share and unit", tape(term("Dividends per share", ps.dividends, "perShare", "reported"), term(ps.affoBasis === "reported" ? "AFFO per share, as reported" : "AFFO per share and unit, ours", ps.affo, "perShare", ps.affoBasis === "reported" ? "reported" : "derived", "÷")))] },

    { key: "section-leverage", label: "Leverage" },
    { key: "netDebtToEbitda", label: "Net debt ÷ EBITDA", cells: [derivedCell(lev.netDebtToEbitda, "multiple", "(Debt − cash) ÷ EBITDA for real estate. See the Cap rate tab.", tape(term("Net debt", m(lev.netDebt), "millions", "derived"), term("EBITDA", m(lev.ebitda), "millions", "derived", "÷")), 1, "EBITDA is not positive or debt is not filed.")] },
    { key: "debtToGrossAssets", label: "Debt ÷ gross assets", cells: [derivedCell(lev.debtToGrossAssets, "percent", "Debt ÷ (total assets + accumulated depreciation)", tape(term("Debt", m(lev.debt), "millions", "reported"), term("Gross assets", m(lev.grossAssets), "millions", "derived", "÷")))] },
    ...(finite(figures.preferred) && figures.preferred > 0 ? [{ key: "preferred", label: "Preferred at liquidation value", cells: [filedCell(company, sources.preferred, "millions", "")] }] : []),
  ];
}

export const MEMO_COLUMNS: SheetColumn[] = [{ key: "value", label: "Figure" }];

/** A memo fact longer than this, or holding a sentence, is given in words beneath the table, not set in a figure column. */
const MEMO_FIGURE_LENGTH = 34;

/** A fact that is a figure: short, opening on a number or a sign, with no sentence in it. */
export const isMemoFigure = (fact: KindMemoFact): boolean => fact.value.length <= MEMO_FIGURE_LENGTH && /^[-−+($\d]/.test(fact.value) && !/[;.]\s/.test(fact.value);

/** P/FFO or P/AFFO in the memo: above 40x it reads "not meaningful", as on the other tabs, the figure kept in its source. */
function memoMultiple(fact: KindMemoFact, multiples: { priceToFfo: number | null; priceToAffo: number | null } | undefined): Pick<SheetCell, "value" | "display" | "source"> | null {
  const id = fact.label.startsWith("Price to FFO") ? "priceToFfo" : fact.label.startsWith("Price to AFFO") ? "priceToAffo" : null;
  const value = id && multiples ? multiples[id] : null;
  if (!id || !finite(value) || value <= MEANINGFUL_MULTIPLE) return null;
  const formula = fact.source && (fact.source.kind === "derived" || fact.source.kind === "model") ? fact.source.formula : `${fact.label}: share price ÷ the per-share figure`;
  return { value: null, display: "not meaningful", source: { kind: "derived", formula: `${formula}. ${fact.value} is above ${MEANINGFUL_MULTIPLE}x, so it is shown as not meaningful` } };
}

/** Where a memo fact opens: its own source, else a setting's tab, else the model's words. */
function memoSource(fact: KindMemoFact): FigureSource {
  if (fact.source) return fact.source;
  if (fact.group === "Assumptions") return { kind: "input", basis: `${fact.label}: a setting on the Net asset value tab.` };
  return { kind: "entry", note: `${fact.label}, as the model states it on the settings in use.` };
}

/** The memo facts that are figures, in their groups as the spec gives them, each opening its source. */
export function memoRows(facts: KindMemoFact[], multiples?: { priceToFfo: number | null; priceToAffo: number | null }): { group: string; rows: SheetRow[] }[] {
  const groups: { group: string; rows: SheetRow[] }[] = [];
  for (const fact of facts.filter(isMemoFigure)) {
    let entry = groups.find((group) => group.group === fact.group);
    if (!entry) {
      entry = { group: fact.group, rows: [] };
      groups.push(entry);
    }
    const cell: SheetCell = { value: null, kind: "number", display: fact.value, source: memoSource(fact), ...memoMultiple(fact, multiples) };
    entry.rows.push({ key: `${fact.group}-${fact.label}`, label: fact.label, cells: [cell] });
  }
  return groups;
}

/** A memo fact given in words: its key, group, label, wording and source. */
export type MemoWording = { key: string; group: string; label: string; value: string; source: FigureSource };

/** The memo facts that are sentences or words, in the order given: set left beneath the table, each opening its source. */
export function memoWords(facts: KindMemoFact[]): MemoWording[] {
  return facts.filter((fact) => !isMemoFigure(fact)).map((fact) => ({ key: `${fact.group}-${fact.label}`, group: fact.group, label: fact.label, value: fact.value, source: memoSource(fact) }));
}

/**
 * Filing notes that say the same thing of several lines (a debt ladder's year 1 to after five years, each "read from the
 * filings' own XBRL" in one sentence) said once, naming the lines: "Long-term debt falling due (year 1, …, after five
 * years), read from …". Notes are grouped by code and by everything from ", read from" on; the rest keep their place.
 */
export function mergeRepeatedNotes<Note extends { code: string; message: string }>(notes: Note[]): Note[] {
  const marker = ", read from ";
  const keyOf = (note: Note): string | null => {
    const at = note.message.indexOf(marker);
    return at > 0 ? `${note.code}|${note.message.slice(at)}` : null;
  };
  const groups = new Map<string, Note[]>();
  for (const note of notes) {
    const key = keyOf(note);
    if (key) groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  const out: Note[] = [];
  const done = new Set<string>();
  for (const note of notes) {
    const key = keyOf(note);
    const group = key ? groups.get(key)! : [note];
    if (group.length < 2) {
      out.push(note);
      continue;
    }
    if (done.has(key!)) continue;
    done.add(key!);
    const heads = group.map((entry) => entry.message.slice(0, entry.message.indexOf(marker)));
    let common = heads[0]!;
    for (const head of heads) while (!head.startsWith(common)) common = common.slice(0, -1);
    const cut = common.lastIndexOf(", ");
    if (cut <= 0) {
      out.push(...group);
      continue;
    }
    const stem = common.slice(0, cut);
    out.push({ ...note, message: `${stem} (${heads.map((head) => head.slice(cut + 2)).join(", ")})${note.message.slice(note.message.indexOf(marker))}` });
  }
  return out;
}
