import type { Research } from "../../src/workspace/research";
import { longDate } from "../../src/workspace/format";

// The signed Dec 8 archive stores formatted USD amounts. Specialist ranges
// start with the central estimate. Never pick a stress case or range endpoint.
function cents(text?: string): number | null {
  const match = text?.match(/^\$([\d,]+)\.(\d{2})(?:$| \()/);
  return match ? Number(match[1].replaceAll(",", "") + match[2]) : null;
}

export function archivedAmounts(prior: Pick<Research, "kind" | "method" | "facts" | "asOf">) {
  const operating = prior.kind === "operating";
  const price = prior.facts.find(f => f.label === (operating ? "Share price, " + longDate(prior.asOf) : "Share price")
    && f.source?.kind === "market" && f.source.asOf === prior.asOf);
  const label = !operating ? "Value per share" :
    prior.method === "dcf" ? "DCF value per share, base case" :
    prior.method === "evEbitda" ? "Value per share on peers' median EV / EBITDA" :
    prior.method === "priceEarnings" ? "Value per share on peers' median P / E" : null;
  const headline = prior.facts.find(f => f.label === label);
  return { price: cents(price?.value), headline: cents(headline?.value) };
}

export function reviewChanges(prior: Pick<Research, "kind" | "method" | "facts" | "asOf">,
  current: { price: number | null; headline: number | null; transaction?: string }) {
  const reasons: string[] = [];
  const before = archivedAmounts(prior);
  if (current.transaction && !prior.facts.some(f => f.value === current.transaction ||
      f.value === "Valuation withheld. " + current.transaction)) reasons.push("transaction note");
  // Compare the unrounded current amount with exact boundaries in tenths
  // of a cent. Neither an unavailable valuation nor a missing quote is zero.
  for (const key of ["headline", "price"] as const) {
    const old = before[key], now = current[key];
    if (old != null && old > 0 && now != null && (now < old * 9 / 1000 || now > old * 11 / 1000))
      reasons.push(key + " move over 10%");
    if (key === "headline" && old !== null && now === null) reasons.push("headline unavailable");
  }
  return reasons;
}
