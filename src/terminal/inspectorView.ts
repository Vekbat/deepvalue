import { MINIMUM_PEERS } from "@/engines/comps/engine";
import { formatFigure } from "@/workspace/format";
import type { Metric, ScreenRow } from "./catalog";
import type { Research } from "./data";

export type EvidenceField = Metric | "dcf" | "peers";
export type PeerGroup = NonNullable<Research["peers"]>;
export type PeerSet = PeerGroup["sets"][number];
export const usd = (value: number | null | undefined) => formatFigure(value, "usdPerShare");
export const finite = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
export const positive = (v: number | null | undefined): v is number => finite(v) && v > 0;

export function headlineMethod(row: ScreenRow) {
  if (row.method === "NAV") return "Net asset value (NAV)";
  return row.method ?? (row.note?.startsWith("Valuation withheld") ? "Valuation withheld" : "Unavailable");
}

export function comparisonText(row: ScreenRow, peer: number | null, omission?: string) {
  const close = row.price;
  const dcf = row.valuation?.dcf;
  if (!positive(close)) return "A positive saved close is needed to compare estimates.";
  if (!finite(dcf)) return "The cash flow estimate is unavailable.";
  if (!finite(peer)) return "The peer estimate is unavailable.";
  if (dcf <= 0 || peer <= 0)
    return "The comparison requires two positive estimates. A negative value indicates an equity shortfall.";
  const prefix = omission ? "Without " + omission : "In the base case";
  if (dcf === close && peer === close) return prefix + ", both estimates match the close.";
  if (dcf === close || peer === close)
    return (
      prefix + ", " + (dcf === close ? "the cash flow estimate" : "the peer estimate") + " matches the close."
    );
  if (dcf > close === peer > close)
    return prefix + ", both estimates sit " + (dcf > close ? "above" : "below") + " the close.";
  if (omission) return prefix + ", the estimates sit on opposite sides of the close.";
  return (
    "In the base case, cash flows put the value " +
    (dcf > close ? "above" : "below") +
    " the close and peers put it " +
    (peer > close ? "above" : "below") +
    "."
  );
}

/** Never replace a missing or unusable omission with the base case. */
export function peerIssue(set: PeerSet | undefined, bridge: PeerGroup["bridge"]) {
  if (!set || !Number.isInteger(set.n) || set.n < 0) return "This peer set is unavailable.";
  if (set.n < MINIMUM_PEERS)
    return `Only ${set.n} eligible ${set.n === 1 ? "peer remains" : "peers remain"}. At least ${MINIMUM_PEERS} are required for an estimate.`;
  if (!positive(bridge.ebitda)) return "A positive adjusted EBITDA is required for the peer estimate.";
  if (!finite(bridge.netDebtAndOtherClaims)) return "Net debt and other claims are unavailable.";
  if (!positive(bridge.dilutedShares)) return "A positive diluted share count is required for the peer estimate.";
  if (!positive(set.multiple) || !finite(set.price))
    return "The median multiple or per-share estimate is unavailable.";
  return null;
}

export function suggestedOmission(row: ScreenRow, group: PeerGroup) {
  const { price, valuation } = row;
  const base = valuation?.evEbitda;
  const choices = group.sets.filter((s) => s.excluded && !peerIssue(s, group.bridge));
  // Favor a test that crosses the close. Preserve the model's order when several do.
  if (positive(price) && positive(base) && positive(valuation?.dcf)) {
    const crossing = choices.find((s) => positive(s.price) && (base - price) * (s.price - price) < 0);
    if (crossing) return crossing.excluded;
  }
  return choices.find((s) => s.price !== base)?.excluded ?? null;
}

export function peerName(ticker: string, names: Record<string, string>) {
  if (ticker === "LYV" && names[ticker] === "Live Nation Entertainment") return "Live Nation";
  return names[ticker] || ticker;
}

export function specialistSummary(row: ScreenRow) {
  if (row.method === "NAV")
    return "Net asset value estimates what the properties and other assets are worth after liabilities.";
  if (row.method === "Excess return")
    return row.kind === "bank"
      ? "Excess return measures what the bank earns above the required return on tangible equity."
      : "Excess return measures what the company earns above the required return on equity.";
  if (row.kind === "parts")
    return "The model values the company’s businesses separately and combines the results.";
  if (row.method === "EV/EBITDA")
    return "The model applies a peer enterprise value multiple to EBITDA, then deducts debt and other claims to estimate the value for common shareholders.";
  if (row.method === "P/E")
    return "Price to earnings applies the peer multiple to the company’s earnings per share.";
  if (row.method === "P/TBV")
    return "Price to tangible book compares the company with peers using tangible equity per share.";
  return "The company model explains this sector’s valuation method.";
}

export const staleSnapshot = "The saved snapshot changed. Reload Terminal to use the new figures.";

export async function loadDetails(ticker: string, version: string, signal: AbortSignal): Promise<Research> {
  const query = new URLSearchParams({ detail: "1", symbols: ticker, snapshot: version });
  const response = await fetch("/api/terminal?" + query, { signal });
  if (response.status === 409) throw Error(staleSnapshot);
  if (!response.ok) throw Error("Could not load the saved filings.");
  const payload = await response.json();
  if (payload.key !== version) throw Error(staleSnapshot);
  const result = payload.results?.[0];
  const detail: Research | undefined = result?.detail;
  if (
    result?.ticker !== ticker ||
    detail?.ticker !== ticker ||
    !Array.isArray(detail.history) ||
    !Array.isArray(detail.docs) ||
    !Array.isArray(detail.filings) ||
    (detail.peers &&
      (!Array.isArray(detail.peers.sets) ||
        !detail.peers.bridge ||
        !detail.peers.sets.some((set) => set?.excluded === null)))
  ) {
    throw Error("Could not verify the saved details for " + ticker + ".");
  }
  return detail;
}
