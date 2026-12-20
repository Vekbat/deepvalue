import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/kind-peer/[ticker]/route";
import { research } from "@/terminal/data";
import { operatingPeerFigures } from "@/workspace/kinds/load";
import { createRequire } from "node:module";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: {
  schema: 1, asOf: "2026-12-11", releases: [], issuers: ["SYY", "JPM"].map(ticker => ({
    ticker, events: [], held: { asOf: "2026-12-08", value: null, price: null, method: null, gap: null },
    carry: { since: "2026-12-11", from: null, observed: "2026-12-08",
      reasons: [{ kind: "identity", symbol: ticker, cik: ticker === "SYY" ? "0000096021" : "0000019617", listed: [], filing: null }] },
  })),
} }));
vi.mock("@/data/reference/peer-multiples.json", async original => {
  const { default: file } = await original<{ default: typeof import("@/data/reference/peer-multiples.json") }>();
  return { default: { ...file, carried: { TROW: { ...file.companies.TROW, priceAsOf: "2026-12-08",
    carriedAsOf: "2026-12-08", carried: "Not updated this week" } } } };
});

it("never serves this week's specialist peer price or price-based ratios", async () => {
  const response = await GET(new Request("http://localhost/api/kind-peer/JPM?kind=bank"), { params: Promise.resolve({ ticker: "JPM" }) });
  expect((await response.json()).peer).toMatchObject({ price: null, priceAsOf: null, figures: {} });
});

it("does not attribute an unavailable close to the current operating peer snapshot", async () => {
  expect(await research("SYY")).toMatchObject({ priceDate: null, priceSource: null, period: null });
});

it("retains the flag and date for an operating peer in a specialist workbook", () => {
  expect(operatingPeerFigures(["TROW"]).TROW).toMatchObject({ priceAsOf: "2026-12-08",
    carriedAsOf: "2026-12-08", carried: "Not updated this week" });
});

it("distinguishes carried and withheld browser subjects from ordinary filing holds", () => {
  const { journeySubjects } = createRequire(import.meta.url)("../../scripts/check/journeySubjects.cjs");
  const tickers = ["AAPL","APD","DIS","JPM","HIG","APO","NVDA","HST","Q","PLD","AIG","BRK-B"];
  const issuers = tickers.map((ticker, i) => ({ ticker, carry: { from: i % 2 ? null : { asOf: "2026-12-08" } } }));
  const { carries } = journeySubjects({ issuers: [...issuers, { ticker: "V" }] }, []);
  expect([...carries.keys()]).toEqual(tickers);
  expect(carries.get("APD").from).toBeNull();
  expect(carries.get("AAPL").from.asOf).toBe("2026-12-08");
});
