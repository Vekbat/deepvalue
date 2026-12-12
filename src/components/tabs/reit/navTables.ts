// =============================================================================
// THE NET ASSET VALUE AND CAP RATE TABLES
// The assumptions, the NAV build from NOI to a value per share, the result
// against the price, the FFO dividend discount, NAV by cap rate and NOI growth,
// the cap rate the price implies, leverage and the debt ladder. Every figure
// comes from the REIT spec's results; nothing is valued here. Pure.
// =============================================================================

import type { SheetCell, SheetColumn, SheetRow } from "@/components/ui/Sheet";
import type { CompanyFinancials } from "@/data/model";
import { netOtherClaims, type EvGrid, type NavGrid } from "@/engines/reit";
import { SAME_TYPE_CAP_RATES_DIFFER, type ReitResults, type ReitSettings } from "@/workspace/kinds/reit";
import { millions, percent } from "@/workspace/format";
import { tape, term } from "@/workspace/terms";
import { derivedCell, filedCell, finite, MILLION, missingCell, modelCell } from "./cells";

const m = (value: number | null | undefined): number | null => (finite(value) ? value / MILLION : null);

// ── Assumptions ─────────────────────────────────────────────────────────────

export type EditableField = Exclude<keyof ReitSettings, "subtype" | "lead">;

interface FieldSpec {
  field: EditableField;
  label: string;
  kind: "percent" | "number";
  decimals: number;
  min: number;
  max: number;
  rangeNote?: string;
  /** What the setting moves, for its source when no default note is given. */
  what: string;
}

export const ASSUMPTION_FIELDS: FieldSpec[] = [
  { field: "capRate", label: "Cap rate on in-place NOI", kind: "percent", decimals: 2, min: 0.02, max: 0.15, what: "The yield a buyer of the properties would accept on in-place NOI, the basis the peers' implied cap rates are on." },
  { field: "noiGrowth", label: "A year's NOI growth", kind: "percent", decimals: 1, min: -0.1, max: 0.15, what: "The Cap rate tab's rows: NAV on in-place NOI moved by a year's growth either way. The NAV itself capitalises in-place NOI." },
  { field: "recurringCapexShare", label: "Recurring capital expenditure, % of NOI", kind: "percent", decimals: 1, min: 0, max: 0.5, what: "Taken off FFO for AFFO where no filing tags recurring capital expenditure." },
  { field: "costOfEquity", label: "Cost of equity", kind: "percent", decimals: 2, min: 0.03, max: 0.2, what: "The rate the dividend discount discounts at." },
  { field: "dividendGrowth", label: "FFO growth, forecast years", kind: "percent", decimals: 1, min: -0.1, max: 0.15, what: "FFO per share grows at this rate in each forecast year of the dividend discount." },
  { field: "forecastYears", label: "Forecast years", kind: "number", decimals: 0, min: 1, max: 15, what: "Years of explicit dividends before the terminal value." },
  { field: "terminalGrowth", label: "Terminal growth", kind: "percent", decimals: 1, min: -0.02, max: 0.06, what: "FFO growth for ever after the forecast years." },
  { field: "payoutRatio", label: "Dividend payout of FFO", kind: "percent", decimals: 1, min: 0, max: 1.5, what: "Dividends as a share of FFO, held through the dividend discount." },
];

/** Which group of the NAV tab an assumption sits in. */
export const NAV_FIELDS: EditableField[] = ["capRate", "noiGrowth", "recurringCapexShare"];
export const DDM_FIELDS: EditableField[] = ["costOfEquity", "dividendGrowth", "forecastYears", "terminalGrowth", "payoutRatio"];

export type SetField = (field: EditableField, value: number) => void;

const fieldSpec = (field: EditableField): FieldSpec => ASSUMPTION_FIELDS.find((entry) => entry.field === field)!;

/** One assumption as an editable cell, its source the note on its starting value. */
export function inputCell(field: EditableField, settings: ReitSettings, fieldNotes: Record<string, string>, set?: SetField): SheetCell {
  const spec = fieldSpec(field);
  const value = settings[field] as number | null;
  // Terminal growth must stay below the cost of equity, or the dividend discount has no value.
  const max = field === "terminalGrowth" ? Math.min(spec.max, settings.costOfEquity - 0.0025) : spec.max;
  return {
    value: finite(value) ? value : null,
    kind: spec.kind,
    decimals: spec.decimals,
    source: { kind: "input", basis: fieldNotes[field] ?? spec.what },
    min: spec.min,
    max,
    ...(field === "terminalGrowth" ? { rangeNote: `it must stay below the cost of equity, ${percent(settings.costOfEquity, 2)}` } : {}),
    ...(set ? { onEdit: (next: number) => set(field, field === "forecastYears" ? Math.round(next) : next) } : {}),
  };
}

export const ASSUMPTION_COLUMNS: SheetColumn[] = [
  { key: "inUse", label: "In use" },
  { key: "start", label: "Starting value" },
];

/** The assumptions given, in use and at their starting values; each row is marked with its note's number where it has one. */
export function assumptionRows(fields: EditableField[], settings: ReitSettings, defaults: ReitSettings, fieldNotes: Record<string, string>, set?: SetField): { rows: SheetRow[]; notes: { mark: string; text: string }[] } {
  const notes: { mark: string; text: string }[] = [];
  const rows = fields.map((field): SheetRow => {
    const spec = fieldSpec(field);
    const note = fieldNotes[field];
    if (note) notes.push({ mark: String(notes.length + 1), text: note });
    const start = defaults[field] as number | null;
    return {
      key: field,
      label: spec.label,
      ...(note ? { marks: [String(notes.length)] } : {}),
      cells: [
        inputCell(field, settings, fieldNotes, set),
        finite(start)
          ? { value: start, kind: spec.kind, decimals: spec.decimals, source: { kind: "model", formula: `The starting value. ${note ?? spec.what}` } }
          : missingCell(spec.kind, note ?? "No starting value."),
      ],
    };
  });
  return { rows, notes };
}

// ── The NAV build ───────────────────────────────────────────────────────────

/** The NOI the NAV capitalises and the implied cap rate is on: the filed twelve months', or the latest quarter's run rate with its formula. */
export function navNoiCell(results: ReitResults, company: CompanyFinancials): SheetCell {
  const { navNoi, sources } = results;
  if (navNoi.basis === "runRate" && navNoi.source) return filedCell(company, navNoi.source, "millions", navNoi.note);
  return filedCell(company, sources.noi, "millions", "Net operating income is not filed and cannot be derived.");
}

/** From the latest NOI to NAV per share, one column. */
export function navBuildRows(results: ReitResults, company: CompanyFinancials, fieldNotes: Record<string, string>, set?: SetField): SheetRow[] {
  const { valuation, settings, sources, figures, period } = results;
  const nav = valuation.nav;
  const claims = valuation.claims;
  const noiLabel = `Net operating income, ${period?.isLtm ? "last twelve months" : (period?.label ?? "latest period")}`;
  const notFound = valuation.claimsReason ?? nav.reason ?? "Net asset value cannot be found.";
  const note = (id: string) => claims?.notes[id];
  const sharesAndUnits = claims?.sharesAndUnits ?? null;

  const rows: SheetRow[] = [
    { key: "section-properties", label: "The operating properties" },
    { key: "noi", label: noiLabel, cells: [filedCell(company, sources.noi, "millions", "Net operating income is not filed and cannot be derived.")] },
    {
      key: "capitalisedNoi",
      label: results.navNoi.basis === "runRate" ? "In-place NOI, capitalised: the latest quarter's run rate" : "In-place NOI, capitalised",
      cells: [navNoiCell(results, company)],
    },
    { key: "capRate", label: "Cap rate", style: "ratio", cells: [inputCell("capRate", settings, fieldNotes, set)] },
    {
      key: "propertyValue",
      label: "Operating properties at the cap rate",
      style: "total",
      cells: [modelCell(nav.propertyValue, "millions", "(In-place NOI − G&A) ÷ cap rate", tape(term("In-place NOI", m(nav.capitalisedNoi), "millions", "model"), term("Cap rate", settings.capRate, "percent", "input", "÷", 2)), undefined, nav.reason ?? undefined)],
    },
    {
      key: "generalAndAdministrative",
      label: "General and administrative, a year",
      style: "indent",
      cells: [results.navNoi.ga.source ? filedCell(company, results.navNoi.ga.source, "millions", results.navNoi.ga.note) : missingCell("millions", results.navNoi.ga.note)],
    },
    {
      key: "capitalisedGa",
      label: "Less general and administrative at the cap rate",
      cells: [
        modelCell(
          nav.capitalisedGa !== null ? -nav.capitalisedGa : null,
          "millions",
          "− General and administrative ÷ cap rate: the overhead NOI is struck before, capitalised as NOI is",
          tape(term("General and administrative", m(results.navNoi.ga.value ?? 0), "millions", results.navNoi.ga.source?.source.kind === "reported" ? "reported" : "derived"), term("Cap rate", settings.capRate, "percent", "input", "÷", 2)),
          undefined,
          nav.reason ?? undefined,
        ),
      ],
    },

    { key: "section-other-assets", label: "Plus what NOI does not earn, at book" },
    {
      key: "developmentAtCost",
      label: "Development at cost",
      style: "indent",
      cells: [sources.developmentAtCost ? filedCell(company, sources.developmentAtCost, "millions", "") : missingCell("millions", note("developmentAtCost") ?? "Development at cost is not filed apart: none counted.")],
    },
    { key: "cash", label: "Cash", style: "indent", cells: [sources.cash ? filedCell(company, sources.cash, "millions", "") : missingCell("millions", note("cash") ?? "Cash is not filed: none counted.")] },
    {
      key: "otherAssets",
      label: "Other assets",
      style: "indent",
      cells: [
        claims && claims.otherAssets > 0
          ? derivedCell(
              claims.otherAssets,
              "millions",
              note("otherAssets") ?? "Total assets − cash − real estate net of depreciation − goodwill − intangibles",
              tape(
                term("Total assets", m(figures.totalAssets), "millions", "reported"),
                term("Cash", m(figures.cash ?? 0), "millions", "reported", "−"),
                term("Real estate net of depreciation", m(figures.realEstateNet), "millions", "reported", "−"),
                term("Goodwill", m(figures.goodwill ?? 0), "millions", "reported", "−"),
                term("Intangible assets", m(figures.intangibleAssets ?? 0), "millions", "reported", "−"),
                ...(figures.incomeInvestments ? [term("Lease, loan and timber investments", m(figures.incomeInvestments), "millions", "reported", "−")] : []),
              ),
            )
          : missingCell("millions", note("otherAssets") ?? notFound),
      ],
    },
    {
      key: "grossAssetValue",
      label: "Gross asset value",
      style: "total",
      cells: [modelCell(nav.grossAssetValue, "millions", "Operating properties + development + cash + other assets", undefined, undefined, nav.reason ?? notFound)],
    },

    { key: "section-claims", label: "Less what ranks ahead of the common" },
    { key: "debt", label: "Debt at book", style: "indent", cells: [filedCell(company, sources.totalDebt, "millions", valuation.claimsReason ?? "Debt is not filed.", { negate: true })] },
    {
      key: "otherLiabilities",
      label: "Other liabilities",
      style: "indent",
      cells: [
        claims && claims.otherLiabilities > 0
          ? derivedCell(-claims.otherLiabilities, "millions", `${note("otherLiabilities") ?? "Total liabilities − debt"}, taken off`, tape(term("Total liabilities", m(figures.totalLiabilities), "millions", "reported"), term("Debt", m(figures.totalDebt), "millions", "reported", "−")))
          : missingCell("millions", note("otherLiabilities") ?? notFound),
      ],
    },
    {
      key: "preferred",
      label: "Preferred at liquidation value",
      style: "indent",
      cells: [sources.preferred && sources.preferred.value !== 0 ? filedCell(company, sources.preferred, "millions", "", { negate: true }) : missingCell("millions", "No preferred is filed: none taken off.")],
    },
    {
      key: "otherNoncontrolling",
      label: "Other noncontrolling interests",
      style: "indent",
      cells: [
        claims && claims.otherNoncontrolling > 0
          ? derivedCell(-claims.otherNoncontrolling, "millions", `${note("otherNoncontrolling") ?? "Noncontrolling interests less the operating partnership's units"}, taken off`)
          : missingCell("millions", "No noncontrolling interests besides the operating partnership's units: none taken off."),
      ],
    },
    {
      key: "netAssetValue",
      label: "Net asset value",
      style: "total",
      cells: [
        modelCell(
          nav.netAssetValue,
          "millions",
          "Gross asset value − debt − other liabilities − preferred − other noncontrolling interests",
          claims ? tape(term("Gross asset value", m(nav.grossAssetValue), "millions", "model"), term("Debt and other claims", m(claims.debt + claims.otherLiabilities + claims.preferred + claims.otherNoncontrolling), "millions", "derived", "−")) : undefined,
          undefined,
          nav.reason ?? notFound,
        ),
      ],
    },

    { key: "section-per-share", label: "Per share and unit" },
    { key: "shares", label: "Shares outstanding, millions", style: "indent", cells: [filedCell(company, sources.shares, "shares", "No share count is filed.")] },
    {
      key: "partnershipUnits",
      label: "Operating partnership units held by others, millions",
      style: "indent",
      cells: [sources.partnershipUnits ? filedCell(company, sources.partnershipUnits, "shares", "") : missingCell("shares", "No operating partnership units held by others are filed: shares alone.")],
    },
    {
      key: "sharesAndUnits",
      label: "Shares and units, millions",
      cells: [derivedCell(sharesAndUnits, "shares", "Shares outstanding + operating partnership units held by others", tape(term("Shares", m(figures.shares), "shares", "reported"), term("Units", m(figures.partnershipUnits ?? 0), "shares", "reported", "+")))],
    },
    {
      key: "navPerShare",
      label: "Net asset value per share and unit",
      style: "total",
      cells: [modelCell(nav.perShare, "perShare", "Net asset value ÷ shares and units", tape(term("Net asset value", m(nav.netAssetValue), "millions", "model"), term("Shares and units, millions", m(sharesAndUnits), "shares", "derived", "÷")), undefined, nav.reason ?? notFound)],
    },
  ];
  return rows;
}

// ── The result against the price ────────────────────────────────────────────

export function navResultRows(results: ReitResults, quote: { price: number; source: string; asOf: string } | null): SheetRow[] {
  const { valuation, settings } = results;
  const nav = valuation.nav.perShare;
  const price = results.price;
  const priceCell: SheetCell = quote && price !== null ? { value: price, kind: "perShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } } : missingCell("perShare", "No share price is available.");
  const reason = valuation.nav.reason ?? "Net asset value cannot be found.";
  return [
    {
      key: "navPerShare",
      label: "Net asset value per share and unit",
      style: "total",
      cells: [modelCell(nav, "perShare", `In-place NOI at a ${percent(settings.capRate, 2)} cap rate, plus other assets, less what ranks ahead of the common, ÷ shares and units`, undefined, undefined, reason)],
    },
    {
      key: "navLow",
      label: `At a ${percent(settings.capRate + 0.005, 2)} cap rate`,
      style: "indent",
      cells: [modelCell(valuation.navRange.low, "perShare", `NAV per share at the cap rate 50 basis points higher, ${percent(settings.capRate + 0.005, 2)}`, undefined, undefined, reason)],
    },
    {
      key: "navHigh",
      label: `At a ${percent(settings.capRate - 0.005, 2)} cap rate`,
      style: "indent",
      cells: [modelCell(valuation.navRange.high, "perShare", `NAV per share at the cap rate 50 basis points lower, ${percent(settings.capRate - 0.005, 2)}`, undefined, undefined, reason)],
    },
    { key: "price", label: "Share price", cells: [priceCell] },
    {
      key: "priceToNav",
      label: "Price ÷ NAV",
      style: "ratio",
      cells: [modelCell(finite(nav) && nav > 0 && price !== null ? price / nav : null, "multiple", "Share price ÷ NAV per share and unit", tape(term("Share price", price, "perShare", "market"), term("NAV per share", nav, "perShare", "model", "÷")), 2)],
    },
    {
      key: "impliedCapRate",
      label: "Cap rate the price implies",
      style: "ratio",
      cells: [modelCell(valuation.impliedCapRate, "percent", "(In-place NOI − G&A) ÷ (market value of shares and units − everything but the operating properties, net). See the Cap rate tab.", undefined, 2, "The price leaves nothing for the operating properties, or there is no price or NOI.")],
    },
  ];
}

// ── The FFO dividend discount ───────────────────────────────────────────────

export function ddmColumns(results: ReitResults): SheetColumn[] {
  return [...results.valuation.dividendDiscount.years.map((year) => ({ key: `y${year.year}`, label: `Year ${year.year}`, projected: true })), { key: "terminal", label: "Terminal", projected: true }];
}

/** The dividend discount's columns on a phone: the first and last forecast years and the terminal value. */
export function phoneDdmKeys(results: ReitResults): string[] {
  const years = results.valuation.dividendDiscount.years;
  if (years.length === 0) return ["terminal"];
  return [...new Set([`y${years[0]!.year}`, `y${years.at(-1)!.year}`]), "terminal"];
}

/** A table cut to some of its columns, in their order, the rows' cells with them. */
export function withColumns(columns: SheetColumn[], rows: SheetRow[], keys: string[]): { columns: SheetColumn[]; rows: SheetRow[] } {
  const keep = columns.map((column, i) => (keys.includes(column.key) ? i : -1)).filter((i) => i >= 0);
  return { columns: keep.map((i) => columns[i]!), rows: rows.map((row) => (row.cells ? { ...row, cells: keep.map((i) => row.cells![i] ?? null) } : row)) };
}

export function ddmRows(results: ReitResults): SheetRow[] {
  const ddm = results.valuation.dividendDiscount;
  const { settings, valuation } = results;
  const payout = valuation.payout.used;
  const years = ddm.years;
  const none = (kind: "perShare" | "number") => missingCell(kind, "Not a forecast year: see the terminal value.");
  return [
    {
      key: "ffoPerShare",
      label: "FFO per share and unit",
      cells: [
        ...years.map((year) => modelCell(year.ffoPerShare, "perShare", `FFO per share a year before × (1 + ${percent(settings.dividendGrowth)})`)),
        modelCell(finite(ddm.terminalDividend) && finite(payout) && payout > 0 ? ddm.terminalDividend / payout : null, "perShare", `The last forecast year's FFO per share × (1 + terminal growth ${percent(settings.terminalGrowth)})`),
      ],
    },
    {
      key: "dividend",
      label: "Dividend per share",
      cells: [
        ...years.map((year) => modelCell(year.dividend, "perShare", `FFO per share × payout ${percent(payout)}`, tape(term("FFO per share", year.ffoPerShare, "perShare", "model"), term("Payout", payout, "percent", "input", "×")))),
        modelCell(ddm.terminalDividend, "perShare", "The dividend a year after the last forecast year"),
      ],
    },
    {
      key: "discountFactor",
      label: "Discount factor",
      style: "ratio",
      cells: [...years.map((year) => modelCell(year.discountFactor, "number", `1 ÷ (1 + cost of equity ${percent(settings.costOfEquity, 2)}) ^ ${year.year}`, undefined, 3)), none("number")],
    },
    {
      key: "terminalValue",
      label: "Terminal value",
      cells: [
        ...years.map(() => none("perShare")),
        modelCell(ddm.terminalValue, "perShare", "Terminal dividend ÷ (cost of equity − terminal growth)", tape(term("Terminal dividend", ddm.terminalDividend, "perShare", "model"), term("Cost of equity − terminal growth", settings.costOfEquity - settings.terminalGrowth, "percent", "input", "÷", 2))),
      ],
    },
    {
      key: "presentValue",
      label: "Present value",
      style: "total",
      cells: [
        ...years.map((year) => modelCell(year.presentValue, "perShare", "Dividend × discount factor", tape(term("Dividend", year.dividend, "perShare", "model"), term("Discount factor", year.discountFactor, "number", "model", "×", 3)))),
        modelCell(ddm.presentValueOfTerminal, "perShare", `Terminal value ÷ (1 + cost of equity) ^ ${settings.forecastYears}`),
      ],
    },
  ];
}

export function ddmSummaryRows(results: ReitResults): SheetRow[] {
  const ddm = results.valuation.dividendDiscount;
  const reason = ddm.reason ?? "The dividend discount cannot be computed.";
  const dividends = ddm.ok ? ddm.years.reduce((sum, year) => sum + year.presentValue, 0) : null;
  const nav = results.valuation.nav.perShare;
  return [
    { key: "dividends", label: "Present value of the forecast dividends", cells: [modelCell(dividends, "perShare", "Sum of each forecast year's present value", undefined, undefined, reason)] },
    { key: "terminal", label: "Present value of the terminal value", cells: [modelCell(ddm.presentValueOfTerminal, "perShare", "Terminal value, discounted", undefined, undefined, reason)] },
    {
      key: "perShare",
      label: "FFO dividend discount, per share",
      style: "total",
      cells: [modelCell(ddm.perShare, "perShare", "Forecast dividends + terminal value, discounted", tape(term("Forecast dividends", dividends, "perShare", "model"), term("Terminal value", ddm.presentValueOfTerminal, "perShare", "model", "+")), undefined, reason)],
    },
    {
      key: "againstNav",
      label: "Against net asset value",
      style: "ratio",
      cells: [modelCell(finite(ddm.perShare) && finite(nav) && nav > 0 ? ddm.perShare / nav - 1 : null, "percent", "Dividend discount ÷ NAV per share − 1", undefined, 1, "The dividend discount or NAV cannot be found.")],
    },
  ];
}

// ── NAV by cap rate, and by NOI growth ──────────────────────────────────────

export function capRateColumns(capRates: number[], assumed: number): SheetColumn[] {
  return capRates.map((capRate) => ({ key: `c${Math.round(capRate * 10000)}`, label: percent(capRate, 2), base: Math.abs(capRate - assumed) < 1e-9 }));
}

/** NAV per share at each cap rate ±50bp, and the price against it. */
export function capRateStripRows(results: ReitResults): SheetRow[] {
  const { byCapRate } = results.valuation.capRate;
  const price = results.price;
  const assumed = results.settings.capRate;
  return [
    {
      key: "navPerShare",
      label: "NAV per share and unit",
      style: "total",
      cells: byCapRate.map((point) => ({
        ...modelCell(point.perShare, "perShare", `NAV per share at a ${percent(point.capRate, 2)} cap rate on in-place NOI, the rest unchanged`, undefined, undefined, results.valuation.nav.reason ?? undefined),
        base: Math.abs(point.capRate - assumed) < 1e-9,
      })),
    },
    {
      key: "priceToNav",
      label: "Price ÷ NAV",
      style: "ratio",
      cells: byCapRate.map((point) => modelCell(price !== null && finite(point.perShare) && point.perShare > 0 ? price / point.perShare : null, "multiple", `Share price ÷ NAV per share at a ${percent(point.capRate, 2)} cap rate`, undefined, 2, "No share price, or NAV is not positive.")),
    },
  ];
}

/** NAV per share by the NOI capitalised (rows: in-place, and a year's growth either side) and cap rate (columns), the assumptions in use at the centre. */
export function gridRows(grid: NavGrid, settings: Pick<ReitSettings, "capRate" | "noiGrowth">, reason: string | null): SheetRow[] {
  return grid.growths.map((growth, i) => ({
    key: `g${Math.round(growth * 10000)}`,
    label: Math.abs(growth) < 1e-9 ? "In-place NOI" : `In-place NOI ${growth > 0 ? "+" : "−"}${percent(Math.abs(growth))}`,
    style: Math.abs(growth) < 1e-9 ? "total" : undefined,
    cells: grid.capRates.map((capRate, j) => ({
      ...modelCell(
        grid.perShare[i]?.[j] ?? null,
        "perShare",
        `NAV per share at a ${percent(capRate, 2)} cap rate on in-place NOI${Math.abs(growth) < 1e-9 ? "" : ` ${growth > 0 ? "raised" : "lowered"} by ${percent(Math.abs(growth))}`}, the rest unchanged`,
        undefined,
        undefined,
        reason ?? undefined,
      ),
      base: Math.abs(capRate - settings.capRate) < 1e-9 && Math.abs(growth) < 1e-9,
    })),
  }));
}

// ── The cap rate the price implies ──────────────────────────────────────────

export function impliedCapRateRows(results: ReitResults, quote: { price: number; source: string; asOf: string } | null, company: CompanyFinancials): SheetRow[] {
  const { valuation, settings } = results;
  const claims = valuation.claims;
  const count = claims?.sharesAndUnits ?? null;
  const price = results.price;
  const marketValue = price !== null && count !== null ? price * count : null;
  const other = claims ? netOtherClaims(claims) : null;
  const propertyValue = marketValue !== null && other !== null ? marketValue - other : null;
  const implied = valuation.impliedCapRate;
  const noPrice = "No share price is available.";
  return [
    { key: "price", label: "Share price", cells: [quote && price !== null ? { value: price, kind: "perShare", source: { kind: "market", source: quote.source, asOf: quote.asOf } } : missingCell("perShare", noPrice)] },
    {
      key: "marketValue",
      label: "Market value of the shares and units",
      cells: [modelCell(marketValue, "millions", "Share price × (shares + operating partnership units)", tape(term("Share price", price, "perShare", "market"), term("Shares and units, millions", m(count), "shares", "derived", "×")), undefined, valuation.claimsReason ?? noPrice)],
    },
    {
      key: "netClaims",
      label: "Plus debt and other claims, less other assets",
      style: "indent",
      cells: [
        modelCell(
          other !== null ? -other : null,
          "millions",
          "Debt + other liabilities + preferred + other noncontrolling interests − development − cash − other assets: everything but the operating properties, as in the NAV build",
          undefined,
          undefined,
          valuation.claimsReason ?? undefined,
        ),
      ],
    },
    {
      key: "propertyValue",
      label: "What the price pays for the operating properties",
      style: "total",
      cells: [modelCell(propertyValue, "millions", "Market value of the shares and units + debt and other claims, less other assets", tape(term("Market value", m(marketValue), "millions", "model"), term("Debt and other claims, net", m(other !== null ? -other : null), "millions", "derived", "+")), undefined, valuation.claimsReason ?? noPrice)],
    },
    { key: "noi", label: results.navNoi.basis === "runRate" ? "In-place NOI, the latest quarter's run rate" : "In-place NOI", cells: [navNoiCell(results, company)] },
    {
      key: "ga",
      label: "Less general and administrative, a year",
      style: "indent",
      cells: [results.navNoi.ga.source ? filedCell(company, results.navNoi.ga.source, "millions", results.navNoi.ga.note) : missingCell("millions", results.navNoi.ga.note)],
    },
    {
      key: "implied",
      label: "Cap rate the price implies",
      style: "total",
      cells: [
        modelCell(
          implied,
          "percent",
          "(In-place NOI − general and administrative) ÷ what the price pays for the operating properties: the cap rate at which the NAV, G&A capitalised and taken off, is the price",
          tape(
            term("In-place NOI", m(results.navNoi.value), "millions", results.navNoi.basis === "runRate" ? "derived" : "reported"),
            term("General and administrative", m(results.navNoi.ga.value ?? 0), "millions", results.navNoi.ga.source?.source.kind === "reported" ? "reported" : "derived", "−"),
            term("Operating properties at the price", m(propertyValue), "millions", "model", "÷"),
          ),
          2,
          "The price leaves nothing for the operating properties once the debt and other claims are paid, or there is no price or NOI.",
        ),
      ],
    },
    { key: "assumed", label: "Cap rate assumed for the NAV", style: "ratio", cells: [{ value: settings.capRate, kind: "percent", decimals: 2, source: { kind: "input", basis: "Set on the Net asset value tab." } }] },
    ...familyRows(results),
    {
      key: "spread",
      label: "Assumed less implied, basis points, both on in-place NOI",
      style: "ratio",
      cells: [modelCell(finite(implied) ? (settings.capRate - implied) * 10000 : null, "number", "(Cap rate assumed − cap rate implied) × 10,000. Above zero, the NAV values the properties below what the price pays.", undefined, 0, "There is no implied cap rate.")],
    },
  ];
}

/**
 * Beside the starting cap rate, not used: the peers' median (the company left out, the default), the median with the
 * company in, and the company's own implied cap rate, all on the saved peer figures.
 */
function familyRows(results: ReitResults): SheetRow[] {
  const { capRateStart: start } = results;
  const family = start.family;
  const ticker = results.ticker.toUpperCase();
  const fromPeers = start.basis !== "convention";
  return [
    {
      key: "familyLeftOut",
      label: `Peers' median, ${ticker} left out (the default's start)`,
      style: "indent",
      cells: [
        fromPeers
          ? { value: start.capRate, kind: "percent", decimals: 2, source: { kind: "model", formula: `Median implied cap rate of the ${family.peers} peers the default is taken from, ${ticker} left out so its own price does not set its value` } }
          : missingCell("percent", "Too few peers of the type have an implied cap rate: the default is the type's convention."),
      ],
    },
    {
      key: "familyWithCompany",
      label: `Median with ${ticker} in, not used`,
      style: "indent",
      cells: [modelCell(family.withCompany, "percent", `Median implied cap rate of the same ${family.peers} peers and ${ticker}. ${SAME_TYPE_CAP_RATES_DIFFER}`, undefined, 2, family.note)],
    },
    {
      key: "familyOwn",
      label: `${ticker}'s own implied cap rate, as the peers' are worked out`,
      style: "indent",
      cells: [modelCell(family.own, "percent", `${ticker}'s implied cap rate worked out as each peer's is (on in-place NOI, at the price in use), the basis the peers' are on`, undefined, 2, family.note)],
    },
  ];
}

// ── Leverage and the debt ladder ────────────────────────────────────────────

export function leverageRows(results: ReitResults, company: CompanyFinancials): SheetRow[] {
  const { sources, figures } = results;
  const lev = results.valuation.capRate.leverage;
  return [
    { key: "debt", label: "Total debt", cells: [filedCell(company, sources.totalDebt, "millions", "Debt is not filed.")] },
    { key: "cash", label: "Less cash", style: "indent", cells: [filedCell(company, sources.cash, "millions", "Cash is not filed: none counted.", { negate: true })] },
    { key: "netDebt", label: "Net debt", style: "total", cells: [derivedCell(lev.netDebt, "millions", "Debt − cash", tape(term("Debt", m(lev.debt), "millions", "reported"), term("Cash", m(figures.cash ?? 0), "millions", "reported", "−")))] },
    { key: "ebitda", label: "EBITDA for real estate", cells: [filedCell(company, sources.ebitda, "millions", "EBITDA cannot be found.")] },
    {
      key: "netDebtToEbitda",
      label: "Net debt ÷ EBITDA",
      style: "ratio",
      cells: [derivedCell(lev.netDebtToEbitda, "multiple", "Net debt ÷ EBITDA for real estate", tape(term("Net debt", m(lev.netDebt), "millions", "derived"), term("EBITDA", m(lev.ebitda), "millions", "derived", "÷")), 1, "EBITDA is not positive or debt is not filed.")],
    },
    { key: "totalAssets", label: "Total assets", cells: [filedCell(company, sources.totalAssets, "millions", "Total assets are not filed.")] },
    { key: "accumulatedDepreciation", label: "Plus accumulated depreciation", style: "indent", cells: [filedCell(company, sources.accumulatedDepreciation, "millions", "Accumulated depreciation is not filed: none added back.")] },
    { key: "grossAssets", label: "Gross assets", style: "total", cells: [derivedCell(lev.grossAssets, "millions", "Total assets + accumulated depreciation (assets before depreciation, as REITs and their lenders measure them)", tape(term("Total assets", m(figures.totalAssets), "millions", "reported"), term("Accumulated depreciation", m(figures.accumulatedDepreciation ?? 0), "millions", "reported", "+")))] },
    {
      key: "debtToGrossAssets",
      label: "Debt ÷ gross assets",
      style: "ratio",
      cells: [derivedCell(lev.debtToGrossAssets, "percent", "Debt ÷ gross assets", tape(term("Debt", m(lev.debt), "millions", "reported"), term("Gross assets", m(lev.grossAssets), "millions", "derived", "÷")))],
    },
    { key: "interestExpense", label: "Interest expense", cells: [filedCell(company, sources.interestExpense, "millions", "Interest expense is not filed.")] },
    {
      key: "interestCover",
      label: "EBITDA ÷ interest",
      style: "ratio",
      cells: [derivedCell(lev.interestCover, "multiple", "EBITDA for real estate ÷ interest expense", tape(term("EBITDA", m(lev.ebitda), "millions", "derived"), term("Interest expense", m(finite(figures.interestExpense) ? Math.abs(figures.interestExpense) : null), "millions", "reported", "÷")), 1, "Interest expense is not filed or EBITDA is not positive.")],
    },
  ];
}

export const LADDER_COLUMNS: SheetColumn[] = [
  { key: "amount", label: "Principal" },
  { key: "share", label: "Share" },
];

/**
 * The debt falling due by rung, as the filing states it: each rung labelled by the years it covers (the rest of the
 * current year, a calendar or fiscal year, twelve months to a date, or after the last). Where the rungs do not add up
 * to the filing's debt, the amounts stand with no share and no "due within two years", and the reason is in the cells.
 */
export function ladderRows(results: ReitResults, company: CompanyFinancials): SheetRow[] {
  const ladder = results.valuation.capRate.maturities;
  const filed = results.ladder;
  const noTable = "The debt note's maturity table is not tagged for this period.";
  const incomplete = ladder.ok && !ladder.complete ? `Not shown: ${filed.note ?? "the rungs do not add up to the filing's debt."}` : noTable;
  const from = filed.form && filed.accession ? ` (${filed.form} ${filed.accession}${filed.date ? `, at ${filed.date}` : ""})` : "";
  const rungs: SheetRow[] = ladder.rungs.map((rung) => ({
    key: rung.id,
    label: rung.label,
    cells: [filedCell(company, filed.sources[rung.id], "millions", noTable), derivedCell(rung.share, "percent", "This rung's principal ÷ all principal in the ladder", undefined, 1, incomplete)],
  }));
  return [
    ...rungs,
    { key: "total", label: "Principal in the ladder", style: "total", cells: [derivedCell(ladder.total, "millions", `Sum of the rungs the filing states${from}`, undefined, undefined, noTable), null] },
    {
      key: "debtAtBook",
      label: "Debt at book, beside it",
      style: "ratio",
      cells: [filedCell(company, results.sources.totalDebt, "millions", "Debt is not filed."), null],
    },
    {
      key: "dueWithinTwoYears",
      label: filed.withinTwoYearsTo ? `Due by ${filed.withinTwoYearsTo}, within two years` : "Due within two years",
      style: "ratio",
      cells: [null, derivedCell(ladder.dueWithinTwoYears, "percent", `Principal in the rungs ending by ${filed.withinTwoYearsTo ?? "two years on"} ÷ all principal in the ladder`, undefined, 1, incomplete)],
    },
  ];
}


// ── EV/EBITDA, where it leads ───────────────────────────────────────────────

export function evGridColumns(grid: EvGrid): SheetColumn[] {
  return grid.multiples.map((multiple, j) => ({ key: `m${j}`, label: `${multiple.toFixed(1)}x`, base: Math.abs(multiple - grid.median) < 1e-9 }));
}

/** Value per share and unit across a turn or two of EV/EBITDA either side of the peers' median, and EBITDA ±5%. */
export function evGridRows(grid: EvGrid, ebitda: number): SheetRow[] {
  return grid.ebitdaChanges.map((change, i) => ({
    key: `e${Math.round(change * 100)}`,
    label: Math.abs(change) < 1e-9 ? "EBITDA for real estate" : `EBITDA ${change > 0 ? "+" : "−"}${percent(Math.abs(change), 0)}`,
    style: Math.abs(change) < 1e-9 ? "total" : undefined,
    cells: grid.multiples.map((multiple, j) => ({
      ...modelCell(
        grid.perShare[i]?.[j] ?? null,
        "perShare",
        `(${multiple.toFixed(1)}x × EBITDA ${millions((ebitda * (1 + change)) / MILLION)} million − debt, preferred and other claims net of cash) ÷ shares and units`,
      ),
      base: Math.abs(multiple - grid.median) < 1e-9 && Math.abs(change) < 1e-9,
    })),
  }));
}
