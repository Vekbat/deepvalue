// =============================================================================
// CAPITAL EXPENDITURE AND D&A FROM A FILING'S OWN CASH FLOW STATEMENT
// The SEC's company facts carry only standard tags without dimensions. A
// company that prints its capital expenditure or its depreciation add-back
// under its own (extension) tag, or tags it in the quarterly reports
// differently from the annual one, comes back with the line missing, or with
// a note's rounded figures standing in for it (Microsoft's depreciation of
// 34,300m and amortization of 4,700m against the 22,287m-type add-back it
// prints). This reads the lines from the cash flow statement itself, as a
// general rule rather than a list of companies:
//
//   1. The statement's structure comes from the filing's MetaLinks.json (the
//      SEC renderer's summary of the filing's linkbases): the statement role
//      whose calculation has the investing-activities total, and for each line
//      its parent total and weight.
//   2. Depreciation and amortization are the operating section's add-backs
//      whose names say depreciation, depletion or amortization of assets (not
//      of debt costs, leases, contract costs or content); capital expenditure
//      is the investing section's purchases of property, plant and equipment.
//      The highest such line is taken, not its parts as well.
//   3. Each line's figure for each period the statement shows is the sum of
//      weight × value over those lines, read from the filing's instance.
//
// Pure: no network. The provider (providers/edgar/provider.ts) fetches the
// files and decides when to read (a line missing, or derived from rounded
// note figures). The files are untrusted data: parsed, never run or followed.
// =============================================================================

import type { InstanceFact } from "../providers/edgar/instance";
import type { CompanyFinancials } from "../model";
import type { CompanyFactsJson, RawFact } from "./build";

/** The parts of the SEC's MetaLinks.json read here. */
export interface MetaLinks {
  instance?: Record<
    string,
    {
      report?: Record<string, { role?: string; groupType?: string; menuCat?: string; shortName?: string; longName?: string }>;
      tag?: Record<
        string,
        {
          calculation?: Record<string, { parentTag?: string | null; weight?: number | null; order?: number | null; root?: boolean }>;
          lang?: Record<string, { role?: Record<string, string> }>;
        }
      >;
    }
  >;
}

/** One line of the cash flow statement's calculation: a concept, the total it adds into, and with what sign. */
export interface StatementLine {
  /** prefix:name, as the instance names it ("us-gaap:Depreciation", "msft:DepreciationAmortizationAndOther"). */
  concept: string;
  parent: string | null;
  weight: number;
  order: number;
  /** The line's label as the filing gives it. */
  label: string;
}

export interface CashFlowStructure {
  role: string;
  lines: StatementLine[];
  /** The operating and investing totals the sections hang from. */
  operatingTotals: string[];
  investingTotals: string[];
  /** The add-backs that are depreciation and amortization, and the purchases of property and equipment. */
  depreciation: StatementLine[];
  capitalExpenditure: StatementLine[];
  /** True when the investing section has no line that could be a purchase of property and equipment at all. */
  noCapitalExpenditureLine: boolean;
}

/** "us-gaap_PaymentsToAcquirePropertyPlantAndEquipment" → "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment". */
const conceptOf = (metaName: string): string => {
  const cut = metaName.indexOf("_");
  return cut < 0 ? metaName : `${metaName.slice(0, cut)}:${metaName.slice(cut + 1)}`;
};
export const localName = (concept: string): string => concept.slice(concept.indexOf(":") + 1);

const OPERATING_TOTAL = /^NetCashProvidedByUsedInOperatingActivities(ContinuingOperations)?$/;
const INVESTING_TOTAL = /^NetCashProvidedByUsedInInvestingActivities(ContinuingOperations)?$/;
/** Lines that are working capital or other sections: never searched for add-backs. */
const NOT_A_SECTION = /^IncreaseDecrease|Financing|ChangeInOperatingCapital/i;

/** Depreciation, depletion or amortization of the company's own assets. */
const DEPRECIATION = /Depreciat|Depletion|Amorti[sz]/i;
/**
 * Amortization that is not of property or acquired intangibles: debt costs and discounts, operating leases
 * (rent), contract and commission costs, insurers' acquisition costs, content and film costs, regulatory
 * assets and deferred outage costs, nuclear fuel (a fuel cost, as its purchase is not capital expenditure
 * here), investments, share-based pay, cloud-computing implementation costs.
 */
const NOT_DEPRECIATION =
  /Debt|Financing|Discount|Premium|OperatingLease|ContractCost|ContractAcquisition|DeferredCost|Commission|Outage|Refueling|Deferral|NuclearFuel|PolicyAcquisition|DeferredAcquisitionCost|Content|Film|Program|Regulatory|Investment|Securities|Loan|^Accretion|DeferredRevenue|DeferredIncome|DeferredGain|DeferredCredit|Pension|Retirement|ShareBased|StockBased|Compensation|Inventory|CloudComputing|Implementation|Incentive|Bond|Notes(?!.*Asset)|Grant/i;

/** Purchases of property, plant and equipment, under the names companies give them. */
const CAPEX =
  /CapitalExpenditure|PaymentsToExploreAndDevelop|((PaymentsTo|PaymentsFor|Payment|Purchase|Additions|Addition|Expenditure|Acquire|Acquisition).*(PropertyPlant|PropertyAndEquipment|PlantAndEquipment|Property|Equipment|ProductiveAssets|CapitalImprovement|ConstructionInProcess|ConstructionExpenditure|OilAndGas|FixedAssets|CapitalAssets|Turnaround))/i;
/** What a purchase of property is not: sales, businesses, securities, intangibles alone, leased or rental fleets, loans. */
const NOT_CAPEX =
  /^(?!PaymentsForProceedsFrom).*Proceeds|Sale|Sold|Dispos|Business|Subsidiar|Securities|Software|Leased?Vehicle|OperatingLease|SubjectToOrAvailableFor|RealEstate|Loan|Receivable|EquityMethod|JointVenture|Affiliate|Insurance|Reimburs|Deposit|Grant|Contribution|Intangible(?!.*(Property|Equipment))/i;
/** A purchase line named for property, plant and equipment or capital spending as such. */
const PRIMARY_CAPEX =
  /PropertyPlantAndEquipment|PropertyAndEquipment|PlantAndEquipment|CapitalExpenditure|ConstructionExpenditure|ConstructionInProcess|CapitalImprovements|PaymentsToExploreAndDevelop|OilAndGasProperty|Turnaround/i;
/** Capitalized software: capital expenditure only where the statement has no purchase of property line (Veeva's "long-term assets"). */
const SOFTWARE = /PaymentsForSoftware|CapitalizedSoftware|SoftwareDevelopment/i;
/** Anything that might be capital expenditure under a name the rule above does not know. */
const MAYBE_CAPEX = /Property|Plant|Equipment|Capital|Expenditure|Additions|Construction|Productive|FixedAsset/i;

/** A name's words before "Excluding": what is left out ("…ExcludingDebtDiscountAndIssuanceCosts") does not disqualify the line. */
const withoutExclusions = (concept: string): string => localName(concept).replace(/Excluding.*$/i, "");

const labelOf = (entry: { lang?: Record<string, { role?: Record<string, string> }> } | undefined): string => {
  const roles = entry?.lang?.["en-us"]?.role ?? Object.values(entry?.lang ?? {})[0]?.role ?? {};
  // A company's own wording first: a terse or negated label that differs from the standard one.
  const own = [roles.terseLabel, roles.negatedLabel, roles.negatedTerseLabel, roles.verboseLabel].find((text) => text && text !== roles.label);
  return own ?? roles.label ?? "";
};

/** The cash flow statement's calculation structure in a filing's MetaLinks, or null when it has none. */
export function cashFlowStructure(meta: MetaLinks): CashFlowStructure | null {
  const instance = Object.values(meta.instance ?? {})[0];
  if (!instance?.tag) return null;
  // Every role's calculation lines.
  const byRole = new Map<string, StatementLine[]>();
  for (const [name, entry] of Object.entries(instance.tag)) {
    for (const [role, calc] of Object.entries(entry.calculation ?? {})) {
      const lines = byRole.get(role) ?? [];
      lines.push({
        concept: conceptOf(name),
        parent: calc.parentTag ? conceptOf(calc.parentTag) : null,
        weight: calc.weight ?? 1,
        order: calc.order ?? 0,
        label: labelOf(entry),
      });
      byRole.set(role, lines);
    }
  }
  const statementRoles = new Set(
    Object.values(instance.report ?? {})
      .filter((report) => report.groupType === "statement" || report.menuCat === "Statements")
      .map((report) => report.role ?? ""),
  );
  // The statement: a role whose calculation has lines adding into the investing total, a statement's role
  // first, and of those the one with the most lines (a condensed table repeats a few).
  const candidates = [...byRole.entries()]
    .filter(([, lines]) => lines.some((line) => line.parent && INVESTING_TOTAL.test(localName(line.parent))))
    .filter(([role]) => !/parenthetical|details?$|tables?$|polic/i.test(role))
    .sort(([a, la], [b, lb]) => Number(statementRoles.has(b)) - Number(statementRoles.has(a)) || lb.length - la.length);
  const found = candidates[0];
  if (!found) return null;
  const [role, lines] = found;

  const childrenOf = (parent: string): StatementLine[] =>
    lines.filter((line) => line.parent === parent).sort((a, b) => a.order - b.order);
  const parents = new Set(lines.map((line) => line.parent).filter((p): p is string => !!p));
  const totals = (pattern: RegExp): string[] => [...parents].filter((p) => pattern.test(localName(p)));
  const operatingTotals = totals(OPERATING_TOTAL);
  const investingTotals = totals(INVESTING_TOTAL);

  /** The highest lines under the section totals that pass a test, searching subtotals but not inside a match. */
  const collect = (roots: string[], accept: (line: StatementLine) => boolean): StatementLine[] => {
    const out: StatementLine[] = [];
    const seen = new Set<string>();
    const walk = (parent: string, depth: number): void => {
      if (depth > 6) return;
      for (const line of childrenOf(parent)) {
        if (seen.has(line.concept)) continue;
        seen.add(line.concept);
        if (accept(line)) out.push(line);
        else if (parents.has(line.concept) && !NOT_A_SECTION.test(localName(line.concept))) walk(line.concept, depth + 1);
      }
    };
    // A continuing-operations total that adds into the whole is searched once, through the whole.
    for (const root of roots) if (!roots.some((other) => other !== root && lines.some((l) => l.concept === root && l.parent === other))) walk(root, 0);
    return out;
  };

  const depreciation = collect(operatingTotals, (line) => DEPRECIATION.test(localName(line.concept)) && !NOT_DEPRECIATION.test(withoutExclusions(line.concept)));
  // Every line of the section, subtotals opened up.
  const investingLines = collect(investingTotals, (line) => !parents.has(line.concept));
  // A line the company calls an acquisition (American Electric Power's "Acquisitions of Generation Facilities", under
  // the productive-assets tag others use for capital expenditure) is buying a business's assets, not capital spending;
  // one it builds for others (Southwest's "Assets constructed for others") is not its own.
  const purchases = collect(
    investingTotals,
    (line) =>
      CAPEX.test(localName(line.concept)) &&
      !NOT_CAPEX.test(withoutExclusions(line.concept)) &&
      !(/acquisition|for others|on behalf|reimburs/i.test(line.label) && !/capital|expenditure|property|plant|equipment/i.test(line.label)),
  );
  // Where the statement has a line named for property, plant and equipment or capital spending, that is the line,
  // and lines under the broader productive-assets tags beside it are other purchases (Entergy's 822m for a plant in
  // 2024 beside 4,838m of construction expenditures); without one, every purchase line counts (Delta's flight and
  // ground equipment).
  // A line beside it that the company itself calls capital spending counts too (Alliant's "Other construction and
  // acquisition expenditures" beside its utility's).
  const primary = purchases.filter((line) => PRIMARY_CAPEX.test(localName(line.concept)));
  const chosen = primary.length > 0 ? purchases.filter((line) => primary.includes(line) || /expenditure|capital/i.test(line.label)) : purchases;
  const capitalExpenditure = chosen.length > 0 ? chosen : investingLines.filter((line) => SOFTWARE.test(localName(line.concept)));
  const noCapitalExpenditureLine =
    investingTotals.length > 0 && capitalExpenditure.length === 0 && !investingLines.some((line) => MAYBE_CAPEX.test(localName(line.concept)) && !/Proceeds|Sale|Dispos/i.test(localName(line.concept)));
  return { role, lines, operatingTotals, investingTotals, depreciation, capitalExpenditure, noCapitalExpenditureLine };
}

/** One line's figure for one period, with the statement lines it adds up. */
export interface StatementFigure {
  start: string;
  end: string;
  value: number;
  parts: { concept: string; label: string; value: number }[];
}

export interface CashFlowFigures {
  depreciation: StatementFigure[];
  capitalExpenditure: StatementFigure[];
  /** Periods the statement shows with no purchase of property and equipment at all: capital expenditure is 0. */
  noCapitalExpenditure: { start: string; end: string }[];
}

/** Axes that split a figure by entity or consolidation item: never summed into the company's line. */
const NOT_A_LINE_SPLIT = /LegalEntity|ConsolidatedEntities|ConsolidationItems|Subsidiar|Restatement|ScenarioPrevious|Adjustment/i;
/** The one entity split that is the whole: the company without its variable interest entities, and those entities (Valero's capital expenditure). */
const WHOLE_WITH_VIES = /Excluding(VariableInterestEntit|VIE)/i;
/** Segment and geographic splits: summed only when the statement prints the line by segment and no other split exists (Freeport's capital expenditure by mine). */
const SEGMENT_SPLIT = /Segment|Geograph/i;

/** Two concepts are the same when their names agree; an extension prefix may differ between the linkbase and the instance. */
const sameConcept = (a: string, b: string): boolean => a === b || (localName(a) === localName(b) && !/^(us-gaap|srt|dei):/.test(a) && !/^(us-gaap|srt|dei):/.test(b));

/**
 * The figures the cash flow statement shows, for every period it has a column for (a duration whose section
 * total is reported without a dimension). A line with no value in a period counts 0 there, as the statement's
 * dash does, as long as some line of the figure has one.
 */
export function cashFlowFigures(structure: CashFlowStructure, facts: InstanceFact[]): CashFlowFigures {
  const usd = facts.filter((fact) => fact.start && fact.unit === "USD" && fact.value !== null);
  const plain = usd.filter((fact) => Object.keys(fact.dimensions).length === 0);
  const periodsOf = (totals: string[]): Map<string, { start: string; end: string }> => {
    const out = new Map<string, { start: string; end: string }>();
    for (const fact of plain) if (totals.some((total) => sameConcept(total, fact.concept))) out.set(`${fact.start}|${fact.end}`, { start: fact.start!, end: fact.end });
    return out;
  };
  /**
   * A line's value for a period: the fact without a dimension; else, where the statement splits the line by a
   * member of one axis (CMS Energy's capital expenditure, ongoing and for the Covert plant; Freeport's by mine), the
   * members' sum. Never across legal entities or consolidation items: a co-registrant's figure is not the company's.
   */
  const valueOf = (concept: string, key: string): number | null => {
    const same = usd.filter((f) => `${f.start}|${f.end}` === key && sameConcept(concept, f.concept));
    const whole = same.find((f) => Object.keys(f.dimensions).length === 0);
    if (whole) return whole.value!;
    const byAxis = new Map<string, Map<string, number>>();
    for (const fact of same) {
      const axes = Object.keys(fact.dimensions);
      if (axes.length !== 1 || (NOT_A_LINE_SPLIT.test(axes[0]!) && !/ConsolidatedEntities/.test(axes[0]!))) continue;
      const members = byAxis.get(axes[0]!) ?? new Map<string, number>();
      if (!members.has(fact.dimensions[axes[0]!]!)) members.set(fact.dimensions[axes[0]!]!, fact.value!);
      byAxis.set(axes[0]!, members);
    }
    // An entity split counts only when it is the company excluding its VIEs plus the VIEs.
    for (const [axis, members] of byAxis) if (/ConsolidatedEntities/.test(axis) && ![...members.keys()].some((member) => WHOLE_WITH_VIES.test(member))) byAxis.delete(axis);
    const split = [...byAxis.entries()].sort(([a, ma], [b, mb]) => Number(SEGMENT_SPLIT.test(a)) - Number(SEGMENT_SPLIT.test(b)) || mb.size - ma.size)[0]?.[1];
    return split ? [...split.values()].reduce((sum, value) => sum + value, 0) : null;
  };
  const figure = (lines: StatementLine[], periods: Map<string, { start: string; end: string }>): StatementFigure[] => {
    const out: StatementFigure[] = [];
    for (const [key, period] of periods) {
      const parts: StatementFigure["parts"] = [];
      for (const line of lines) {
        const value = valueOf(line.concept, key);
        if (value !== null) parts.push({ concept: line.concept, label: line.label, value: line.weight * value });
      }
      if (parts.length === 0) continue;
      out.push({ ...period, value: parts.reduce((sum, part) => sum + part.value, 0), parts });
    }
    return out.sort((a, b) => a.end.localeCompare(b.end) || a.start.localeCompare(b.start));
  };
  const operating = periodsOf(structure.operatingTotals);
  const investing = periodsOf(structure.investingTotals);
  return {
    depreciation: figure(structure.depreciation, operating),
    capitalExpenditure: figure(structure.capitalExpenditure, investing),
    noCapitalExpenditure: structure.noCapitalExpenditureLine ? [...investing.values()] : [],
  };
}

/** Every concept a structure's figures read, to keep from an instance (the section totals too, for the periods). */
export function conceptsToKeep(structure: CashFlowStructure): Set<string> {
  return new Set([...structure.operatingTotals, ...structure.investingTotals, ...structure.depreciation, ...structure.capitalExpenditure].map((x) => (typeof x === "string" ? x : x.concept)));
}

// ── Applying the figures ─────────────────────────────────────────────────────

/** The figures read from one filing's cash flow statement. */
export interface CashFlowFiling {
  accession: string;
  form: string;
  filed: string;
  figures: CashFlowFigures;
  /** The registrant, where it is not the company (an accounting acquirer's filing before a reverse acquisition). */
  cik?: string;
}

/** Filed under this name, a capital expenditure of 0 says the statement has no purchase line at all. */
export const NO_CAPEX_TAG = "no purchase of property and equipment on the cash flow statement";

/** Tags of the parts of depreciation and amortization that build.ts checks a total against. */
const SETTLED_PARTS = ["Depreciation", "CostOfGoodsAndServicesSoldDepreciationAndAmortization"];

/** Which lines to read from the statement. */
export interface CashFlowNeeds {
  depreciation: boolean;
  capitalExpenditure: boolean;
}

export interface AppliedCashFlowLine {
  line: "depreciationAndAmortization" | "capitalExpenditure";
  /** Periods whose figure now comes from the statement, "start..end". */
  periods: string[];
  /** Periods the company facts already stated at the statement's figure. */
  alreadyRight: string[];
  /** Periods with no purchase line, where capital expenditure is 0. */
  zero: string[];
  /** The statement lines read, by label, from the latest filing. */
  labels: string[];
}

const SAME = 0.0005;
const ROUNDING = 500_000;
const START_SLACK_DAYS = 10;
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(b) - Date.parse(a)) / 86_400_000;
const samePeriod = (row: { start?: string; end: string }, start: string, end: string): boolean =>
  row.end === end && !!row.start && daysApart(row.start, start) <= START_SLACK_DAYS;

/**
 * Puts the statement's figures in the company facts, for every period a read filing shows, the latest filing's
 * figure winning. Each period's figure replaces what the line's tags state, unless they already state it (within
 * rounding), and is filed under the line's first tag, so the year, the year to date and the same span a year
 * earlier are read from one tag and twelve months and quarters subtract like from like (a company that tags its
 * capital expenditure one way in the 10-K and another in the 10-Qs otherwise has none for the last twelve months).
 */
export function applyCashFlowStatement(
  facts: CompanyFactsJson,
  filings: CashFlowFiling[],
  needs: CashFlowNeeds,
  targets: Record<"depreciationAndAmortization" | "capitalExpenditure", { tag: string; tags: string[]; pick: "first" | "largest" }>,
): { facts: CompanyFactsJson; applied: AppliedCashFlowLine[] } {
  const gaap: CompanyFactsJson["facts"][string] = {};
  for (const [tag, entry] of Object.entries(facts.facts["us-gaap"] ?? {})) {
    gaap[tag] = { ...entry, units: Object.fromEntries(Object.entries(entry.units ?? {}).map(([unit, rows]) => [unit, [...rows]])) };
  }
  const out: CompanyFactsJson = { ...facts, facts: { ...facts.facts, "us-gaap": gaap } };
  const rowsOf = (tag: string): RawFact[] => gaap[tag]?.units?.USD ?? [];
  const newest = (rows: RawFact[]): RawFact | null => rows.reduce<RawFact | null>((best, row) => (!best || row.filed > best.filed ? row : best), null);
  const byFiled = [...filings].sort((a, b) => a.filed.localeCompare(b.filed));
  const applied: AppliedCashFlowLine[] = [];

  const lines: ("depreciationAndAmortization" | "capitalExpenditure")[] = [];
  if (needs.depreciation) lines.push("depreciationAndAmortization");
  if (needs.capitalExpenditure) lines.push("capitalExpenditure");
  for (const line of lines) {
    const target = targets[line];
    // Each period's rows from every filing that shows it; capital expenditure is filed as a payment (positive).
    const periods = new Map<string, { start: string; end: string; rows: RawFact[]; zero: boolean }>();
    const add = (filing: CashFlowFiling, start: string, end: string, value: number, describe: string, note: string, zero: boolean): void => {
      const key = `${start}|${end}`;
      const period = periods.get(key) ?? { start, end, rows: [], zero: false };
      period.rows.push({ start, end, val: value, accn: filing.accession, ...(filing.cik ? { cik: filing.cik } : {}), fy: null, fp: null, form: filing.form, filed: filing.filed, note, concept: { taxonomy: "filing", tag: describe } });
      // The latest filing decides whether the period has a purchase line.
      period.zero = zero;
      periods.set(key, period);
    };
    let labels: string[] = [];
    for (const filing of byFiled) {
      const figures = line === "capitalExpenditure" ? filing.figures.capitalExpenditure : filing.figures.depreciation;
      for (const figure of figures) {
        const describe = figure.parts.map((part) => `${part.value < 0 === (line === "capitalExpenditure") ? "" : "− "}${part.concept}`).join(" + ").replace(/\+ − /g, "− ");
        const value = line === "capitalExpenditure" ? -figure.value : figure.value;
        labels = figure.parts.map((part) => part.label).filter(Boolean);
        add(filing, figure.start, figure.end, value, describe, `is read from the filing's own cash flow statement: ${figure.parts.map((part) => part.label || part.concept).join(" + ")}`, false);
      }
      if (line === "capitalExpenditure") {
        for (const period of filing.figures.noCapitalExpenditure) {
          if (figures.some((figure) => figure.start === period.start && figure.end === period.end)) continue;
          add(filing, period.start, period.end, 0, NO_CAPEX_TAG, "the cash flow statement has no purchase of property and equipment", true);
        }
      }
    }
    const record: AppliedCashFlowLine = { line, periods: [], alreadyRight: [], zero: [], labels };
    for (const { start, end, rows, zero } of periods.values()) {
      const label = `${start}..${end}`;
      const present = target.tags
        .map((tag) => ({ tag, row: newest(rowsOf(tag).filter((row) => samePeriod(row, start, end))) }))
        .filter((entry): entry is { tag: string; row: RawFact } => entry.row !== null);
      const ours = newest(rows)!;
      const current =
        target.pick === "largest"
          ? present.reduce<(typeof present)[number] | null>((max, entry) => (!max || Math.abs(entry.row.val) > Math.abs(max.row.val) ? entry : max), null)
          : (present[0] ?? null);
      // The statement's add-back settles depreciation and amortization: the note's parts (depreciation alone,
      // depreciation charged to cost of sales) are not added up against it again (mapping/build.ts settleDepreciation).
      if (line === "depreciationAndAmortization") {
        for (const tag of SETTLED_PARTS) {
          const units = gaap[tag]?.units;
          if (units?.USD) units.USD = units.USD.filter((row) => !samePeriod(row, start, end));
        }
      }
      if (!zero && current && Math.abs(current.row.val - ours.val) <= Math.max(Math.abs(ours.val) * SAME, ROUNDING)) {
        record.alreadyRight.push(label);
        if (current.tag !== target.tag) {
          const entry = (gaap[target.tag] ??= { units: {} });
          entry.units ??= {};
          const copies = rowsOf(current.tag)
            .filter((row) => samePeriod(row, start, end))
            .map((row): RawFact => ({ ...row, concept: row.concept ?? { taxonomy: "us-gaap", tag: current.tag } }));
          entry.units.USD = [...(entry.units.USD ?? []).filter((row) => !samePeriod(row, start, end)), ...copies];
        }
        continue;
      }
      for (const tag of target.tags) {
        const units = gaap[tag]?.units;
        if (units?.USD) units.USD = units.USD.filter((row) => !samePeriod(row, start, end));
      }
      const entry = (gaap[target.tag] ??= { units: {} });
      entry.units ??= {};
      entry.units.USD = [...(entry.units.USD ?? []), ...rows];
      (zero ? record.zero : record.periods).push(label);
    }
    if (record.periods.length || record.alreadyRight.length || record.zero.length) applied.push(record);
  }
  return { facts: out, applied };
}

// ── When to read ─────────────────────────────────────────────────────────────

/** A figure stated to the hundred million and at least a billion: a note's rounded figure, not a statement's. */
const roundedNote = (value: number): boolean => Math.abs(value) >= 1e9 && Math.abs(value) % 1e8 === 0;

/**
 * The lines a company's own cash flow statements must settle: capital expenditure missing in a year or the last
 * twelve months, tagged differently from year to year, or one year far below the rest; depreciation and amortization missing, or added up from a note's rounded parts (Microsoft's
 * depreciation 34,300m + amortization 4,700m). Lines a filing supplement already reads (supplements.ts) are left to it.
 */
export function cashFlowNeeds(financials: CompanyFinancials, covered: ReadonlySet<string>): CashFlowNeeds {
  const annual = financials.annual.cashFlowStatements;
  const statements = [...annual, ...(financials.ltm.cashFlowStatement ? [financials.ltm.cashFlowStatement] : [])];
  // Capital expenditure under different tags from year to year, or one year far below the others, is often a part
  // of the line read in place of the whole (American Electric Power's 155m of 7,378m of construction expenditures).
  const capex = annual.map((statement) => statement.capitalExpenditure).filter((value): value is NonNullable<typeof value> => !!value);
  const tags = new Set(capex.map((value) => (value.source.kind === "reported" ? value.source.tag : null)).filter(Boolean));
  const sizes = capex.map((value) => Math.abs(value.value)).sort((a, b) => a - b);
  const median = sizes.length ? sizes[Math.floor(sizes.length / 2)]! : 0;
  const inconsistent = tags.size > 1 || (sizes.length >= 3 && sizes[0]! < 0.3 * median);
  return {
    capitalExpenditure: !covered.has("capitalExpenditure") && (inconsistent || statements.some((statement) => !statement.capitalExpenditure)),
    depreciation:
      !covered.has("depreciationAndAmortization") &&
      statements.some((statement) => {
        const value = statement.depreciationAndAmortization;
        if (!value) return true;
        return value.source.kind === "derived" && value.source.formula.startsWith("Depreciation + amortization") && roundedNote(value.value);
      }),
  };
}
