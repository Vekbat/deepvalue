// =============================================================================
// THE PARTS LINES
// A sum-of-the-parts company's lines (data/sector/parts.ts) and its reported
// segments, read for every period the base statements show, through the same
// resolver. Each line lists its tags in priority order, its own filed tag
// (DeepValueSector_<line>, where a cited rule in sectorSupplements/parts.ts
// supplies it) first. Each segment's figures are filed by those rules under
// segment_<id>_<figure>; the segments listed are the company's layout there.
// Owned by the parts data builder.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import type { SectorBlockOf, SectorHeader, SectorLines, SectorStatement, SegmentLine } from "@/data/sector";
import { PARTS_LINES, type PartsLines } from "@/data/sector/parts";
import { sectorTag } from "../applySupplements";
import type { LineRule, StatementKind } from "../lineItems";
import { partsTextAt, statedWords, type PartsTextFigure } from "@/data/sector/text/partsText";
import { PARTS_SEGMENTS, SEGMENT_FIGURES, segmentLine, type PartsSegment } from "../sectorSupplements/parts";
import type { SectorContext, SectorLinesRead } from "./context";

type Unit = LineRule["unit"];

/** A rule whose first tag is the line's own, where a cited rule files its figure. */
function rule(statement: StatementKind, line: string, tags: string[], options: { unit?: Unit; additive?: boolean } = {}): LineRule {
  return {
    line,
    statement,
    unit: options.unit ?? "USD",
    additive: options.additive ?? statement !== "balance",
    candidates: [{ tag: sectorTag(line) }, ...tags.map((tag) => ({ tag }))],
  };
}

/** Pre-tax income, as the base income statement reads it: what every segment note here reconciles its total to. */
const PRETAX = [
  "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
  "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
];

export const PARTS_RULES: LineRule[] = [
  rule("income", "netIncomeToCommon", ["NetIncomeLossAvailableToCommonStockholdersBasic", "NetIncomeLoss"]),
  // Per share, added up over a period like an amount (the year is the sum of its quarters' dividends).
  rule("income", "dividendsDeclaredPerShare", ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], { unit: "USD/shares", additive: true }),
  // Read only through cited rules: each filer splits its own figures from its funds' and insurer's in its own way.
  rule("balance", "accruedPerformanceFees", []),
  rule("balance", "balanceSheetInvestments", []),
  // The bridge's first lines (KKR): the investments with the consolidated funds', and the funds' own.
  rule("balance", "investmentsConsolidated", []),
  rule("balance", "investmentsOfConsolidatedFunds", []),
  rule("balance", "listedHoldings", ["EquitySecuritiesFvNi"]),
  rule("balance", "listedHoldingsCost", ["EquitySecuritiesFvNiCost"]),
  rule("balance", "insuranceFloat", []),
  rule("balance", "sharesOutstanding", ["CommonStockSharesOutstanding"], { unit: "shares" }),
  rule("income", "segmentEarningsTotal", []),
  rule("income", "reconciledTo", PRETAX),
  rule("balance", "corporateDebt", []),
  rule("balance", "corporateCash", []),
  rule("balance", "preferredStock", ["PreferredStockValue"]),
  // Only a cited rule fills it: a manager's minority interests are its funds' investors, whom its segment measures leave out.
  rule("balance", "noncontrollingInterests", []),
  rule("balance", "exchangeableUnits", [], { unit: "shares" }),
  rule("balance", "ownedInsurerBook", []),
  rule("balance", "cashAndTreasuries", []),
  rule("balance", "insuranceOtherInvestments", []),
  rule("balance", "convertiblePreferredShares", [], { unit: "shares" }),
  rule("balance", "ownedInsurerPreferred", []),
  rule("income", "realizedPerformanceFees", []),
  rule("balance", "listedGainDeferredTax", []),
  // Stated only in words (parts-text.json): the three years' average, at the year-end it ends.
  rule("balance", "underwritingEarnings", []),
  // Never read: derived from the deferred tax and the listed holdings' gain at the same date.
  rule("balance", "listedGainTaxRate", [], { unit: "pure" }),
  // A mandatory convertible's shares outstanding and its maximum conversion rate, where the filer tags those and not the shares it converts into (Ares).
  rule("balance", "_convertiblePreferredOutstanding", [], { unit: "shares" }),
  rule("balance", "_convertiblePreferredRate", [], { unit: "pure" }),
  // Berkshire's two share classes, for its count in Class B equivalents.
  rule("balance", "_classAShares", [], { unit: "shares" }),
  rule("balance", "_classBShares", [], { unit: "shares" }),
];

/** The rules for one company's segments: each figure its layout reads, under its own filed tag. */
export function segmentRules(segments: PartsSegment[]): LineRule[] {
  return segments.flatMap((segment) =>
    SEGMENT_FIGURES.filter((figure) => segment[figure]).map((figure) => rule(figure === "debt" ? "balance" : "income", segmentLine(segment.id, figure), [])),
  );
}

/** Class A shares convert into 1,500 Class B shares each. */
const CLASS_B_PER_A = 1500;

/** One period's segments, in the layout's order, each with the figures its layout reads. Pure. */
export function segmentsOf(segments: PartsSegment[], lines: SectorLinesRead): SegmentLine[] {
  const get = (line: string): SourcedValue | null => lines[line] ?? null;
  return segments.map((segment) => {
    const out: SegmentLine = {
      id: segment.id,
      name: segment.name,
      measure: segment.measure,
      role: segment.role,
      revenue: get(segmentLine(segment.id, "revenue")),
      earnings: get(segmentLine(segment.id, "earnings")),
    };
    if (segment.interestExpense) out.interestExpense = get(segmentLine(segment.id, "interestExpense"));
    if (segment.depreciation) out.depreciation = get(segmentLine(segment.id, "depreciation"));
    if (segment.debt) out.debt = get(segmentLine(segment.id, "debt"));
    return out;
  });
}

/** One period's parts lines from the tags read: each line as read, else derived with its formula. Pure. */
export function partsLines(lines: SectorLinesRead, context: Pick<SectorContext, "derived">): SectorLines<PartsLines> {
  const get = (line: string): SourcedValue | null => lines[line] ?? null;
  const out = Object.fromEntries(PARTS_LINES.map((line) => [line, get(line)])) as SectorLines<PartsLines>;

  // Shares in Class B equivalents, where the filer tags its count by class (Berkshire): the price quoted is the B share's.
  const classA = get("_classAShares");
  const classB = get("_classBShares");
  if (classA && classB) {
    out.sharesOutstanding = context.derived(
      classA.value * CLASS_B_PER_A + classB.value,
      `Class A shares × ${CLASS_B_PER_A} + Class B shares (CommonStockSharesOutstanding by class): the count in Class B equivalents`,
    );
  }
  // The deferred tax filed on the investments' unrealized appreciation, as a rate on the listed equities' gain at the same
  // date (Berkshire): the tax a sale would bring due as the balance sheet already provides for it.
  const deferredTax = get("listedGainDeferredTax");
  const market = get("listedHoldings");
  const cost = get("listedHoldingsCost");
  if (!out.listedGainTaxRate && deferredTax && market && cost && market.value > cost.value) {
    const m = (x: number) => `${Math.round(x / 1e6).toLocaleString("en-US")}m`;
    out.listedGainTaxRate = context.derived(
      deferredTax.value / (market.value - cost.value),
      `Deferred tax liability on investments, including unrealized appreciation ${m(deferredTax.value)} ÷ the listed equities' gain over cost (${m(market.value)} − ${m(cost.value)})`,
    );
  }
  // A mandatory convertible's common shares, where the filer tags its shares and its conversion rates (Ares): at the
  // maximum rate, the most it can convert into (the rate falls as the share price rises; the filing states no single count).
  const convertible = get("_convertiblePreferredOutstanding");
  const rate = get("_convertiblePreferredRate");
  if (!out.convertiblePreferredShares && convertible && rate) {
    out.convertiblePreferredShares = context.derived(
      convertible.value * rate.value,
      `Mandatory convertible preferred shares outstanding ${convertible.value.toLocaleString("en-US")} × the maximum conversion rate ${rate.value} (PreferredStockConvertibleConversionRatio, srt:MaximumMember): the most common shares they convert into`,
    );
  }
  return out;
}

const sumOf = (entries: PartsTextFigure[]): number => entries.reduce((sum, entry) => sum + entry.value!, 0);
const filingsOf = (entries: PartsTextFigure[]): string => [...new Set(entries.map((entry) => entry.accession))].join(", ");

/** Lines a filing may state in words only, taken as stated at the date stated (data/sector/text/parts-text.json). */
const STATED_LINES = ["convertiblePreferredShares", "insuranceFloat"];

/** Lines a filing states only in pieces (by series, by business line), added up at the date stated. */
const SUMMED_STATED_LINES = ["ownedInsurerPreferred"];

/** A piece's id in words: "creditAndLiquidStrategies" → "Credit and Liquid Strategies", "seriesA" → "Series A". */
const pieceWords = (id: string): string => id.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).replace(/ And /g, " and ");

/** Companies whose own investments hold their accrued carried interest, which the filings state apart only in text. */
const PARTS_CARRY_IN_INVESTMENTS = new Set(["KKR"]);

/**
 * Lines a filing states only in its text (data/sector/text/parts-text.json), worked into a period's lines at the
 * date the text states them. KKR's carried interest: its 10-K and 10-Qs state the gross accrued carried interest by
 * business line (the MD&A fund tables) and the amounts payable to the carry pool (a liability), not the net, and the
 * carry sits in its own investments as an equity-method investment. So the net accrued carried interest is the gross
 * less the carry pool, and the investments are the tagged figure less the gross; at a date the text does not state the
 * gross, the investments still hold the carry and cannot be split, so they are left empty (with a warning). Pure.
 */
export function withStatedLines(
  ticker: string,
  date: string,
  lines: SectorLinesRead,
  context: Pick<SectorContext, "derived"> & Partial<Pick<SectorContext, "base">>,
): { lines: SectorLinesRead; unsplit: string[] } {
  const out: SectorLinesRead = { ...lines };
  const unsplit: string[] = [];
  const gross = partsTextAt(ticker, "grossAccruedCarriedInterest", date);
  const pool = partsTextAt(ticker, "carryPoolPayable", date);
  for (const entry of STATED_LINES.flatMap((line) => partsTextAt(ticker, line, date).filter((e) => e.figure === line))) {
    const read = lines[entry.figure];
    const m = (x: number) => `${Math.round(x / 1e6).toLocaleString("en-US")}m`;
    const tagged = read ? `; the lines tagged give ${m(read.value)}` : "";
    // Read from the filing's own words, so styled as read from the filing (the insurer kind's stated combined ratio is
    // the precedent): the filing it is in, the date, and the passage as the tag; derived only where the filing is not
    // among the company's own.
    const filing = context.base?.filings.findIndex((f) => f.accession === entry.accession) ?? -1;
    out[entry.figure] =
      filing >= 0
        ? {
            value: entry.value!,
            source: { kind: "reported", taxonomy: "filing", tag: `text: "${entry.quote}"`, filing, end: date, note: `is the filing's text, as it states the figure at ${date}${tagged}` },
          }
        : context.derived(entry.value!, `As the filing states it at ${date}: "${entry.quote}" (${entry.accession})${tagged}`);
  }
  // Net underwriting earnings, averaged over the three years to a year-end where each is stated.
  const year = Number(date.slice(0, 4));
  const underwriting = [0, 1, 2].map((back) => partsTextAt(ticker, "netUnderwritingEarnings", `${year - back}${date.slice(4)}`)[0] ?? null);
  if (underwriting.every((entry) => entry !== null)) {
    const years = underwriting as PartsTextFigure[];
    out.underwritingEarnings = context.derived(
      sumOf(years) / years.length,
      `Average of net underwriting earnings ${years.map((e) => `${e.period.slice(0, 4)} ${statedWords(e)}`).join(", ")} (the MD&A's underwriting table, ${filingsOf(years)})`,
    );
  }
  for (const line of SUMMED_STATED_LINES) {
    const pieces = partsTextAt(ticker, line, date).filter((e) => e.figure.startsWith(`${line}.`));
    if (!pieces.length) continue;
    out[line] = context.derived(
      sumOf(pieces),
      `${pieces.map((e) => `${pieceWords(e.figure.split(".")[1]!)} ${statedWords(e)}`).join(" + ")}, as stated at ${date} (${filingsOf(pieces)})`,
    );
  }
  if (!PARTS_CARRY_IN_INVESTMENTS.has(ticker.toUpperCase())) return { lines: out, unsplit };
  if (gross.length && pool.length) {
    const g = sumOf(gross);
    const pieces = gross.map((entry) => `${pieceWords(entry.figure.split(".")[1] ?? entry.figure)} ${statedWords(entry)}`).join(" + ");
    out.accruedPerformanceFees = context.derived(
      g - sumOf(pool),
      `Gross accrued carried interest ${(g / 1e6).toLocaleString("en-US")}m (${pieces}, the MD&A fund tables) − amounts payable to the carry pool ${pool.map(statedWords).join(" + ")} (accrued expenses and other liabilities), as stated at ${date} (${filingsOf([...gross, ...pool])})`,
    );
    const investments = lines.balanceSheetInvestments;
    if (investments) {
      out.balanceSheetInvestments = context.derived(
        investments.value - g,
        `Own investments ${(investments.value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m (asset management and strategic holdings less the consolidated VIEs') − gross accrued carried interest ${(g / 1e6).toLocaleString("en-US")}m, a part of its own, as stated at ${date} (${filingsOf(gross)})`,
      );
    }
  } else if (lines.balanceSheetInvestments) {
    out.balanceSheetInvestments = null;
    unsplit.push(date);
  }
  return { lines: out, unsplit };
}

/** Balance lines a quarterly filing may leave out: the twelve months take the latest annual figure, marked so. */
const CARRIED = [
  "accruedPerformanceFees",
  "balanceSheetInvestments",
  "listedHoldingsCost",
  "insuranceFloat",
  "corporateDebt",
  "corporateCash",
  "preferredStock",
  "noncontrollingInterests",
  "exchangeableUnits",
  "ownedInsurerBook",
  "cashAndTreasuries",
  "insuranceOtherInvestments",
  "convertiblePreferredShares",
  "ownedInsurerPreferred",
  "listedGainDeferredTax",
  "listedGainTaxRate",
  "underwritingEarnings",
] as const;

export function partsSector(context: SectorContext): SectorBlockOf<"parts"> | undefined {
  const segments = PARTS_SEGMENTS[context.ticker] ?? [];
  const read = context.read([...PARTS_RULES, ...segmentRules(segments)]);
  const statement = (header: SectorHeader, lines: SectorLinesRead): SectorStatement<"parts"> => ({
    ...header,
    ...partsLines(lines, context),
    segments: segmentsOf(segments, lines),
  });

  const unsplit: string[] = [];
  const stated = (header: SectorHeader, lines: SectorLinesRead): SectorLinesRead => {
    const out = withStatedLines(context.ticker, header.date, lines, context);
    unsplit.push(...out.unsplit);
    return out.lines;
  };
  const annual = read.annual.map(({ header, lines }) => statement(header, stated(header, lines)));
  const quarterly = read.quarterly.map(({ header, lines }) => statement(header, stated(header, lines)));

  let ltm: SectorStatement<"parts"> | null = null;
  if (read.ltm) {
    const { header } = read.ltm;
    const lastYear = annual.filter((year) => year.date <= header.date).at(-1) ?? null;
    const lines: SectorLinesRead = stated(header, read.ltm.lines);
    const carried: string[] = [];
    const carry = (line: string, value: SourcedValue | null | undefined): void => {
      if (lines[line] || !value || !lastYear || lastYear.date === header.date) return;
      lines[line] = context.derived(value.value, `As at ${lastYear.date}, from the annual report; the latest quarterly filing does not state it`);
      carried.push(line);
    };
    for (const line of CARRIED) carry(line, lastYear?.[line]);
    for (const segment of segments) if (segment.debt) carry(segmentLine(segment.id, "debt"), lastYear?.segments.find((s) => s.id === segment.id)?.debt);
    ltm = statement(header, lines);
    if (carried.length) {
      context.warn({
        code: "parts-lines-carried-forward",
        severity: "info",
        period: "LTM",
        message: `The latest quarterly filing does not state ${carried.join(", ")}: the last twelve months carry the figures of the annual report to ${lastYear!.date}.`,
      });
    }
  }

  if (unsplit.length) {
    context.warn({
      code: "parts-carry-in-investments",
      severity: "info",
      line: "balanceSheetInvestments",
      message: `The company's own investments hold its accrued carried interest, which its filings state apart only in text; at ${[...new Set(unsplit)].sort().join(", ")} no stated figure was read, so the investments are left empty there.`,
    });
  }

  const latest = ltm ?? annual.at(-1);
  if (latest && segments.some((segment) => segment.role === "ownedInsurer") && !latest.ownedInsurerBook) {
    context.warn({
      code: "parts-owned-insurer-book-missing",
      severity: "info",
      line: "ownedInsurerBook",
      message: "The owned insurer's book value excluding AOCI is not tagged in the company's filings, so that part has no book to be valued on.",
    });
  }
  return { kind: "parts", annual, quarterly, ltm };
}
