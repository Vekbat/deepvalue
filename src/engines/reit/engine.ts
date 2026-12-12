// =============================================================================
// REIT VALUATION
// Everything the REIT pages show, from one period's figures and the settings:
// FFO and AFFO with their bridges, net asset value and the cap rate the price
// implies, the FFO dividend discount, P/FFO, P/AFFO, EV/EBITDA, P/NAV and the
// dividend yield against peers and deals, and the Cap rate tab's grids,
// leverage and debt ladder. Pure: no clock, no network, no I/O.
// =============================================================================

import { leverage, maturityLadder, type DebtLadder, type Leverage, type MaturityLadder } from "./balance";
import { dividendDiscount, type DividendDiscountResult } from "./dividendDiscount";
import { adjustedFundsFromOperations, fundsFromOperations, perShareAndUnit, type AffoResult, type FfoResult } from "./ffo";
import { impliedCapRate, navClaims, navGrid, netAssetValue, stepsAround, type NavClaims, type NavGrid, type NavResult } from "./nav";
import { capRateRange, enterpriseRange, peerRange, yieldRange, type PeerRange } from "./relative";
import { finite, type ReitFigures } from "./types";

/**
 * The Cap rate tab's grid: cap rates 25 basis points apart, two steps either side (±50bp); rows the NOI capitalised,
 * in-place and a year's NOI growth either side of it (at least a point).
 */
export const CAP_RATE_STEP = 0.0025;
export const CAP_RATE_STEPS = 2;
export const GROWTH_STEP = 0.01;
export const GROWTH_STEPS = 1;

/** The grid's rows: in-place NOI (0), and in-place moved by a year's growth either way (at least GROWTH_STEP), ascending. */
export function gridChanges(noiGrowth: number): number[] {
  const step = Math.max(Math.abs(noiGrowth), GROWTH_STEP);
  return [-step, 0, step];
}
/** The NAV's range on the football field: the cap rate 50 basis points either side. */
export const NAV_RANGE_STEP = 0.005;

export interface ReitAssumptions {
  /** Applied to in-place NOI, the basis the peers' implied cap rates are on. */
  capRate: number;
  /** A year's NOI growth: the Cap rate grid's rows either side of in-place NOI; the dividend discount's FFO growth starts from it. */
  noiGrowth: number;
  /** Recurring capital expenditure as a share of NOI, where a filing does not tag it. */
  recurringCapexShare: number;
  costOfEquity: number;
  /** FFO growth in each of the dividend discount's forecast years. */
  dividendGrowth: number;
  forecastYears: number;
  terminalGrowth: number;
  /** Dividends ÷ FFO held through the dividend discount; null to use today's. */
  payoutRatio: number | null;
}

/** A peer's saved figures by multiple id (and the drivers), as the comparables read them. */
export interface PeerFigures {
  ticker: string;
  figures: Record<string, number | null>;
}

export interface ReitValuationInputs {
  figures: ReitFigures;
  /** NOI and FFO growth over the last fiscal year, for the comparables' regressions; null where not filed. */
  trailing: TrailingGrowth;
  /** The debt maturity ladder: one filing's rungs, and whether they add up to its debt. */
  maturities: DebtLadder;
  price: number | null;
  assumptions: ReitAssumptions;
  /** The subject property type's conventional cap, matching the saved peer
   * P/NAV denominators. The selected NAV stays independent of this check. */
  peerNavCapRate?: number;
  peers: PeerFigures[];
  /** REIT deals' multiples by id (capRate, priceToFfo). */
  deals: Record<string, number>[];
  /**
   * FFO per share and unit as the company reports it, where it does: P/FFO, the payout, the FFO dividend discount and
   * the peers' and deals' P/FFO are on it rather than on the derived figure, which stays beside it. Null or absent: the
   * derived figure.
   */
  ffoPerShare?: number | null;
  /**
   * The NOI the NAV capitalises and the implied cap rate is taken on: in-place, the last twelve months' unless the
   * spec gives the latest quarter's run rate. Null or absent: the figures' NOI.
   */
  navNoi?: number | null;
  /** The G&A the NAV capitalises, on the NOI's basis (the run rate's quarter × 4 where NOI is on it). Absent: the figures'. */
  navGa?: number | null;
  /** AFFO per share and unit as the company's 10-K reports it, where it does: P/AFFO and the payout to AFFO are on it. */
  affoPerShare?: number | null;
  /** The peers EV/EBITDA is taken against (the same property type's, where the spec finds enough); all peers where absent. */
  evToEbitdaPeers?: PeerFigures[];
}

/** What the spec reads beside the figures for one REIT's multiples (the company's own, or a peer's). */
export interface ReitMultipleOptions {
  /** FFO per share and unit as reported, where it is (P/FFO and the payout are on it); else the derived figure. */
  ffoPerShare?: number | null;
  /** The NOI the NAV capitalises and the implied cap rate is on; the figures' NOI where absent. */
  navNoi?: number | null;
  /** The G&A capitalised beside it; the figures' where absent. */
  navGa?: number | null;
  /** AFFO per share and unit as reported, where it is; else the derived figure. */
  affoPerShare?: number | null;
}

/** The multiples and drivers a REIT carries at a price: the ids of the comparables tab and the peer file. */
export interface ReitMultiples {
  priceToFfo: number | null;
  priceToAffo: number | null;
  impliedCapRate: number | null;
  dividendYield: number | null;
  priceToNav: number | null;
  evToEbitda: number | null;
  // Drivers a regression reads.
  noiGrowth: number | null;
  ffoGrowth: number | null;
  debtToGrossAssets: number | null;
  netDebtToEbitda: number | null;
  /** Dividends ÷ FFO per share. */
  payoutRatio: number | null;
  /** Dividends ÷ AFFO per share. */
  affoPayoutRatio: number | null;
}

export interface ReitComps {
  peers: PeerFigures[];
  priceToFfo: PeerRange | null;
  priceToAffo: PeerRange | null;
  evToEbitda: PeerRange | null;
  priceToNav: PeerRange | null;
  dividendYield: PeerRange | null;
  /** NAV per share at the peers' implied cap rates. */
  impliedCapRate: PeerRange | null;
}

export interface ReitPrecedents {
  deals: number;
  /** NAV per share at the deals' cap rates. */
  capRate: PeerRange | null;
  priceToFfo: PeerRange | null;
}

export interface ReitValuation {
  ffo: FfoResult;
  affo: AffoResult;
  perShare: {
    /** The FFO per share the valuation uses: the reported figure where given, else the derived one. */
    ffo: number | null;
    /** Derived: Nareit FFO from the period's lines ÷ shares and units. */
    ffoDerived: number | null;
    ffoBasis: "reported" | "derived";
    /** The AFFO per share the valuation uses: the company's own as its 10-K reports it, else the derived one. */
    affo: number | null;
    /** Derived: FFO − straight-line rent − recurring capital expenditure, ÷ shares and units. */
    affoDerived: number | null;
    affoBasis: "reported" | "derived";
    dividends: number | null;
    nav: number | null;
    sharesAndUnits: number | null;
  };
  claims: NavClaims | null;
  claimsReason: string | null;
  nav: NavResult;
  /** NAV at the cap rate 50bp above and below. */
  navRange: { low: number | null; high: number | null };
  impliedCapRate: number | null;
  /** Debt + preferred + other noncontrolling interests − cash: what ranks ahead of the common in enterprise value. */
  claimsAhead: number | null;
  multiples: ReitMultiples;
  dividendDiscount: DividendDiscountResult;
  /** Payout used by the dividend discount, and today's. */
  payout: { used: number | null; today: number | null };
  capRate: {
    /** NAV per share at the cap rate ±50bp in 25bp steps, at the NOI growth assumed. */
    byCapRate: { capRate: number; perShare: number | null }[];
    /** NAV per share by NOI growth (rows) and cap rate (columns). */
    grid: NavGrid;
    leverage: Leverage;
    maturities: MaturityLadder;
  };
  comps: ReitComps;
  precedents: ReitPrecedents;
}

/** Growth over the last fiscal year against the one before. */
export interface TrailingGrowth {
  noiGrowth: number | null;
  ffoGrowth: number | null;
}

/** Growth from one figure to the next; null unless both are known and the first is positive. */
export const growthOf = (now: number | null | undefined, before: number | null | undefined): number | null => (finite(now) && finite(before) && before > 0 ? now / before - 1 : null);

const ratio = (a: number | null | undefined, b: number | null | undefined): number | null => (finite(a) && finite(b) && b > 0 ? a / b : null);

/** The multiples and drivers at a price; NAV at the cap rate and growth given. Also what a REIT contributes as a peer. */
export function reitMultiples(
  figures: ReitFigures,
  trailing: TrailingGrowth,
  price: number | null,
  assumptions: Pick<ReitAssumptions, "capRate" | "recurringCapexShare">,
  options: ReitMultipleOptions = {},
): ReitMultiples {
  const ffo = fundsFromOperations(figures);
  const affo = adjustedFundsFromOperations(ffo.ffo, figures, assumptions.recurringCapexShare);
  const { claims } = navClaims(figures);
  const noi = navNoiOf(figures, options.navNoi);
  const ga = navGaOf(figures, options.navGa);
  const nav = netAssetValue(noi, claims, assumptions.capRate, 0, ga);
  const ffoPs = usedFfoPerShare(options.ffoPerShare, perShareAndUnit(ffo.ffo, figures.shares, figures.partnershipUnits));
  const affoPs = usedFfoPerShare(options.affoPerShare, perShareAndUnit(affo.affo, figures.shares, figures.partnershipUnits));
  const dps = figures.dividendsPerShare;
  const claimsAhead = claims ? claims.debt + claims.preferred + claims.otherNoncontrolling - claims.cash : null;
  const ev = finite(price) && price > 0 && claims && claimsAhead !== null ? price * claims.sharesAndUnits + claimsAhead : null;
  const lev = leverage(figures);
  return {
    priceToFfo: ratio(price, ffoPs),
    priceToAffo: ratio(price, affoPs),
    impliedCapRate: impliedCapRate(noi, claims, price, ga),
    dividendYield: finite(dps) && dps > 0 ? ratio(dps, price) : null,
    priceToNav: ratio(price, nav.perShare),
    evToEbitda: ratio(ev, figures.ebitda),
    noiGrowth: trailing.noiGrowth,
    ffoGrowth: trailing.ffoGrowth,
    debtToGrossAssets: lev.debtToGrossAssets,
    netDebtToEbitda: lev.netDebtToEbitda,
    payoutRatio: finite(dps) && dps > 0 ? ratio(dps, ffoPs) : null,
    affoPayoutRatio: finite(dps) && dps > 0 ? ratio(dps, affoPs) : null,
  };
}

/** The NOI the NAV capitalises: the one given, else the figures' (the last twelve months'). */
const navNoiOf = (figures: ReitFigures, navNoi: number | null | undefined): number | null => (finite(navNoi) ? navNoi : figures.noi);

/** The G&A the NAV capitalises: the one given, else the figures'; none where neither is filed. */
const navGaOf = (figures: ReitFigures, navGa: number | null | undefined): number => (finite(navGa) ? navGa : finite(figures.generalAndAdministrative) ? figures.generalAndAdministrative : 0);

/** The reported FFO per share where it is a positive figure, else the derived one. */
const usedFfoPerShare = (reported: number | null | undefined, derived: number | null): number | null => (finite(reported) && reported > 0 ? reported : derived);

export function valueReit(inputs: ReitValuationInputs): ReitValuation {
  const { figures, assumptions: a, price } = inputs;
  const ffo = fundsFromOperations(figures);
  const affo = adjustedFundsFromOperations(ffo.ffo, figures, a.recurringCapexShare);
  const { claims, reason: claimsReason } = navClaims(figures);
  const noi = navNoiOf(figures, inputs.navNoi);
  const ga = navGaOf(figures, inputs.navGa);
  const nav = netAssetValue(noi, claims, a.capRate, 0, ga);
  const navAt = (capRate: number): number | null => (capRate > 0 ? netAssetValue(noi, claims, capRate, 0, ga).perShare : null);
  const ffoDerived = perShareAndUnit(ffo.ffo, figures.shares, figures.partnershipUnits);
  const ffoPs = usedFfoPerShare(inputs.ffoPerShare, ffoDerived);
  const ffoBasis = ffoPs !== null && ffoPs !== ffoDerived ? "reported" : "derived";
  const affoDerived = perShareAndUnit(affo.affo, figures.shares, figures.partnershipUnits);
  const affoPs = usedFfoPerShare(inputs.affoPerShare, affoDerived);
  const affoBasis = affoPs !== null && affoPs !== affoDerived ? "reported" : "derived";
  const dps = finite(figures.dividendsPerShare) && figures.dividendsPerShare > 0 ? figures.dividendsPerShare : null;
  const payoutToday = dps !== null ? ratio(dps, ffoPs) : null;
  const payoutUsed = a.payoutRatio ?? payoutToday;
  const claimsAhead = claims ? claims.debt + claims.preferred + claims.otherNoncontrolling - claims.cash : null;

  const ddm = dividendDiscount({
    ffoPerShare: ffoPs,
    payoutRatio: payoutUsed,
    growth: a.dividendGrowth,
    years: a.forecastYears,
    terminalGrowth: a.terminalGrowth,
    costOfEquity: a.costOfEquity,
  });

  const capRates = stepsAround(a.capRate, CAP_RATE_STEP, CAP_RATE_STEPS);
  const growths = gridChanges(a.noiGrowth);

  const column = (id: string) => inputs.peers.map((peer) => peer.figures[id] ?? null);
  const comps: ReitComps = {
    peers: inputs.peers,
    priceToFfo: peerRange(column("priceToFfo"), ffoPs),
    priceToAffo: peerRange(column("priceToAffo"), affoPs),
    evToEbitda: enterpriseRange((inputs.evToEbitdaPeers ?? inputs.peers).map((peer) => peer.figures.evToEbitda ?? null), figures.ebitda, claimsAhead, claims?.sharesAndUnits ?? null),
    priceToNav: peerRange(column("priceToNav"), navAt(inputs.peerNavCapRate ?? a.capRate)),
    dividendYield: yieldRange(column("dividendYield"), dps),
    impliedCapRate: capRateRange(column("impliedCapRate"), navAt),
  };
  const deal = (id: string) => inputs.deals.map((multiples) => multiples[id] ?? null);
  const precedents: ReitPrecedents = {
    deals: inputs.deals.length,
    capRate: capRateRange(deal("capRate"), navAt),
    priceToFfo: peerRange(deal("priceToFfo"), ffoPs),
  };

  return {
    ffo,
    affo,
    perShare: { ffo: ffoPs, ffoDerived, ffoBasis, affo: affoPs, affoDerived, affoBasis, dividends: dps, nav: nav.perShare, sharesAndUnits: claims?.sharesAndUnits ?? null },
    claims,
    claimsReason,
    nav,
    navRange: { low: navAt(a.capRate + NAV_RANGE_STEP), high: navAt(a.capRate - NAV_RANGE_STEP) },
    impliedCapRate: impliedCapRate(noi, claims, price, ga),
    claimsAhead,
    multiples: reitMultiples(figures, inputs.trailing, price, a, { ffoPerShare: inputs.ffoPerShare ?? null, navNoi: noi, navGa: ga, affoPerShare: inputs.affoPerShare ?? null }),
    dividendDiscount: ddm,
    payout: { used: payoutUsed, today: payoutToday },
    capRate: {
      byCapRate: capRates.map((capRate) => ({ capRate, perShare: navAt(capRate) })),
      grid: navGrid(noi, claims, capRates, growths, ga),
      leverage: leverage(figures),
      maturities: maturityLadder(inputs.maturities, figures.totalDebt),
    },
    comps,
    precedents,
  };
}
