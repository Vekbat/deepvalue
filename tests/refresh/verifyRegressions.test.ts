import { expect, it } from "vitest";
import { digest } from "../../src/data/contentDigest";
import { sessions } from "../../src/data/reference/exchangeCalendar";
import { MARKET_ADJUSTMENT, type MarketHistory } from "../../scripts/refresh/marketData";
import { verifyRegressions } from "../../scripts/refresh/verifyRegressions";

const session = "2026-12-24"; // Thursday close before Christmas
function fixture(firstSession = "2021-12-27") {
  const make = (symbol: string, firstSession: string): MarketHistory => ({
    symbol, firstSession, adjustment: MARKET_ADJUSTMENT, exchangeTimezone: "America/New_York", currency: "USD",
    splits: [], provider: "fixture",
    bars: sessions("2021-12-24", session).map((date, i) => ({
      date, open: 100, high: 100, low: 100, close: 100, adjustedClose: 100 + i % 13,
    })).filter(row => row.date >= firstSession),
  });
  const data: Record<string, MarketHistory> = { ABC: make("ABC", firstSession), "^GSPC": make("^GSPC", "1999-01-04") };
  // Identical adjusted returns imply a unit slope. Net claims = 50% of equity.
  const slope = { raw: 1, unlevered: 0.717 }; // 1 / (1 + 0.5 * 0.79)
  const result = {
    snapshots: {}, fallback: {},
    hashes: { ABC: digest(data.ABC), "^GSPC": digest(data["^GSPC"]) },
    peers: { peers: { ABC: { quote: { price: 100 }, figures: { netDebtAndOtherClaims: 500, dilutedShares: 10 } } } },
    betas: { windowEnd: "2026-12-21", windowSessionEnd: session, betas: { ABC: {
      ...slope, debtBasis: "net", taxRate: 0.21, debtToEquity: 0.5, observations: 104, end: "2026-12-21", sessionEnd: session,
      monthly: { ...slope, observations: 59, end: "2026-11", sessionEnd: "2026-11-30" },
    } } },
  } as unknown as Parameters<typeof verifyRegressions>[0];
  return { result, data, beta: result.betas.betas.ABC, verify: () => verifyRegressions(result, t => data[t], session) };
}

it("reconciles total returns, the holiday close and the last full month", () => {
  expect(fixture().verify()).toEqual({ weekly: 1, monthly: 1, shortWeekly: 0, shortMonthly: 0 });
});

it("rejects changed regression slopes, counts, endpoints and leverage inputs", () => {
  const { verify, beta } = fixture();
  for (const row of [beta, beta.monthly!]) {
    const saved = { ...row };
    for (const change of [{ raw: 0.99 }, { unlevered: 0.716 }, { observations: 53 }, { sessionEnd: "2026-12-23" }]) {
      Object.assign(row, change);
      expect(verify).toThrow("ABC regression differs");
      Object.assign(row, saved);
    }
  }
  beta.debtToEquity = 0;
  expect(verify).toThrow("ABC leverage inputs differ");
});

it("refuses a missing benchmark endpoint even if its digest was updated", () => {
  const { data, result, verify } = fixture();
  const index = data["^GSPC"];
  index.bars = index.bars.filter(b => b.date !== "2026-12-18");
  result.hashes["^GSPC"] = digest(index);
  expect(verify).toThrow("missing adjusted close 2026-12-18");
});

it("allows only evidence-backed short-history fallbacks", () => {
  const { result, beta, verify } = fixture("2025-12-24");
  result.fallback.ABC = "unavailable-leverage";
  expect(verify).toThrow("invalid regression fallback");
  result.fallback.ABC = "short-monthly-history";
  beta.observations = 52;
  delete beta.monthly;
  expect(verify().shortMonthly).toBe(1);
  const newer = fixture(session);
  delete newer.result.betas.betas.ABC;
  newer.result.fallback.ABC = "short-weekly-history";
  expect(newer.verify().shortWeekly).toBe(1);
});
