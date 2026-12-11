// =============================================================================
// APPLYING THE FILING SUPPLEMENTS
// Pure: takes a company's facts (the SEC's company facts), the registry's rules
// for it (supplements.ts) and the facts read from its filings' own XBRL
// instances, and returns the company facts with the rules' figures added, so
// the mapping, derivations and checks in build.ts run on the result.
//
// A rule's figure is filed under the us-gaap tag its statement line reads first
// (TARGETS below), carrying the concept(s) it came from and a note, so its
// source names the filing, the concept and the dimension.
// =============================================================================

import type { InstanceFact } from "../providers/edgar/instance";
import { precisionOf, sameFigure, type StatedFigure } from "../providers/edgar/precision";
import type { CompanyFactsJson, RawFact } from "./build";
import type { ConceptRead, SupplementLine, SupplementRule } from "./supplements";

/** A filing whose instance was read: the facts the rules may use, and the filing they came from. */
export interface SupplementFiling {
  /** The registrant; omitted for the company's own filings. */
  cik?: string;
  /**
   * Where the filing sits on EDGAR when it is the company's own history but another registrant filed it (an accounting
   * acquirer's before a reverse acquisition): its figures link there, and the company's own rules read it.
   */
  folderCik?: string;
  accession: string;
  form: string;
  filed: string;
  facts: InstanceFact[];
}

interface Target {
  /** The us-gaap tag the figure is filed under: the first tag its line reads. */
  tag: string;
  unit: "USD" | "shares" | "USD/shares" | "pure";
  /**
   * The tags the line reads, in order. A "fill" rule adds nothing for a period where any has a value; a "replace"
   * rule removes them for the periods it supplies, so the line reads only the rule's figure.
   */
  tags: string[];
  /** How the line chooses among its tags: the first with a value, or the largest (D&A). */
  pick: "first" | "largest";
}

const SHORT_TERM_DEBT_TAGS = [
  "DebtCurrent",
  "ShortTermBorrowings",
  "CommercialPaper",
  "NotesPayableCurrent",
  "NotesAndLoansPayableCurrent",
  "ShortTermBankLoansAndNotesPayable",
  "LoansPayableToBankCurrent",
  "LinesOfCreditCurrent",
  "LongTermDebtCurrent",
  "LongTermDebtAndCapitalLeaseObligationsCurrent",
  "ConvertibleNotesPayableCurrent",
  "ConvertibleDebtCurrent",
];
const LONG_TERM_DEBT_TAGS = [
  "LongTermDebtNoncurrent",
  "LongTermDebtAndCapitalLeaseObligations",
  "ConvertibleDebtNoncurrent",
  "ConvertibleLongTermNotesPayable",
  "ConvertibleNotesPayable",
  "SeniorLongTermNotes",
  "LongTermNotesPayable",
  // Totals including the current portion, from which the non-current part would otherwise be derived.
  "LongTermDebt",
  "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
  "NotesPayable",
  "DebtLongtermAndShorttermCombinedAmount",
  "DebtAndCapitalLeaseObligations",
];

/** The tag a sector line's figure is filed under; the kind's mapping (mapping/sector) lists it first among the line's tags. */
export const sectorTag = (line: string): string => `DeepValueSector_${line}`;

/** Where a rule's figure is filed: a statement line's target, or a sector line's own tag. */
export function targetFor(rule: Pick<SupplementRule, "line" | "unit">): Target {
  if (rule.line.startsWith("sector:")) {
    const tag = sectorTag(rule.line.slice("sector:".length));
    return { tag, unit: rule.unit ?? "USD", tags: [tag], pick: "first" };
  }
  return TARGETS[rule.line as BaseSupplementLine];
}

type BaseSupplementLine = Exclude<SupplementLine, `sector:${string}`>;

/** Where each line's figure is filed, as lineItems.ts reads it. */
export const TARGETS: Record<BaseSupplementLine, Target> = {
  revenue: {
    tag: "Revenues",
    unit: "USD",
    tags: ["Revenues", "RegulatedAndUnregulatedOperatingRevenue", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"],
    pick: "first",
  },
  operatingIncome: { tag: "OperatingIncomeLoss", unit: "USD", tags: ["OperatingIncomeLoss"], pick: "first" },
  acquiredResearchAndDevelopment: {
    tag: "ResearchAndDevelopmentAssetAcquiredOtherThanThroughBusinessCombinationWrittenOff",
    unit: "USD",
    tags: ["ResearchAndDevelopmentAssetAcquiredOtherThanThroughBusinessCombinationWrittenOff"],
    pick: "first",
  },
  restructuringWriteDowns: { tag: "DeepValueRestructuringWriteDowns", unit: "USD", tags: ["DeepValueRestructuringWriteDowns"], pick: "first" },
  restructuringWriteDownsInImpairment: {
    tag: "DeepValueRestructuringWriteDownsInImpairment",
    unit: "USD",
    tags: ["DeepValueRestructuringWriteDownsInImpairment"],
    pick: "first",
  },
  netIncome: { tag: "NetIncomeLoss", unit: "USD", tags: ["NetIncomeLoss"], pick: "first" },
  totalAssets: { tag: "Assets", unit: "USD", tags: ["Assets"], pick: "first" },
  eps: { tag: "EarningsPerShareBasic", unit: "USD/shares", tags: ["EarningsPerShareBasic"], pick: "first" },
  epsDiluted: { tag: "EarningsPerShareDiluted", unit: "USD/shares", tags: ["EarningsPerShareDiluted"], pick: "first" },
  weightedAverageSharesOut: {
    tag: "WeightedAverageNumberOfSharesOutstandingBasic",
    unit: "shares",
    tags: ["WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"],
    pick: "first",
  },
  weightedAverageSharesOutDiluted: {
    tag: "WeightedAverageNumberOfDilutedSharesOutstanding",
    unit: "shares",
    tags: ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"],
    pick: "first",
  },
  depreciationAndAmortization: {
    tag: "DepreciationDepletionAndAmortization",
    unit: "USD",
    tags: ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAmortizationAndOther", "OtherDepreciationAndAmortization"],
    pick: "largest",
  },
  capitalExpenditure: {
    tag: "PaymentsToAcquirePropertyPlantAndEquipment",
    unit: "USD",
    tags: [
      "PaymentsToAcquirePropertyPlantAndEquipment",
      "PaymentsToAcquireProductiveAssets",
      "PaymentsToAcquireOtherPropertyPlantAndEquipment",
      "PaymentsForCapitalImprovements",
      "PaymentsForConstructionInProcess",
      "PaymentsToAcquireOtherProductiveAssets",
      "PaymentsToExploreAndDevelopOilAndGasProperties",
      "PaymentsToAcquireOilAndGasPropertyAndEquipment",
      "PaymentsToAcquireMachineryAndEquipment",
      "PaymentsForProceedsFromProductiveAssets",
    ],
    pick: "first",
  },
  cashAndCashEquivalents: {
    tag: "CashAndCashEquivalentsAtCarryingValue",
    unit: "USD",
    tags: ["CashAndCashEquivalentsAtCarryingValue", "CashAndCashEquivalentsAtCarryingValueIncludingDiscontinuedOperations", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash"],
    pick: "first",
  },
  shortTermInvestments: {
    tag: "ShortTermInvestments",
    unit: "USD",
    tags: ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "OtherShortTermInvestments"],
    pick: "first",
  },
  operatingCashFlow: {
    tag: "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    unit: "USD",
    tags: ["NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "NetCashProvidedByUsedInOperatingActivities"],
    pick: "first",
  },
  shortTermDebt: { tag: "DebtCurrent", unit: "USD", tags: SHORT_TERM_DEBT_TAGS, pick: "first" },
  longTermDebt: { tag: "LongTermDebtNoncurrent", unit: "USD", tags: LONG_TERM_DEBT_TAGS, pick: "first" },
  netChangeInCash: {
    tag: "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect",
    unit: "USD",
    tags: [
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect",
      "CashAndCashEquivalentsPeriodIncreaseDecrease",
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect",
    ],
    pick: "first",
  },
  // Payments are filed positive, as in the filings; the mapping reads these tags as outflows.
  debtIssued: { tag: "ProceedsFromIssuanceOfLongTermDebt", unit: "USD", tags: ["ProceedsFromIssuanceOfLongTermDebt", "ProceedsFromIssuanceOfDebt", "ProceedsFromIssuanceOfSeniorLongTermDebt", "ProceedsFromDebtNetOfIssuanceCosts"], pick: "first" },
  debtRepayment: { tag: "RepaymentsOfLongTermDebt", unit: "USD", tags: ["RepaymentsOfLongTermDebt", "RepaymentsOfDebt", "RepaymentsOfSeniorDebt"], pick: "first" },
  commonStockRepurchased: { tag: "PaymentsForRepurchaseOfCommonStock", unit: "USD", tags: ["PaymentsForRepurchaseOfCommonStock"], pick: "first" },
  dividendsPaid: { tag: "PaymentsOfDividends", unit: "USD", tags: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock", "PaymentsOfOrdinaryDividends"], pick: "first" },
  sharesOutstanding: { tag: "CommonStockSharesOutstanding", unit: "shares", tags: ["CommonStockSharesOutstanding"], pick: "first" },
  fxEffectOnCash: {
    tag: "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    unit: "USD",
    tags: [
      "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations",
      "EffectOfExchangeRateOnCashAndCashEquivalents",
    ],
    pick: "first",
  },
};

/**
 * Figures this close are the same figure: within 0.05%, or within rounding to the million (a filing that states it
 * to the thousand and another to the million); a cent for earnings per share. Closer than the accuracy checks
 * (0.5%), as a replace rule exists because a figure a little off is wrong (net income including a 7m minority share).
 */
const SAME = 0.0005;
const ROUNDING = 500_000;
const START_SLACK_DAYS = 10;
const DAY_MS = 86_400_000;
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(b) - Date.parse(a)) / DAY_MS;

const samePeriod = (row: { start?: string; end: string }, start: string | undefined, end: string): boolean =>
  row.end === end && (start ? !!row.start && daysApart(row.start, start) <= START_SLACK_DAYS : !row.start);

/** The fact carries exactly the dimensions asked for, plus, at most, those a filing may add without changing what is measured. */
const sameDimensions = (fact: InstanceFact, read: ConceptRead): boolean => {
  const want = read.dimensions ?? {};
  const extra = read.mayAlsoCarry ?? {};
  const have = Object.keys(fact.dimensions);
  return (
    Object.keys(want).every((axis) => fact.dimensions[axis] === want[axis]) &&
    have.every((axis) => want[axis] === fact.dimensions[axis] || extra[axis] === fact.dimensions[axis])
  );
};

const local = (qname: string): string => qname.slice(qname.indexOf(":") + 1);

/** The concept names a read accepts, in order. */
export const conceptsOf = (read: ConceptRead): string[] => (typeof read.concept === "string" ? [read.concept] : read.concept);

/** The concept and its dimensions, as a source shows them: "us-gaap:EarningsPerShareDiluted [StatementClassOfStockAxis = CommonClassAMember]". */
export function describeRead(read: ConceptRead): string {
  const dims = Object.entries(read.dimensions ?? {}).map(([axis, member]) => `${local(axis)} = ${local(member)}`);
  return `${read.sign === -1 ? "− " : ""}${conceptsOf(read).join(" or ")}${dims.length ? ` [${dims.join(", ")}]` : ""}`;
}

/** A ratio filed in a custom "Rate" or "Percent" unit (Truist) is read as a pure ratio; every other unit must match. */
const sameUnit = (filed: string | null, wanted: string): boolean => filed === wanted || (wanted === "pure" && filed !== null && /^(rate|percent)$/i.test(filed));

/** One rule's figure for each period one filing reports, keyed "start|end". */
export function ruleValues(rule: SupplementRule, filing: SupplementFiling): Map<string, { start?: string; end: string; value: number }> {
  const unit = targetFor(rule).unit;
  const byPart = rule.read.map((read) => {
    const out = new Map<string, InstanceFact>();
    // Alternative names (a renamed tag, a company prefix that changed) in order: the first a period has wins.
    for (const concept of conceptsOf(read)) {
      // A period the filing states twice keeps the precise statement where the other is it rounded; two that
      // conflict give the period nothing (null) from this concept.
      const found = new Map<string, { fact: InstanceFact; figure: StatedFigure } | null>();
      for (const fact of filing.facts) {
        if (fact.concept !== concept || fact.value === null || !sameUnit(fact.unit, unit) || !sameDimensions(fact, read)) continue;
        const key = `${fact.start ?? ""}|${fact.end}`;
        const figure = { value: fact.value, decimals: precisionOf(fact.decimals) };
        const earlier = found.get(key);
        if (earlier === undefined) found.set(key, { fact, figure });
        else if (earlier !== null) {
          const kept = sameFigure(earlier.figure, figure);
          found.set(key, kept === null ? null : kept === earlier.figure ? earlier : { fact, figure });
        }
      }
      for (const [key, entry] of found) if (entry && !out.has(key)) out.set(key, entry.fact);
    }
    return out;
  });
  const periods = new Set(byPart.flatMap((part) => [...part.keys()]));
  const result = new Map<string, { start?: string; end: string; value: number }>();
  for (const key of periods) {
    const [start, end] = key.split("|") as [string, string];
    let value: number | null = null;
    if (rule.combine === "none") {
      // The first part is a total (a segment's liabilities); the rest are every line it is made of, none of them
      // the line the rule supplies. When they add up to the total, the line is not there: it is 0.
      const total = byPart[0]!.get(key)?.value;
      const parts = byPart.slice(1).map((part, i) => part.get(key)?.value ?? (rule.read[i + 1]!.optional ? 0 : null));
      if (total !== undefined && total !== null && parts.every((part) => part !== null)) {
        const sum = parts.reduce<number>((a, b) => a + b!, 0);
        if (Math.abs(sum - total) <= Math.max(Math.abs(total) * SAME, ROUNDING)) value = 0;
      }
    } else if (rule.combine === "first") {
      const index = byPart.findIndex((part) => part.has(key));
      value = index < 0 ? null : byPart[index]!.get(key)!.value! * (rule.read[index]!.sign ?? 1);
    } else {
      // "one" has a single part; "sum" needs every part that is not optional.
      let total = 0;
      let complete = true;
      rule.read.forEach((read, i) => {
        const fact = byPart[i]!.get(key);
        if (fact) total += fact.value! * (read.sign ?? 1);
        else if (!read.optional) complete = false;
      });
      value = complete ? total : null;
    }
    if (value !== null) result.set(key, { ...(start ? { start } : {}), end, value });
  }
  return result;
}

/** What a rule's figure is, shown with its source: the company's own filing's, a subsidiary's, or a spun-off business's before the spin. */
function sourceNote(rule: SupplementRule): string {
  if (!rule.from) return `is read from the filing's own XBRL instance, which the SEC's company facts leave out: ${rule.label}`;
  const { name, relation } = rule.from;
  return relation === "subsidiary"
    ? `is the figure of ${name}, a subsidiary that files its own reports, from ${name}'s own XBRL: ${rule.label}`
    : `is ${name}'s figure for the business before it was spun off, from ${name}'s own XBRL: ${rule.label}`;
}

export interface AppliedSupplement {
  rule: SupplementRule;
  /** Periods the rule's figure now supplies, "start..end" or the date. */
  periods: string[];
  /** Periods left as they were because the company facts already state the same figure. */
  alreadyRight: string[];
}

/**
 * Adds the rules' figures to a company's facts. Per period:
 *   - fill: only where the line has no figure at all in the company facts;
 *   - replace: the line's tags are removed for the period and the rule's figure put in their place, unless
 *     the figure the line would read already matches the rule's (within 0.5%), which is then left alone.
 * Every filing that reports the period contributes its figure, so the latest filing wins as elsewhere.
 */
export function applySupplements(
  facts: CompanyFactsJson,
  rules: SupplementRule[],
  filings: SupplementFiling[],
): { facts: CompanyFactsJson; applied: AppliedSupplement[] } {
  const gaap: CompanyFactsJson["facts"][string] = {};
  // A copy deep enough that removing and adding rows leaves the input as it was.
  for (const [tag, entry] of Object.entries(facts.facts["us-gaap"] ?? {})) {
    gaap[tag] = { ...entry, units: Object.fromEntries(Object.entries(entry.units ?? {}).map(([unit, rows]) => [unit, [...rows]])) };
  }
  const out: CompanyFactsJson = { ...facts, facts: { ...facts.facts, "us-gaap": gaap } };
  const applied: AppliedSupplement[] = [];

  for (const rule of rules) {
    const target = targetFor(rule);
    const rowsOf = (tag: string): RawFact[] => gaap[tag]?.units?.[target.unit] ?? [];
    const newest = (rows: RawFact[]): RawFact | null => rows.reduce<RawFact | null>((best, row) => (!best || row.filed > best.filed ? row : best), null);

    // The rule's figure for each period, from every filing that reports it.
    const periods = new Map<string, { start?: string; end: string; rows: RawFact[] }>();
    for (const filing of filings) {
      // A rule reads its own registrant's filings: the company's, or the parent's it names.
      if ((filing.cik ?? null) !== (rule.from?.cik ?? null)) continue;
      if (rule.annualOnly && !filing.form.startsWith("10-K")) continue;
      for (const [key, { start, end, value }] of ruleValues(rule, filing)) {
        if (rule.through && end > rule.through) continue;
        const period = periods.get(key) ?? { ...(start ? { start } : {}), end, rows: [] };
        period.rows.push({
          ...(start ? { start } : {}),
          end,
          val: value,
          accn: filing.accession,
          ...(filing.cik || filing.folderCik ? { cik: filing.cik ?? filing.folderCik } : {}),
          fy: null,
          fp: null,
          form: filing.form,
          filed: filing.filed,
          note: sourceNote(rule),
          concept: { taxonomy: "filing", tag: rule.read.map(describeRead).join(" + ").replace("+ −", "−") },
        });
        periods.set(key, period);
      }
    }

    // A filled figure goes under the line's tag the company's own filings use, so a quarter or twelve months worked
    // out from it and the company's own figures (the year less nine months) subtracts like from like.
    const fillTag = rule.mode === "fill" ? (target.tags.find((tag) => rowsOf(tag).length > 0) ?? target.tag) : target.tag;
    const record: AppliedSupplement = { rule, periods: [], alreadyRight: [] };
    for (const { start, end, rows } of periods.values()) {
      const label = start ? `${start}..${end}` : end;
      const existing = target.tags.map((tag) => ({ tag, row: newest(rowsOf(tag).filter((row) => samePeriod(row, start, end))) }));
      const present = existing.filter((entry) => entry.row !== null);
      if (rule.mode === "fill") {
        if (present.length > 0) continue;
      } else {
        const ours = newest(rows)!.val;
        const current =
          target.pick === "largest"
            ? present.reduce<(typeof present)[number] | null>((max, entry) => (!max || Math.abs(entry.row!.val) > Math.abs(max.row!.val) ? entry : max), null)
            : (present[0] ?? null);
        const tolerance = target.unit === "USD/shares" ? 0.005 : Math.max(Math.abs(ours) * SAME, target.unit === "USD" ? ROUNDING : 0);
        if (current && Math.abs(current.row!.val - ours) <= tolerance) {
          record.alreadyRight.push(label);
          // The company facts' figure stays, with its own tag as its source. It is also filed under the line's
          // first tag, so a quarter or twelve months worked out from this period and the rule's others (a fourth
          // quarter is the year less nine months) subtract like from like.
          if (current.tag !== target.tag) {
            const entry = (gaap[target.tag] ??= { units: {} });
            entry.units ??= {};
            const copies = rowsOf(current.tag)
              .filter((row) => samePeriod(row, start, end))
              .map((row): RawFact => ({ ...row, concept: row.concept ?? { taxonomy: "us-gaap", tag: current.tag } }));
            entry.units[target.unit] = [...(entry.units[target.unit] ?? []).filter((row) => !samePeriod(row, start, end)), ...copies];
          }
          continue;
        }
        for (const tag of target.tags) {
          const units = gaap[tag]?.units;
          if (units?.[target.unit]) units[target.unit] = units[target.unit]!.filter((row) => !samePeriod(row, start, end));
        }
      }
      const entry = (gaap[fillTag] ??= { units: {} });
      entry.units ??= {};
      entry.units[target.unit] = [...(entry.units[target.unit] ?? []), ...rows];
      record.periods.push(label);
    }
    if (record.periods.length || record.alreadyRight.length) applied.push(record);
  }
  return { facts: out, applied };
}
