import { describe, expect, it } from "vitest";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { plausibleShares } from "../../scripts/capture-precedents";

describe("the library of precedent deals", () => {
  // A share count at the wrong scale once put Ping Identity at $2.4 trillion. The largest deal in the list is about $71
  // billion; a biotech bought before it sells much can run to thousands of times its revenue, so that test is for
  // companies with $100 million of revenue or more.
  it("holds every deal's shares in millions, its equity value at the offer price, and a plausible enterprise value", () => {
    for (const deal of PRECEDENT_LIBRARY.deals) {
      const where = `${deal.target} (${deal.announced})`;
      expect(deal.dilutedShares, where).toBeGreaterThan(0.5);
      expect(deal.dilutedShares, where).toBeLessThan(20_000);
      expect(Math.abs(deal.equityValue - deal.offerPrice * deal.dilutedShares), where).toBeLessThan(0.01 * deal.equityValue + 0.2);
      expect(Math.abs(deal.enterpriseValue - deal.equityValue - deal.netDebtAndOtherClaims), where).toBeLessThan(0.2);
      expect(deal.enterpriseValue, where).toBeLessThan(100_000);
      if (deal.revenue >= 100) expect(deal.enterpriseValue / deal.revenue, where).toBeLessThan(100);
    }
  });

  it("brings a share count tagged a thousand or a million times too large back to scale", () => {
    expect(plausibleShares(83_822)).toBeCloseTo(83.822, 6);
    expect(plausibleShares(182_800_000)).toBeCloseTo(182.8, 6);
    expect(plausibleShares(15_400)).toBe(15_400);
  });
});
