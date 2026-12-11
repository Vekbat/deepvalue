// =============================================================================
// THE REIT LINES TABLE (Financials tab)
// Period by period: property income down to NOI, the Nareit FFO bridge from
// net income to common, the AFFO bridge from FFO, per share and unit, and the
// real estate and debt on the balance sheet. Filed figures open their filing;
// FFO, AFFO and the ratios are derived, with their arithmetic. Pure.
// =============================================================================

import type { SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials } from "@/data/model";
import { adjustedFundsFromOperations, fundsFromOperations, perShareAndUnit, sharesAndUnits, type BridgeLine } from "@/engines/reit";
import { percent } from "@/workspace/format";
import { tape, term, type Term, type TermForm } from "@/workspace/terms";
import { derivedCell, filedCell, filingTextCell, finite, MILLION, missingCell } from "./cells";
import type { ReitPeriodRead } from "./periods";

const NOT_FILED = "Not filed for this period: counted as nothing.";

export const FFO_FORMULA = "Net income to common + real estate depreciation − gains on sale + impairments + the units' share (Nareit)";

/**
 * A bridge as a tape: the first line as it is, each later one added or taken off as a positive amount. Lines the
 * filings do not give (counted as nothing) are left off.
 */
export function bridgeTape(bridge: BridgeLine[], firstForm: TermForm = "reported"): Term[] | undefined {
  return tape(
    ...bridge
      .filter((line, i) => i === 0 || !line.note?.startsWith("None filed"))
      .map((line, i) => (i === 0 ? term(line.label, line.amount / MILLION, "millions", firstForm) : term(line.label, Math.abs(line.amount) / MILLION, "millions", line.note ? "estimated" : "reported", line.amount < 0 ? "−" : "+"))),
  );
}

/** Rows that are left out when no period has a figure: lines only some REITs file. */
const OPTIONAL = new Set(["reportedFfo", "reportedFfoPerShare", "partnershipUnits", "developmentAtCost", "incomeInvestments", "preferred"]);

export function reitLineColumns(periods: ReitPeriodRead[]): SheetColumn[] {
  return periods.map((period) => ({ key: period.key, label: period.label }));
}

/** The REIT lines for each period. `recurringCapexShare` is the share of NOI taken where no filing tags recurring capital expenditure. */
export function reitLineRows(company: CompanyFinancials, periods: ReitPeriodRead[], recurringCapexShare: number): SheetRow[] {
  const each = (pick: (period: ReitPeriodRead) => ReturnType<typeof filedCell>) => periods.map(pick);
  const computed = periods.map(({ read }) => {
    const ffo = fundsFromOperations(read.figures);
    const affo = adjustedFundsFromOperations(ffo.ffo, read.figures, recurringCapexShare);
    const count = sharesAndUnits(read.figures.shares, read.figures.partnershipUnits);
    return {
      ffo,
      affo,
      count,
      ffoPerShare: perShareAndUnit(ffo.ffo, read.figures.shares, read.figures.partnershipUnits),
      affoPerShare: perShareAndUnit(affo.affo, read.figures.shares, read.figures.partnershipUnits),
    };
  });
  const at = (period: ReitPeriodRead) => computed[periods.indexOf(period)]!;
  const m = (value: number | null | undefined): number | null => (finite(value) ? value / MILLION : null);
  // The 10-K's own FFO is for its fiscal year: shown in that year's column, not the last twelve months' or a quarter's.
  const reportedAt = (period: ReitPeriodRead) => (period.key.startsWith("FY-") ? period.read.reported : null);

  const rows: SheetRow[] = [
    { key: "section-property", label: "Property income" },
    { key: "rentalRevenue", label: "Rental revenue", cells: each(({ read }) => filedCell(company, read.sources.rentalRevenue, "millions", "Rental revenue is not filed for this period.")) },
    {
      key: "propertyOperatingCosts",
      label: "Less property operating costs",
      style: "indent",
      cells: each(({ read }) => filedCell(company, read.sources.propertyOperatingCosts, "millions", "Property operating costs are not filed for this period.", { negate: true })),
    },
    { key: "noi", label: "Net operating income", style: "total", cells: each(({ read }) => filedCell(company, read.sources.noi, "millions", "NOI is not filed and cannot be derived for this period.")) },
    {
      key: "noiMargin",
      label: "NOI margin",
      style: "ratio",
      cells: each(({ read }) => {
        const { noi, rentalRevenue } = read.figures;
        return derivedCell(
          finite(noi) && finite(rentalRevenue) && rentalRevenue > 0 ? noi / rentalRevenue : null,
          "percent",
          "NOI ÷ rental revenue",
          tape(term("NOI", m(noi), "millions", "reported"), term("Rental revenue", m(rentalRevenue), "millions", "reported", "÷")),
        );
      }),
    },

    { key: "section-ffo", label: "Funds from operations (Nareit)" },
    { key: "netIncomeToCommon", label: "Net income to common", cells: each(({ read }) => filedCell(company, read.sources.netIncomeToCommon, "millions", "Net income to common is not filed for this period.")) },
    {
      key: "realEstateDepreciation",
      label: "Plus real estate depreciation and amortization",
      style: "indent",
      cells: each(({ read }) => filedCell(company, read.sources.realEstateDepreciation, "millions", "Real estate depreciation is not filed for this period.")),
    },
    {
      key: "gainsOnSale",
      label: "Less gains on sale of real estate",
      style: "indent",
      cells: each(({ read }) => (read.sources.gainsOnSale ? filedCell(company, read.sources.gainsOnSale, "millions", NOT_FILED, { negate: true }) : missingCell("millions", NOT_FILED))),
    },
    {
      key: "impairments",
      label: "Plus impairments of real estate",
      style: "indent",
      cells: each(({ read }) => (read.sources.impairments ? filedCell(company, read.sources.impairments, "millions", NOT_FILED) : missingCell("millions", NOT_FILED))),
    },
    {
      key: "netIncomeToUnits",
      label: "Plus the operating partnership units' share",
      style: "indent",
      cells: each(({ read }) => (read.sources.netIncomeToUnits ? filedCell(company, read.sources.netIncomeToUnits, "millions", NOT_FILED) : missingCell("millions", NOT_FILED))),
    },
    {
      key: "ffo",
      label: "FFO",
      style: "total",
      cells: each((period) => {
        const { ffo } = at(period);
        return derivedCell(ffo.ffo, "millions", FFO_FORMULA, ffo.ok ? bridgeTape(ffo.bridge) : undefined, undefined, ffo.reason ?? undefined);
      }),
    },
    {
      key: "reportedFfo",
      label: "FFO as the company reports it",
      style: "indent",
      cells: each((period) => filingTextCell(company, reportedAt(period)?.ffo, reportedAt(period)?.entry ?? null, "millions", "The 10-K reports its own FFO for the fiscal year only; none is read for this period.")),
    },
    {
      key: "ffoPerShare",
      label: "FFO per share and unit",
      style: "ratio",
      cells: each((period) => {
        const { ffo, count } = at(period);
        return derivedCell(
          at(period).ffoPerShare,
          "perShare",
          "FFO ÷ (shares outstanding + operating partnership units held by others), at the period end",
          tape(term("FFO", m(ffo.ffo), "millions", "derived"), term("Shares and units, millions", m(count), "shares", "derived", "÷")),
        );
      }),
    },
    {
      key: "reportedFfoPerShare",
      label: "FFO per share as reported",
      style: "ratio",
      cells: each((period) => filingTextCell(company, reportedAt(period)?.ffoPerShare, reportedAt(period)?.entry ?? null, "perShare", "The 10-K reports its own FFO per share for the fiscal year only; none is read for this period.")),
    },

    { key: "section-affo", label: "Adjusted funds from operations (approximate)" },
    {
      key: "straightLineRent",
      label: "Less straight-line rent",
      style: "indent",
      cells: each(({ read }) => (read.sources.straightLineRent ? filedCell(company, read.sources.straightLineRent, "millions", NOT_FILED, { negate: true }) : missingCell("millions", NOT_FILED))),
    },
    {
      key: "recurringCapex",
      label: "Less recurring capital expenditure",
      style: "indent",
      cells: each((period) => {
        const { affo } = at(period);
        if (affo.recurringCapexBasis === "tagged") return filedCell(company, period.read.sources.recurringCapex, "millions", NOT_FILED, { negate: true });
        if (affo.recurringCapex === null) return missingCell("millions", affo.reason ?? "Recurring capital expenditure is not filed and there is no NOI to take a share of.");
        return {
          value: -affo.recurringCapex / MILLION,
          kind: "millions" as const,
          source: {
            kind: "estimated" as const,
            formula: `${percent(recurringCapexShare, 0)} of NOI`,
            caveat: "No filing tags recurring capital expenditure, so it is taken as a share of NOI for the property type (runbook section 9). AFFO is approximate.",
          },
        };
      }),
    },
    {
      key: "affo",
      label: "AFFO",
      style: "total",
      cells: each((period) => {
        const { ffo, affo } = at(period);
        return derivedCell(
          affo.affo,
          "millions",
          affo.recurringCapexBasis === "tagged" ? "FFO − straight-line rent − recurring capital expenditure (filed)" : `FFO − straight-line rent − recurring capital expenditure at ${percent(recurringCapexShare, 0)} of NOI`,
          tape(
            term("FFO", m(ffo.ffo), "millions", "derived"),
            term("Straight-line rent", m(period.read.figures.straightLineRent ?? 0), "millions", "reported", "−"),
            term("Recurring capital expenditure", m(affo.recurringCapex), "millions", affo.recurringCapexBasis === "tagged" ? "reported" : "estimated", "−"),
          ),
          undefined,
          affo.reason ?? undefined,
        );
      }),
    },
    {
      key: "affoPerShare",
      label: "AFFO per share and unit",
      style: "ratio",
      cells: each((period) => {
        const { affo, count } = at(period);
        return derivedCell(
          at(period).affoPerShare,
          "perShare",
          "AFFO ÷ (shares outstanding + operating partnership units held by others), at the period end",
          tape(term("AFFO", m(affo.affo), "millions", "derived"), term("Shares and units, millions", m(count), "shares", "derived", "÷")),
        );
      }),
    },

    { key: "section-dividends", label: "Dividends and shares" },
    {
      key: "dividendsPerShare",
      label: "Dividends declared per share",
      cells: each(({ read }) => filedCell(company, read.sources.dividendsPerShare, "perShare", "No dividend per share is filed for this period, and no dividends paid to derive one.")),
    },
    {
      key: "payoutOfFfo",
      label: "Payout of FFO",
      style: "ratio",
      cells: each((period) => {
        const dps = period.read.figures.dividendsPerShare;
        const ffoPs = at(period).ffoPerShare;
        return derivedCell(finite(dps) && finite(ffoPs) && ffoPs > 0 && dps > 0 ? dps / ffoPs : null, "percent", "Dividends per share ÷ FFO per share and unit", tape(term("Dividends per share", dps, "perShare", "reported"), term("FFO per share and unit", ffoPs, "perShare", "derived", "÷")));
      }),
    },
    {
      key: "payoutOfAffo",
      label: "Payout of AFFO",
      style: "ratio",
      cells: each((period) => {
        const dps = period.read.figures.dividendsPerShare;
        const affoPs = at(period).affoPerShare;
        return derivedCell(finite(dps) && finite(affoPs) && affoPs > 0 && dps > 0 ? dps / affoPs : null, "percent", "Dividends per share ÷ AFFO per share and unit", tape(term("Dividends per share", dps, "perShare", "reported"), term("AFFO per share and unit", affoPs, "perShare", "derived", "÷")));
      }),
    },
    { key: "shares", label: "Shares outstanding, millions", cells: each(({ read }) => filedCell(company, read.sources.shares, "shares", "No share count is filed for this period.")) },
    {
      key: "partnershipUnits",
      label: "Operating partnership units held by others, millions",
      cells: each(({ read }) => filedCell(company, read.sources.partnershipUnits, "shares", "No operating partnership units held by others are filed for this period.")),
    },

    { key: "section-balance", label: "Real estate and debt, at the period end" },
    { key: "realEstateAtCost", label: "Real estate at cost", cells: each(({ read }) => filedCell(company, read.sources.realEstateAtCost, "millions", "Real estate at cost is not filed for this period.")) },
    {
      key: "accumulatedDepreciation",
      label: "Less accumulated depreciation",
      style: "indent",
      cells: each(({ read }) => filedCell(company, read.sources.accumulatedDepreciation, "millions", "Accumulated depreciation is not filed for this period.", { negate: true })),
    },
    {
      key: "realEstateNet",
      label: "Real estate net of depreciation",
      cells: each(({ read }) => filedCell(company, read.sources.realEstateNet, "millions", "Net real estate is not filed for this period, nor a cost and depreciation of one date.")),
    },
    { key: "developmentAtCost", label: "Development at cost", style: "indent", cells: each(({ read }) => filedCell(company, read.sources.developmentAtCost, "millions", "Development is not filed apart for this period.")) },
    {
      key: "incomeInvestments",
      label: "Lease, loan and timber investments",
      cells: each(({ read }) => filedCell(company, read.sources.incomeInvestments, "millions", "No lease, loan or timber investments earning NOI are filed for this period.")),
    },
    { key: "totalDebt", label: "Total debt", cells: each(({ read }) => filedCell(company, read.sources.totalDebt, "millions", "Debt is not filed for this period.")) },
    { key: "cash", label: "Cash and cash equivalents", cells: each(({ read }) => filedCell(company, read.sources.cash, "millions", "Cash is not filed for this period.")) },
    { key: "preferred", label: "Preferred at liquidation value", cells: each(({ read }) => filedCell(company, read.sources.preferred, "millions", "No preferred is filed for this period.")) },
  ];

  // Lines only some REITs file are left out where no period has one; a section left empty goes with them.
  const kept = rows.filter((row) => !(OPTIONAL.has(row.key) && row.cells?.every((cell) => cell?.value === null)));
  return kept.filter((row, i) => row.cells || kept[i + 1]?.cells);
}

// ── The base statements as a REIT carries them ──────────────────────────────

/**
 * Lines of the shared statements a REIT's own statements do not carry, or that would read against the REIT lines: a
 * REIT files no cost of revenue, gross profit or inventory and no classified (current) balance sheet; the shared EBITDA
 * (operating income + all D&A) is not the EBITDA for real estate the Cap rate tab uses; free cash flow is replaced by
 * FFO and AFFO.
 */
export const NOT_A_REIT_STATEMENT_LINE = {
  income: new Set(["costOfRevenue", "grossProfit", "grossMargin", "researchAndDevelopmentExpenses", "ebitda", "ebitdaMargin"]),
  balance: new Set(["inventory", "otherCurrentAssets", "totalCurrentAssets", "otherCurrentLiabilities", "totalCurrentLiabilities"]),
  cashFlow: new Set(["freeCashFlow"]),
};

/** In plain words, the lines left out of a REIT's base statements, for the page and the workbook to say so. */
export const NOT_A_REIT_STATEMENT_WORDS =
  "cost of revenue and gross profit, EBITDA and its margin (the Cap rate tab uses EBITDA for real estate), current assets and liabilities, inventory, and free cash flow (FFO and AFFO stand in its place)";

/** Shared lines renamed so they do not read against the REIT lines above them. */
const REIT_STATEMENT_LABEL: Record<string, string> = {
  revenue: "Total revenue (rental revenue and all other)",
  capitalExpenditure: "Capital expenditure, all (AFFO takes off only the recurring part)",
};

/** A base statement's rows as a REIT carries them: the operating-company lines taken out, any band left empty after them, two lines renamed. */
export function reitStatementRows<Row extends { key: string; label: string; cells?: unknown }>(rows: Row[], statement: keyof typeof NOT_A_REIT_STATEMENT_LINE): Row[] {
  const kept = rows.filter((row) => !row.cells || !NOT_A_REIT_STATEMENT_LINE[statement].has(row.key));
  return kept
    .filter((row, i) => row.cells !== undefined || kept[i + 1]?.cells !== undefined)
    .map((row) => (row.cells && REIT_STATEMENT_LABEL[row.key] ? { ...row, label: REIT_STATEMENT_LABEL[row.key]! } : row));
}

/** A filing warning about a line the REIT statements leave out: not shown, since the line is not. */
export const isOmittedLineWarning = (warning: { code: string; line?: string | null }): boolean =>
  warning.code === "line-missing" && !!warning.line && Object.values(NOT_A_REIT_STATEMENT_LINE).some((lines) => lines.has(warning.line!));
