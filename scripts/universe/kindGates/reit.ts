// =============================================================================
// THE REIT DATA GATES (owned by the reit data builder): plan section 4, "Gates, by kind".
//   sectorTraceable  every reit line names a filing that exists, or is derived with its formula
//   noi              net operating income, and where the filing tags its own, the derived figure agrees with it
//   ffo              Nareit FFO derived; at least net income to common in a normal year
//   debt             debt present, and the maturity table (where tagged) adds up to about the debt
//   units            the operating partnership's units held by others are counted where the REIT has one
//   eps              diluted EPS × diluted shares ≈ net income to common (plus the units' share where they count)
//   entity           the REIT's own figures, not its partnership's: the share count agrees with the cover page
// Pure: reads a snapshot.
// =============================================================================

import type { CompanyFinancials, SourcedValue } from "../../../src/data/model";
import { sectorOf, type SectorStatement } from "../../../src/data/sector";
import type { GateResult } from "../manifest";

/** The base gates (scripts/universe/gates.ts) that apply to a reit as they stand. keyLines is replaced by debt and noi: a REIT need not tag an operating income. */
export const REIT_BASE_GATES: readonly string[] = ["history", "traceable", "balance", "shares"];

/**
 * REITs whose 10-K reports an operating partnership (or DownREIT partnership) with units held by others, as their own
 * facts show (a unit count, the units' share of income or their noncontrolling interest). Each must have its units
 * counted, since net asset value per share divides by shares plus units.
 */
export const OPERATING_PARTNERSHIP_REITS: ReadonlySet<string> = new Set([
  "BXP", "CPT", "DLR", "DOC", "ESS", "EXR", "FRT", "HST", "INVH", "KIM", "MAA", "O", "PLD", "PSA", "REG", "SPG", "UDR", "VICI", "VMRK", "VTR", "WELL",
]);

/** Tagged and derived net operating income may differ by this share and still agree. */
export const NOI_TOLERANCE = 0.03;
/** Diluted EPS × diluted shares against net income to common. EPS is rounded to the cent. */
export const EPS_TOLERANCE = 0.03;
/** The year-end share count against the cover page's, months later (buybacks, issuance, an acquisition paid in shares). */
export const COVER_TOLERANCE = 0.1;

const value = (sourced: SourcedValue | null | undefined): number | null => sourced?.value ?? null;
const close = (a: number, b: number, relative: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * relative;
const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });
const m = (n: number): string => `${(n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m`;
const reported = (sourced: SourcedValue | null | undefined): boolean => sourced?.source.kind === "reported";

type Reit = SectorStatement<"reit">;

/** The derived net operating income on either basis: rental revenue, or total revenue (fees and other income included). */
export function noiCheck(period: Reit, totalRevenue: number | null): { agrees: boolean; detail: string } | null {
  const tagged = period.netOperatingIncome;
  const costs = value(period.propertyOperatingCosts);
  const rent = value(period.rentalRevenue);
  if (!reported(tagged) || costs === null) return null;
  const bases = [rent, totalRevenue].filter((x): x is number => x !== null).map((revenue) => revenue - costs);
  const agrees = bases.some((derived) => close(derived, tagged!.value, NOI_TOLERANCE));
  return { agrees, detail: `tagged ${m(tagged!.value)}, derived ${bases.map(m).join(" or ")}` };
}

export function reitGates(company: CompanyFinancials): Record<string, GateResult> {
  const block = sectorOf(company.sector, "reit");
  if (!block) return {};
  const gates: Record<string, GateResult> = {};
  const { annual, ltm, filings } = company;
  const year = block.annual.at(-1)!;
  const periods: [string, Reit | null][] = [[`FY${year.fiscalYear}`, year], ["LTM", block.ltm]];
  const incomeFor = (period: Reit) =>
    period.period === "LTM" ? ltm.incomeStatement : (annual.incomeStatements.find((s) => s.date === period.date && s.period === "FY") ?? null);
  const balanceFor = (period: Reit) =>
    period.period === "LTM" ? ltm.balanceSheet : (annual.balanceSheets.find((s) => s.date === period.date && s.period === "FY") ?? null);

  // Every reit line traces to a filing, or is derived with its formula.
  const untraced: string[] = [];
  for (const statement of [...block.annual, ...block.quarterly, ...(block.ltm ? [block.ltm] : [])]) {
    for (const [line, entry] of Object.entries(statement)) {
      if (entry === null || typeof entry !== "object") continue;
      const sourced = entry as SourcedValue;
      if (!Number.isFinite(sourced.value)) untraced.push(`${statement.date} ${line} not a number`);
      else if (sourced.source.kind === "reported" && !filings[sourced.source.filing]) untraced.push(`${statement.date} ${line} names a missing filing`);
      else if (sourced.source.kind === "derived" && !(sourced.source.formula?.length > 5)) untraced.push(`${statement.date} ${line} has no formula`);
    }
  }
  gates.sectorTraceable = untraced.length === 0 ? pass : fail(untraced.slice(0, 3).join("; "));

  // Net operating income: present and positive; where the filing tags its own, the derived figure agrees with it.
  const noiProblems: string[] = [];
  for (const [label, period] of periods) {
    if (!period) continue;
    const noi = value(period.netOperatingIncome);
    if (noi === null || !(noi > 0)) {
      noiProblems.push(`${label} no net operating income`);
      continue;
    }
    const check = noiCheck(period, value(incomeFor(period)?.revenue));
    if (check && !check.agrees) noiProblems.push(`${label} ${check.detail}`);
  }
  gates.noi = noiProblems.length === 0 ? pass : fail(noiProblems.join("; "));

  // Nareit FFO: derived for the latest year and twelve months, and at least net income to common unless the gains on
  // sale exceed the depreciation added back (a year of large disposals, not a normal one).
  const ffoProblems: string[] = [];
  for (const [label, period] of periods) {
    if (!period) continue;
    const ffo = value(period.ffo);
    const common = value(period.netIncomeToCommon);
    if (ffo === null || common === null) {
      ffoProblems.push(`${label} no FFO`);
      continue;
    }
    const normal = (value(period.gainsOnSale) ?? 0) <= (value(period.realEstateDepreciation) ?? 0);
    if (normal && ffo < common) ffoProblems.push(`${label} FFO ${m(ffo)} below net income to common ${m(common)}`);
  }
  gates.ffo = ffoProblems.length === 0 ? pass : fail(ffoProblems.join("; "));

  // Debt: present, at least 5% of the real estate at cost (no REIT in the index carries less, so a smaller figure is one
  // loan, not the total); the maturity table, where tagged, adds up to between half and twice the debt (it may leave
  // out the credit line or include the partnership's).
  const debtProblems: string[] = [];
  for (const [label, period] of periods) {
    if (!period) continue;
    const debt = value(balanceFor(period)?.totalDebt);
    if (debt === null || !(debt > 0)) {
      debtProblems.push(`${label} no total debt`);
      continue;
    }
    const realEstate = value(period.realEstateAtCost);
    const assets = value(balanceFor(period)?.totalAssets);
    if (realEstate !== null && assets !== null && realEstate >= assets * 0.25 && debt < realEstate * 0.05) {
      debtProblems.push(`${label} total debt ${m(debt)} against real estate at cost of ${m(realEstate)}`);
      continue;
    }
    const maturities = [period.debtMaturingYear1, period.debtMaturingYear2, period.debtMaturingYear3, period.debtMaturingYear4, period.debtMaturingYear5, period.debtMaturingAfter];
    if (maturities.every((x) => x !== null)) {
      const scheduled = maturities.reduce((sum, x) => sum + x!.value, 0);
      if (scheduled < debt * 0.5 || scheduled > debt * 2) debtProblems.push(`${label} total debt ${m(debt)} against maturities of ${m(scheduled)}`);
    }
  }
  gates.debt = debtProblems.length === 0 ? pass : fail(debtProblems.join("; "));

  // Units: counted where the REIT has an operating partnership, and fewer than the shares (a count of the REIT's own
  // holding would be about as many). The year's count, or, where the year has none, the latest balance sheet's: a REIT
  // whose history is a merger partner's that had no partnership (Vivmark: AvalonBay's) has units only since the merger.
  const unitsAt = !year.operatingPartnershipUnits && block.ltm?.operatingPartnershipUnits ? block.ltm : year;
  const units = value(unitsAt.operatingPartnershipUnits);
  const shares = value(year.sharesOutstanding);
  const sharesBesideUnits = value(unitsAt.sharesOutstanding);
  if (OPERATING_PARTNERSHIP_REITS.has(company.identity.ticker)) {
    if (units === null) gates.units = fail(`FY${year.fiscalYear} operating partnership units not counted`);
    else if (sharesBesideUnits !== null && units >= sharesBesideUnits * 0.5) gates.units = fail(`${m(units)} units against ${m(sharesBesideUnits)} shares: the REIT's own holding?`);
    else gates.units = pass;
  } else {
    gates.units = units === null ? pass : fail(`units counted (${m(units)}) for a REIT listed without an operating partnership`);
  }

  // Diluted EPS × diluted shares ≈ net income to common, or to common and units where the diluted count includes them.
  const income = incomeFor(year);
  const eps = value(income?.epsDiluted);
  const diluted = value(income?.weightedAverageSharesOutDiluted);
  const common = value(year.netIncomeToCommon);
  if (eps === null || diluted === null || common === null) {
    const absent = [eps === null && "diluted EPS", diluted === null && "diluted shares", common === null && "net income to common"].filter(Boolean);
    gates.eps = fail(`FY${year.fiscalYear} missing ${absent.join(", ")}`);
  } else {
    const product = eps * diluted;
    const targets = [common, common + (value(year.netIncomeToUnits) ?? 0)];
    const centTolerance = 0.005 * diluted;
    gates.eps = targets.some((target) => close(product, target, EPS_TOLERANCE) || Math.abs(product - target) <= centTolerance)
      ? pass
      : fail(`FY${year.fiscalYear} diluted EPS ${eps} × ${m(diluted)} shares = ${m(product)}, net income to common ${m(common)}`);
  }

  // The REIT's own figures: the share count at its latest balance sheet agrees with the cover page's, and it has
  // stockholders' equity.
  const cover = [block.ltm?.sharesOutstanding, ltm.balanceSheet?.sharesOutstanding].find((x) => x?.source.kind === "reported" && x.source.taxonomy === "dei") ?? null;
  const equity = value(annual.balanceSheets.at(-1)?.totalStockholdersEquity);
  const latest = [...block.quarterly, year].filter((s) => s.sharesOutstanding && !(s.sharesOutstanding.source.kind === "reported" && s.sharesOutstanding.source.taxonomy === "dei"));
  const atBalance = latest.sort((a, b) => a.date.localeCompare(b.date)).at(-1) ?? null;
  const entityProblems: string[] = [];
  if (shares === null) entityProblems.push(`FY${year.fiscalYear} no share count`);
  else if (cover && atBalance && !close(atBalance.sharesOutstanding!.value, cover.value, COVER_TOLERANCE)) {
    entityProblems.push(`${atBalance.date} ${m(atBalance.sharesOutstanding!.value)} shares against ${m(cover.value)} on the cover page`);
  }
  if (equity === null) entityProblems.push("no stockholders' equity");
  gates.entity = entityProblems.length === 0 ? pass : fail(entityProblems.join("; "));
  return gates;
}
