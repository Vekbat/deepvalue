// =============================================================================
// NET ASSET VALUE
// The properties at a capitalisation rate on in-place NOI, plus what the
// REIT owns besides them at book, less what ranks ahead of the common, per
// share and operating partnership unit (runbook section 9, "REITs"). The cap
// rate and the NOI it is applied to are on one basis: peers' implied cap rates
// are taken on their in-place NOI, so the NAV capitalises in-place NOI too
// (the last twelve months', or a run rate where the REIT spec says so). Pure.
//
//   NAV = in-place NOI ÷ cap rate
//       − general and administrative ÷ cap rate (the overhead NOI is struck before)
//       + development at cost + cash + other assets at book
//       − debt at book − other liabilities − preferred at liquidation value
//       − noncontrolling interests other than the operating partnership's units
//   per share = NAV ÷ (shares + units)
//
// Other assets are total assets less cash, the real estate net of
// depreciation at the balance date, goodwill, intangibles and the lease, loan and timber
// investments whose income is in NOI: what NOI does not already earn
// (joint-venture stakes, receivables, other notes). Development is taken to sit inside
// real estate at cost and is added back at cost. The units are counted in the
// denominator, so their book value is not also taken off.
// =============================================================================

import { sharesAndUnits } from "./ffo";
import { finite, type BridgeLine, type ReitFigures } from "./types";

/** What the NAV adds to and takes from the value of the operating properties: everything but the cap rate and NOI. */
export interface NavClaims {
  developmentAtCost: number;
  cash: number;
  otherAssets: number;
  debt: number;
  otherLiabilities: number;
  preferred: number;
  otherNoncontrolling: number;
  /** Shares plus units, the denominator. */
  sharesAndUnits: number;
  /** How each figure that is not read straight from the filings was found. */
  notes: Record<string, string>;
}

/** The claims from the balance sheet; null (with the reason) without a share count or debt. */
export function navClaims(figures: ReitFigures): { claims: NavClaims | null; reason: string | null } {
  const count = sharesAndUnits(figures.shares, figures.partnershipUnits);
  if (count === null) return { claims: null, reason: "No share count is filed." };
  if (!finite(figures.totalDebt)) return { claims: null, reason: "Total debt is not filed." };
  const notes: Record<string, string> = {};
  const cash = figures.cash ?? 0;
  if (!finite(figures.cash)) notes.cash = "Cash is not filed: none counted.";
  const development = figures.developmentAtCost ?? 0;
  if (!finite(figures.developmentAtCost)) notes.developmentAtCost = "Development at cost is not filed apart: what there is stays in other assets or in NOI.";

  let otherAssets = 0;
  // Net real estate at the balance date only: a cost of one date less the depreciation of another is not net real estate.
  const netRealEstate = finite(figures.realEstateNet) ? figures.realEstateNet : null;
  if (finite(figures.totalAssets) && netRealEstate !== null) {
    const investments = finite(figures.incomeInvestments) ? figures.incomeInvestments : 0;
    otherAssets = Math.max(0, figures.totalAssets - cash - netRealEstate - (figures.goodwill ?? 0) - (figures.intangibleAssets ?? 0) - investments);
    notes.otherAssets =
      investments !== 0
        ? "Total assets − cash − real estate net of depreciation − goodwill − intangibles − the lease, loan and timber investments whose income is in NOI, at book"
        : "Total assets − cash − real estate net of depreciation − goodwill − intangibles, at book";
  } else {
    notes.otherAssets = "Real estate net of depreciation at the balance date is not filed (nor a cost and depreciation of one date), so the assets besides the properties cannot be told apart: none counted.";
  }

  let otherLiabilities = 0;
  if (finite(figures.totalLiabilities)) {
    otherLiabilities = Math.max(0, figures.totalLiabilities - figures.totalDebt);
    notes.otherLiabilities = "Total liabilities − debt, at book";
  } else {
    notes.otherLiabilities = "Total liabilities are not filed: none counted beside the debt.";
  }

  // The operating partnership's units are in the denominator; the rest of the noncontrolling interests (partners in
  // consolidated ventures, redeemable interests) are claims on the assets and come off at book.
  const units = finite(figures.partnershipUnits) && figures.partnershipUnits > 0 ? figures.partnershipUnits : 0;
  let unitsAtBook = finite(figures.partnershipInterest) ? figures.partnershipInterest : 0;
  if (units > 0 && !finite(figures.partnershipInterest) && finite(figures.commonEquity) && finite(figures.shares) && figures.shares > 0) {
    unitsAtBook = (figures.commonEquity * units) / figures.shares;
    notes.otherNoncontrolling = "The units' book value is not filed: taken as their share of common equity, pro rata to the shares";
  }
  const allNoncontrolling = (figures.noncontrollingInterests ?? 0) + (figures.temporaryEquity ?? 0);
  const otherNoncontrolling = Math.max(0, allNoncontrolling - unitsAtBook);
  notes.otherNoncontrolling ??= "Noncontrolling interests and temporary equity, less the operating partnership's units held by others, at book";

  return {
    claims: {
      developmentAtCost: development,
      cash,
      otherAssets,
      debt: figures.totalDebt,
      otherLiabilities,
      preferred: figures.preferred ?? 0,
      otherNoncontrolling,
      sharesAndUnits: count,
      notes,
    },
    reason: null,
  };
}

/** Everything but the operating properties, net: positive when the REIT owns more besides them than it owes. */
export const netOtherClaims = (claims: NavClaims): number =>
  claims.developmentAtCost + claims.cash + claims.otherAssets - claims.debt - claims.otherLiabilities - claims.preferred - claims.otherNoncontrolling;

export interface NavResult {
  ok: boolean;
  reason: string | null;
  /** The NOI capitalised: in-place NOI, or it changed by the grid's row. */
  capitalisedNoi: number | null;
  /** The operating properties: the NOI capitalised ÷ cap rate. */
  propertyValue: number | null;
  /** General and administrative ÷ cap rate: what the overhead NOI is struck before costs, capitalised as NOI is. */
  capitalisedGa: number | null;
  /** Property value plus development, cash and other assets. */
  grossAssetValue: number | null;
  netAssetValue: number | null;
  perShare: number | null;
  /** From the property value to NAV, in order; sums to netAssetValue. */
  bridge: BridgeLine[];
}

const failed = (reason: string): NavResult => ({ ok: false, reason, capitalisedNoi: null, propertyValue: null, capitalisedGa: null, grossAssetValue: null, netAssetValue: null, perShare: null, bridge: [] });

/**
 * NAV at a cap rate on in-place NOI, less general and administrative expense capitalised at the same rate; `noiChange`
 * moves the NOI capitalised (the grid's rows), 0 for the NAV itself. `ga` is the year's G&A (positive), 0 where none.
 */
export function netAssetValue(noi: number | null, claims: NavClaims | null, capRate: number, noiChange = 0, ga = 0): NavResult {
  if (!claims) return failed("The balance sheet does not give the claims on the properties.");
  if (!finite(noi)) return failed("Net operating income is not filed and cannot be derived.");
  if (noi <= 0) return failed("Net operating income is not positive.");
  if (!(capRate > 0)) return failed("The cap rate must be above zero.");
  const capitalisedNoi = noi * (1 + noiChange);
  const propertyValue = capitalisedNoi / capRate;
  const capitalisedGa = (finite(ga) ? ga : 0) / capRate;
  const bridge: BridgeLine[] = [
    { id: "propertyValue", label: "Operating properties: in-place NOI ÷ cap rate", amount: propertyValue },
    { id: "capitalisedGa", label: "General and administrative ÷ cap rate", amount: -capitalisedGa },
    { id: "developmentAtCost", label: "Development at cost", amount: claims.developmentAtCost },
    { id: "cash", label: "Cash", amount: claims.cash },
    { id: "otherAssets", label: "Other assets at book", amount: claims.otherAssets },
    { id: "debt", label: "Debt at book", amount: -claims.debt },
    { id: "otherLiabilities", label: "Other liabilities", amount: -claims.otherLiabilities },
    { id: "preferred", label: "Preferred at liquidation value", amount: -claims.preferred },
    { id: "otherNoncontrolling", label: "Other noncontrolling interests", amount: -claims.otherNoncontrolling },
  ];
  const grossAssetValue = propertyValue + claims.developmentAtCost + claims.cash + claims.otherAssets;
  const nav = propertyValue - capitalisedGa + netOtherClaims(claims);
  return { ok: true, reason: null, capitalisedNoi, propertyValue, capitalisedGa, grossAssetValue, netAssetValue: nav, perShare: nav / claims.sharesAndUnits, bridge };
}

/**
 * The cap rate the price implies on in-place NOI (the NOI the NAV capitalises), on the NAV's own terms: the rate at
 * which NAV equals the price, (NOI − G&A) ÷ (market value of the shares and units − everything but the operating
 * properties, net). With no G&A it is NOI ÷ what the price pays for the properties. Null when the price leaves nothing
 * for the properties, or G&A takes all of NOI.
 */
export function impliedCapRate(noi: number | null, claims: NavClaims | null, price: number | null, ga = 0): number | null {
  if (!claims || !finite(noi) || noi <= 0 || !finite(price) || price <= 0) return null;
  const propertyValue = price * claims.sharesAndUnits - netOtherClaims(claims);
  const earned = noi - (finite(ga) ? ga : 0);
  return propertyValue > 0 && earned > 0 ? earned / propertyValue : null;
}

export interface NavGrid {
  capRates: number[];
  /** The NOI capitalised against in-place: a year's NOI growth either side of it, and in-place (0) between. */
  growths: number[];
  /** perShare[i][j]: NAV per share at in-place NOI changed by growths[i], and capRates[j]. */
  perShare: (number | null)[][];
}

/** Steps either side of a centre: centre − n·step … centre + n·step. */
export const stepsAround = (centre: number, step: number, n: number): number[] => Array.from({ length: 2 * n + 1 }, (_, i) => centre + (i - n) * step);

/** NAV per share across cap rates (columns) and the NOI capitalised against in-place (rows). */
export function navGrid(noi: number | null, claims: NavClaims | null, capRates: number[], growths: number[], ga = 0): NavGrid {
  return {
    capRates,
    growths,
    perShare: growths.map((growth) => capRates.map((capRate) => (capRate > 0 ? netAssetValue(noi, claims, capRate, growth, ga).perShare : null))),
  };
}
