import { describe, expect, it, vi } from "vitest";
import { dec11Snapshot as snapshot } from "../fixtures/dec11";
import { loadSnapshot } from "@/data/providers/demo";
import { carriedIssuer, publishedSnapshot } from "@/data/universe/carried";
import { peerMultiples } from "@/data/reference/peerMultiples";
import { operatingPeer } from "../../scripts/universe/peer-multiples";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { calculateDCF } from "@/engines/dcf/engine";
import { effectiveTaxRate } from "@/engines/shared/defaults";
import { dcfRange } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { historicalRows } from "../helpers/comparisons";
import { dcfCases } from "../fixtures/dcf";

vi.mock("server-only", () => ({}));
const { GET: peerRoute } = await import("@/app/api/peer/[ticker]/route");

/** Round eleven: the second split review (Gemini on valuation, GPT on the app), on the saved data it named. */

const history = (ticker: string) => toHistoricalFinancials(snapshot(ticker).financials);

describe("a peer with a snapshot of its own", () => {
  it("is served from that snapshot, not from older figures saved for it as an outside peer", async () => {
    process.env.DATA_MODE = "demo";
    for (const ticker of ["LYV", "TKO", "AMD", "DLTR", "PFE"]) {
      const response = await peerRoute(new Request(`http://localhost/api/peer/${ticker}`), { params: Promise.resolve({ ticker }) });
      const { peer } = (await response.json()) as { peer: { ebitda: number | null; netDebtAndOtherClaims: number | null; priceAsOf: string | null } };
      expect(peer.ebitda, ticker).not.toBeNull();
      const published = await publishedSnapshot(ticker);
      expect(peer.priceAsOf, ticker).toBe(published.quote?.asOf ?? null);
      expect(peer.netDebtAndOtherClaims, ticker).toBe(operatingPeer(published).netDebtAndOtherClaims);
    }
    expect(operatingPeer(snapshot("LYV")).netDebtAndOtherClaims).toBeLessThan(20e9);
  });
});

describe("long-term investments that back insurance reserves", () => {
  it("are never cash for GE or a managed-care insurer, as a peer either", () => {
    for (const ticker of ["GE", "UNH", "CVS"]) {
      expect(peerFigures(history(ticker), ticker, "LTM").longTermInvestments, ticker).toBe(0);
    }
    expect(peerFigures(history("AAPL"), "AAPL", "LTM").longTermInvestments).toBeGreaterThan(0);
  });
});

describe("an Up-C's P/E once its 10-K's diluted count holds the units", () => {
  it("grosses the parent's profit up to the same basis (TKO, Carvana, the year as the latest period)", () => {
    for (const [ticker, eps] of [["TKO", 2.26], ["CVNA", 8.45]] as const) {
      const fy: CompanyFinancials = structuredClone(snapshot(ticker).financials);
      fy.ltm = { incomeStatement: null, balanceSheet: null, cashFlowStatement: null } as CompanyFinancials["ltm"];
      const price = snapshot(ticker).quote!.price;
      const figures = peerFigures(toHistoricalFinancials(fy), ticker, "FY", price);
      const pe = (price * figures.dilutedShares!) / figures.netIncome!;
      // Within a fifth of the filing's own diluted P/E, where the parent-only profit put it more than twice as high.
      expect(pe / (price / eps), ticker).toBeLessThan(1.2);
    }
  });
});

describe("the DCF range on the football field", () => {
  it("varies the exit multiple when the case is priced on one", () => {
    const base = dcfCases.find((c) => c.name === "large-cap-base")!;
    const output = calculateDCF(base.historicals, { ...base.assumptions, terminalValueMethod: "exitMultiple" });
    const grid = output.sensitivityWACCvsExitMultiple;
    const centre = grid.matrix[Math.floor(grid.rowValues.length / 2)]![Math.floor(grid.colValues.length / 2)]!;
    const range = dcfRange(output)!;
    expect(range.low).toBeLessThan(centre);
    expect(range.high).toBeGreaterThan(centre);
    const cells = grid.matrix.flat().filter(Number.isFinite);
    expect(range.low).toBeGreaterThanOrEqual(Math.min(...cells));
  });

  it("brackets the exit-multiple fallback when the perpetuity cannot be priced", () => {
    const base = dcfCases.find((c) => c.name === "large-cap-base")!;
    const output = calculateDCF(base.historicals, { ...base.assumptions, terminalValueMethod: "perpetuity", waccOverride: 0.08, terminalGrowthRate: 0.08 });
    const range = dcfRange(output)!;
    expect(range.high).toBeLessThan(output.impliedSharePrice * 1.5);
    expect(range.low).toBeGreaterThan(output.impliedSharePrice * 0.5);
  });
});

describe("interest paid as a stand-in, and the years it covers", () => {
  it("carries GE's interest paid into the last twelve months, so LTM and the years are on one basis", () => {
    const ge = snapshot("GE").financials;
    expect(ge.ltm.incomeStatement?.interestExpense?.value).toBeGreaterThan(500e6);
  });

  it("no longer rates Apple, with $80bn of debt, as a company with no interest to pay", async () => {
    const { loadWorkspace } = await import("@/workspace/load");
    process.env.DATA_MODE = "demo";
    const loaded = await loadWorkspace("AAPL");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    const rating = loaded.data.defaults.dcf.creditRating!;
    expect((rating.periods ?? []).some((p) => /against FY\d{4}'s interest/.test(p.label))).toBe(true);
    expect(rating.interestCover).not.toBeNull();
  });
});

describe("a single year's tax rate above 35%", () => {
  it("is left out of Cummins' and Qualcomm's defaults", () => {
    const cmi = effectiveTaxRate(history("CMI"));
    expect(cmi.rate).toBeLessThan(0.25);
    expect(cmi.distorted).toBeDefined();
    expect(effectiveTaxRate(history("QCOM")).rate).toBeLessThan(0.2);
  });
});

describe("the saved peer multiples the first paint shows", () => {
  it("matches the published snapshots after changes of price, period or carry", async () => {
    for (const ticker of ["TKO", "CVNA", "UNH", "LYV"]) {
      // The peer artifact retains the model inputs even on a carry with no publishable quote.
      const rebuilt = operatingPeer((await carriedIssuer(ticker))?.snapshot ?? await loadSnapshot(ticker));
      const peer = peerMultiples(ticker)!;
      expect(peer, ticker).toMatchObject({ price: rebuilt.price, priceAsOf: rebuilt.priceAsOf, multiples: rebuilt.multiples });
      const equity = peer.price! * peer.dilutedShares!;
      const pe = ticker === "TKO" || ticker === "CVNA";
      const multiple = pe ? equity / peer.netIncome! : (equity + peer.netDebtAndOtherClaims!) / peer.ebitda!;
      expect(pe ? peer.multiples.priceEarnings : peer.multiples.evEbitda).toBe(Math.round(multiple * 100) / 100);
    }
  });

  it("retains the December filing corrections at their reviewed prices", () => {
    expect(operatingPeer(snapshot("TKO")).multiples.priceEarnings).toBe(55.39);
    expect(operatingPeer(snapshot("CVNA")).multiples.priceEarnings).toBe(33.82);
    // UNH 10-Q 0000731766-26-000266, USD millions. Investments covering
    // reserves stay out of cash. Minority profit is the last three FYs' mean.
    const unh = (price: number) => {
      const equity = price * (896.022611 + 18 * Math.max(0, 1 - 391 / price));
      const minority = Math.min(3 * 7449, (763 + 837 + 751) / 3 * Math.min(25, equity / 15884));
      const ev = equity + 74331 - 25845 - 2704 + minority;
      return Number((ev / (28183 + 2500 - 910)).toFixed(2));
    };
    expect(unh(historicalRows.find(row => row.ticker === "UNH")!.price!)).toBeGreaterThan(12.5);
    const quote = snapshot("UNH").quote!;
    expect(operatingPeer(snapshot("UNH"))).toMatchObject({
      price: quote.price, priceAsOf: quote.asOf, multiples: { evEbitda: unh(quote.price) },
    });
    expect(operatingPeer(snapshot("LYV")).multiples.evEbitda).toBe(32.66);
  });
});
