// =============================================================================
// FUNDS FROM OPERATIONS
// Nareit FFO from the GAAP lines, and an approximate AFFO from it. Pure.
//
//   FFO  = net income to common + real estate depreciation − gains on sale
//          + impairments + the operating partnership units' share of net income
//          (± a one-off item the filing states, where the period holds one: a
//          charge added back, a gain taken out; the bridge shows it as its own
//          line, so Nareit FFO is the sum before it)
//   AFFO = FFO − straight-line rent − recurring capital expenditure
//
// FFO here is the consolidated figure: a REIT's own reconciliation also adds
// its share of its joint ventures' depreciation, which no line tags, so a REIT
// with large unconsolidated holdings reports more FFO than this (PLD, SPG: see
// tests/golden/reit). Recurring capital expenditure is the tagged figure where
// there is one, else a share of NOI (runbook section 9), so AFFO is labelled
// approximate.
// =============================================================================

import { finite, type BridgeLine, type ReitFigures } from "./types";

export interface FfoResult {
  ok: boolean;
  /** Why FFO could not be derived. */
  reason: string | null;
  ffo: number | null;
  /** From net income to common, in order; sums to ffo. */
  bridge: BridgeLine[];
}

/** Nareit FFO from the period's lines (plus a stated one-off charge); needs net income to common and real estate depreciation. */
export function fundsFromOperations(
  figures: Pick<ReitFigures, "netIncomeToCommon" | "realEstateDepreciation" | "gainsOnSale" | "impairments" | "netIncomeToUnits" | "oneOffCharges">,
): FfoResult {
  const { netIncomeToCommon, realEstateDepreciation } = figures;
  if (!finite(netIncomeToCommon)) return { ok: false, reason: "Net income to common is not filed.", ffo: null, bridge: [] };
  if (!finite(realEstateDepreciation)) return { ok: false, reason: "Real estate depreciation is not filed.", ffo: null, bridge: [] };
  const bridge: BridgeLine[] = [
    { id: "netIncomeToCommon", label: "Net income to common", amount: netIncomeToCommon },
    { id: "realEstateDepreciation", label: "Real estate depreciation and amortization", amount: realEstateDepreciation },
    { id: "gainsOnSale", label: "Gains on sale of real estate", amount: -(figures.gainsOnSale ?? 0), ...(finite(figures.gainsOnSale) ? {} : { note: "None filed" }) },
    { id: "impairments", label: "Impairments of real estate", amount: figures.impairments ?? 0, ...(finite(figures.impairments) ? {} : { note: "None filed" }) },
    { id: "netIncomeToUnits", label: "Operating partnership units' share", amount: figures.netIncomeToUnits ?? 0, ...(finite(figures.netIncomeToUnits) ? {} : { note: "None filed" }) },
  ];
  if (finite(figures.oneOffCharges) && figures.oneOffCharges !== 0) {
    const charge = figures.oneOffCharges > 0;
    bridge.push({
      id: "oneOffCharges",
      label: charge ? "One-off charge the filing states, added back" : "One-off gain the filing states, taken out",
      amount: figures.oneOffCharges,
      note: `Not in Nareit FFO: a stated one-off, ${charge ? "added back" : "taken out"}`,
    });
  }
  return { ok: true, reason: null, ffo: bridge.reduce((sum, line) => sum + line.amount, 0), bridge };
}

export interface AffoResult {
  ok: boolean;
  reason: string | null;
  affo: number | null;
  /** The recurring capital expenditure taken off, and whether it was tagged or a share of NOI. */
  recurringCapex: number | null;
  recurringCapexBasis: "tagged" | "shareOfNoi" | null;
  /** From FFO, in order; sums to affo. */
  bridge: BridgeLine[];
}

/** AFFO = FFO − straight-line rent − recurring capital expenditure (tagged, else the share of NOI given). */
export function adjustedFundsFromOperations(
  ffo: number | null,
  figures: Pick<ReitFigures, "straightLineRent" | "recurringCapex" | "noi">,
  recurringCapexShare: number,
): AffoResult {
  if (!finite(ffo)) return { ok: false, reason: "FFO could not be derived.", affo: null, recurringCapex: null, recurringCapexBasis: null, bridge: [] };
  const tagged = finite(figures.recurringCapex);
  const capex = tagged ? figures.recurringCapex! : finite(figures.noi) ? figures.noi * recurringCapexShare : null;
  if (capex === null) {
    return { ok: false, reason: "Recurring capital expenditure is not filed and there is no NOI to take a share of.", affo: null, recurringCapex: null, recurringCapexBasis: null, bridge: [] };
  }
  const bridge: BridgeLine[] = [
    { id: "ffo", label: "FFO", amount: ffo },
    { id: "straightLineRent", label: "Straight-line rent", amount: -(figures.straightLineRent ?? 0), ...(finite(figures.straightLineRent) ? {} : { note: "None filed" }) },
    {
      id: "recurringCapex",
      label: "Recurring capital expenditure",
      amount: -capex,
      ...(tagged ? {} : { note: `Not filed: ${(recurringCapexShare * 100).toFixed(1).replace(/\.0$/, "")}% of NOI` }),
    },
  ];
  return { ok: true, reason: null, affo: bridge.reduce((sum, line) => sum + line.amount, 0), recurringCapex: capex, recurringCapexBasis: tagged ? "tagged" : "shareOfNoi", bridge };
}

/** Per share and unit: divided by common shares plus the operating partnership's units held by others. */
export function perShareAndUnit(amount: number | null, shares: number | null, units: number | null): number | null {
  const count = sharesAndUnits(shares, units);
  return finite(amount) && count !== null ? amount / count : null;
}

/** Shares plus units; null without a positive share count. */
export function sharesAndUnits(shares: number | null, units: number | null): number | null {
  if (!finite(shares) || shares <= 0) return null;
  return shares + (finite(units) && units > 0 ? units : 0);
}

/** Nareit FFO before a one-off item is taken out: the figure a REIT's own reconciliation prints. */
export const nareitFfoOf = (result: FfoResult): number | null =>
  result.ffo === null ? null : result.ffo - (result.bridge.find((line) => line.id === "oneOffCharges")?.amount ?? 0);
