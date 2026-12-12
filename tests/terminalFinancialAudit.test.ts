import { describe, expect, it, vi } from "vitest";
import prices from "@/data/reference/peer-multiples.json";
import betas from "@/data/reference/betas.json";
import savedPeers from "@/data/universe/peers.json";
import ppg from "@/data/demo/PPG.json";
import { screenRows } from "@/components/landing/screenData";
import { research } from "@/terminal/data";

vi.mock("server-only", () => ({}));

// An independent calculation on the saved inputs. No production statistics,
// peer omission, valuation split or filter functions in the expected results.
describe("December 2026 saved financial audit", () => {
  it("rebuilds the APD peer bridge from unrounded enterprise values and basic arithmetic", async () => {
    const { APD } = prices.companies;
    const peers = savedPeers.APD.tickers.map((ticker) => {
      const p = prices.companies[ticker as keyof typeof prices.companies];
      if (!p.price || !p.dilutedShares || !p.ebitda || p.netDebtAndOtherClaims == null) throw new Error(ticker);
      return {
        ticker,
        multiple: (p.price * p.dilutedShares + p.netDebtAndOtherClaims) / p.ebitda,
      };
    });
    expect(APD.price).toBe(310.55);
    expect(APD.ebitda / 1e6).toBe(4697.1);
    expect(APD.netDebtAndOtherClaims / 1e6).toBeCloseTo(17457.57, 2);
    expect(APD.dilutedShares / 1e6).toBe(222.693409);
    const result = (await research("APD"))?.peers;
    expect(peers).toHaveLength(5);
    expect(result?.sets).toHaveLength(6);
    for (const omitted of [null, ...savedPeers.APD.tickers]) {
      const ordered = peers
        .filter((p) => p.ticker !== omitted)
        .map((p) => p.multiple)
        .sort((a, b) => a - b);
      const median = ordered.length === 5 ? ordered[2] : (ordered[1] + ordered[2]) / 2;
      const price = (median * APD.ebitda - APD.netDebtAndOtherClaims) / APD.dilutedShares;
      const actual = result?.sets.find((s) => s.excluded === omitted);
      expect(actual?.n).toBe(ordered.length);
      expect(actual?.multiple).toBeCloseTo(median, 8);
      expect(actual?.price).toBeCloseTo(price, 6);
      if (!omitted) expect([median.toFixed(4), price.toFixed(2)]).toEqual(["19.2187", "326.97"]);
      if (omitted === "LIN") expect([median.toFixed(4), price.toFixed(2)]).toEqual(["17.2980", "286.46"]);
    }
  });

  it("reconciles the PPG screen and counts positive operating valuations strictly straddling the close", async () => {
    const rows = await screenRows();
    const p = prices.companies.PPG;
    const [prior, current] = ppg.financials.annual.incomeStatements.slice(-2);
    expect(current.date).toBe("2025-12-31");
    expect(prior.date).toBe("2024-12-31");
    const growth = current.revenue.value / prior.revenue.value - 1;
    const ev = p.price * p.dilutedShares + p.netDebtAndOtherClaims;
    expect((ev / p.ebitda).toFixed(2)).toBe("11.77");
    expect((100 * growth).toFixed(2)).toBe("0.19");
    const row = rows.find((r) => r.ticker === "PPG");
    expect(row?.evEbitda).toBeCloseTo(ev / p.ebitda, 2);
    expect(row?.growth).toBeCloseTo(growth, 4);
    let eligible = 0,
      opposite = 0,
      review = 0;
    for (const r of rows) {
      if (r.kind !== "operating" || !r.valuation) continue;
      const { dcf, evEbitda } = r.valuation;
      if (dcf == null || evEbitda == null || r.price == null || Math.min(r.price, dcf, evEbitda) <= 0) continue;
      eligible++;
      if (Math.min(dcf, evEbitda) < r.price && Math.max(dcf, evEbitda) > r.price) {
        opposite++;
        if (r.state === "review") review++;
      }
    }
    expect({ eligible, opposite, review }).toEqual({
      eligible: 402,
      opposite: 140,
      review: 34,
    });
  }, 30000);

  it("identifies the weekly records ending after the saved close independently of the beta window label", () => {
    expect(prices.priceDate).toBe("2026-12-08");
    const days = Object.values(betas.betas)
      .map((v) => v.end)
      .sort();
    expect(days).toHaveLength(531);
    expect(days.filter((end) => end > prices.priceDate)).toHaveLength(115);
    expect(days.at(-1)).toBe("2026-12-11");
  });
});
