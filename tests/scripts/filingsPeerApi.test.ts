import { expect, it, vi } from "vitest";
import { day, filingHold, heldSplit } from "@/data/universe/filingHolds";
import { loadSavedPeers } from "@/data/providers/demo";
import { GET } from "@/app/api/peer/[ticker]/route";

// The route reads the carried-issuer store (src/data/universe/carried.ts), a server-only module.
vi.mock("server-only", () => ({}));

const market = vi.hoisted(() => ({ getQuote: vi.fn(async () => ({ price: 1, asOf: "2027-01-15", source: "live" })) }));
vi.mock("@/data/sources", () => ({
  resolveDataSources: () => ({ demoFinancials: true, demoPrices: false, market }),
}));

it("keeps the saved outside peer's quote, claims and dilution together with live pricing enabled", async () => {
  const { savedOn, peers } = await loadSavedPeers();
  const [ticker, saved] = Object.entries(peers)[0];
  const frozen = filingHold(ticker)?.checks?.some(c => heldSplit(c) || c.subject === "filing:peerBasis");
  if (frozen) expect(saved.quote!.asOf < savedOn).toBe(true);
  else expect(saved.quote!.asOf).toBe(savedOn);
  const response = await GET(new Request("http://localhost/api/peer/" + ticker), { params: Promise.resolve({ ticker }) });
  expect(response.status).toBe(200);
  const { peer } = await response.json();
  expect(peer).toEqual({ ...saved.figures, price: saved.quote!.price, priceSource: saved.quote!.source, priceAsOf: saved.quote!.asOf,
    ...(frozen && { carriedAsOf: saved.quote!.asOf, carried: "Share basis under review. Values are as of " + day(saved.quote!.asOf) + "." }) });
  expect(market.getQuote).not.toHaveBeenCalled();
});
