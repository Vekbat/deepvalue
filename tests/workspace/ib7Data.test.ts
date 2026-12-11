import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate, netDebtAsValued } from "@/workspace/model";
import { claimsAhead, peerFigures } from "@/workspace/peers";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The IB VP's seventh review, on the saved data of the companies he named. */

const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};

describe("the rating floor (item 1)", () => {
  it("rates DuPont Baa2/BBB on its last twelve months' EBITDA cover, after the Qnity spin-off cut its debt", async () => {
    const { data } = await open("DD");
    // The year's cover before the floor rose a notch (B2/B to B1/B+) when DuPont's first quarter of 2025 restructuring of 39m was
    // placed inside operating income by the statements' cost lines, and so added back to that year's EBITDA (adjustments.ts).
    expect(data.defaults.dcf.creditRating).toMatchObject({ rating: "Baa2/BBB", cappedFrom: "B1/B+", ebitdaCoverPeriod: "the last twelve months" });
    expect(data.defaults.dcf.creditRating?.ebitdaCover).toBeGreaterThan(8);
  });

  it("rates Stanley Black & Decker and Albemarle Baa2/BBB on the latest period's cover, and Solventum on neither", async () => {
    for (const ticker of ["SWK", "ALB"]) {
      const { data } = await open(ticker);
      expect(data.defaults.dcf.creditRating?.rating, ticker).toBe("Baa2/BBB");
      expect(data.defaults.dcf.creditRating?.ebitdaCoverPeriod, ticker).toBe("the last twelve months");
    }
    // Solventum: EBITDA covers interest 3.8x over the twelve months, and net debt is 4.9 times it, on the figures filed.
    // Neither floor holds on the twelve months; it is held at Baa2/BBB on the forecast's year one (ib8Improvements).
    const solventum = await open("SOLV");
    expect(solventum.data.defaults.dcf.creditRating?.cappedFrom).toBe("B1/B+");
    expect(solventum.data.defaults.dcf.creditRating?.ebitdaCoverPeriod).toBeUndefined();
  });
});

describe("DuPont's working capital and tax (item 2)", () => {
  it("averages working capital over FY2024 and FY2025 with the businesses held for sale out, and normalises its tax rate", async () => {
    const { data } = await open("DD");
    expect(data.notes.join(" ")).toContain("Operating working capital is averaged over FY2024 and FY2025, leaving out FY2023");
    expect(data.defaults.shared.nwcPercent[0]).toBeGreaterThan(0.1);
    expect(data.defaults.shared.nwcPercent[0]).toBeLessThan(0.16);
    // FY2024's 182% and FY2025's 51% are distorted; FY2021's 16.4% and FY2022's 26.7% are not.
    expect(data.defaults.shared.taxRate).toBeCloseTo((0.164 + 0.267) / 2, 2);
  });

  it("gives the companies the 35% cap sat on their own undistorted rate, or 25% without two such years", async () => {
    const expected: Record<string, [number, number]> = { GIS: [0.19, 0.21], OMC: [0.26, 0.28], CRL: [0.17, 0.2], VRTX: [0.17, 0.19], GEN: [0.25, 0.25], VTRS: [0.25, 0.25] };
    for (const [ticker, [low, high]] of Object.entries(expected)) {
      const { data } = await open(ticker);
      expect(data.defaults.shared.taxRate, ticker).toBeGreaterThanOrEqual(low - 1e-9);
      expect(data.defaults.shared.taxRate, ticker).toBeLessThanOrEqual(high + 1e-9);
      expect(data.notes.join(" "), ticker).toMatch(/The effective tax rate averaged \d+(\.\d)?% over/);
    }
  });
});

describe("GE Aerospace's insurance investments (item 3)", () => {
  it("does not count its run-off insurance investments as cash, and its Overview net debt agrees with the bridge", async () => {
    const { data, financials, results } = await open("GE");
    expect(data.defaults.investmentsAsCash).toBe(false);
    expect(data.notes[0]).toMatch(/^Its long-term investments of 35,949 million are held against insurance reserves of 34,123 million/);
    const netDebt = netDebtAsValued(financials, data.defaults);
    expect(netDebt.value).toBe(results.dcfAssumptions.base.netDebt);
    expect(netDebt.value).toBeGreaterThan(0);
    // The market's enterprise value adds the same net debt, plus the minorities.
    const subject = peerFigures(financials, "GE", "LTM", data.quote?.price ?? null);
    const claims = claimsAhead(subject, data.defaults.investmentsAsCash)! / 1e6;
    expect(claims - netDebt.value).toBeGreaterThan(0);
    expect(claims - netDebt.value).toBeLessThan(1_000);
  });
});
