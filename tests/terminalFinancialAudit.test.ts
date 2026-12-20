import { betaAtClose, REGRESSION_BETAS as betas } from "@/data/reference/betas";
import { periodClosed } from "@/data/reference/closedPeriods";
import { isSession } from "@/data/reference/exchangeCalendar";
import { comparisonGroups, historicalRows } from "./helpers/comparisons";
import { publishedPeers } from "./helpers/publishedPeers";
import { publishedSnapshot } from "@/data/universe/carried";
import frozenPpg from "./fixtures/dec11/PPG.json";
import { dec8 } from "./fixtures/dec2026";
import { describe, expect, it, vi } from "vitest";
import prices from "@/data/reference/peer-multiples.json";
import savedPeers from "@/data/universe/peers.json";
import { dec8Inputs, peerEstimate, withDec8Peers } from "./helpers/terminalPeers";
import { modelResearch } from "./helpers/modelData";
import apd from "@/data/demo/APD.json";
import ppg from "@/data/demo/PPG.json";
import { screenRows } from "@/components/landing/screenData";
import { research, snapshot } from "@/terminal/data";
import { screenRows as filter, initial } from "@/terminal/filters";

vi.mock("server-only", () => ({}));

// An independent calculation on the saved inputs. No production statistics,
// peer omission, valuation split or filter functions in the expected results.
describe("December 2026 saved financial audit", () => {
  it("rebuilds the APD peer bridge from unrounded enterprise values and basic arithmetic", async () => {
    const { APD } = prices.companies;
    // IFF's annual and interim reporting bases do not match.
    const eligible = savedPeers.APD.tickers.filter(t => t !== "IFF");
    const published = publishedPeers(prices);
    expect(published.IFF.exclusion).toBeTruthy();
    const peers = eligible.map((ticker) => {
      const p = published[ticker as keyof typeof prices.companies];
      if (!p.price || !p.dilutedShares || !p.ebitda || p.netDebtAndOtherClaims == null) throw new Error(ticker);
      return {
        ticker,
        multiple: (p.price * p.dilutedShares + p.netDebtAndOtherClaims) / p.ebitda,
      };
    });
    expect(APD.price).toBe(apd.quote.price);
    expect(APD.priceAsOf).toBe(apd.quote.asOf);
    expect(dec8Inputs.APD.price).toBe(310.55);
    expect(APD.ebitda / 1e6).toBe(4697.1);
    expect(APD.netDebtAndOtherClaims / 1e6).toBeCloseTo(13841.90, 2);
    expect(APD.dilutedShares / 1e6).toBe(222.693409);
    const result = (await modelResearch("APD"))?.peers;
    const historical = (await withDec8Peers("APD", research))?.peers;
    expect(historical?.sets).toHaveLength(5);
    expect(peers).toHaveLength(4);
    expect(result?.sets).toHaveLength(5);
    for (const omitted of [null, ...eligible]) {
      const ordered = peers
        .filter((p) => p.ticker !== omitted)
        .map((p) => p.multiple)
        .sort((a, b) => a - b);
      const median = ordered.length === 3 ? ordered[1] : (ordered[1] + ordered[2]) / 2;
      const price = (median * APD.ebitda - APD.netDebtAndOtherClaims) / APD.dilutedShares;
      const actual = result?.sets.find((s) => s.excluded === omitted);
      expect(actual?.n).toBe(ordered.length);
      expect(actual?.multiple).toBeCloseTo(median, 8);
      expect(actual?.price).toBeCloseTo(price, 6);
      const prior = peerEstimate("APD", omitted, 0.5, dec8Inputs);
      const saved = historical?.sets.find((s) => s.excluded === omitted);
      expect(saved?.n).toBe(prior.n);
      expect(saved?.multiple).toBeCloseTo(prior.multiple, 8);
      expect(saved?.price).toBeCloseTo(prior.price, 6);
      if (!omitted) expect([prior.multiple.toFixed(4), prior.price.toFixed(2)]).toEqual(["19.6514", "352.34"]);
      if (omitted === "LIN") expect([prior.multiple.toFixed(4), prior.price.toFixed(2)]).toEqual(["20.0841", "361.46"]);
    }
  });

  it("reconciles the PPG screen and counts positive operating valuations strictly straddling the close", async () => {
    const rows = await screenRows();
    const p = publishedPeers(prices).PPG;
    const [prior, current] = frozenPpg.financials.annual.incomeStatements.slice(-2);
    expect(current.date).toBe("2025-12-31");
    expect(prior.date).toBe("2024-12-31");
    const growth = current.revenue.value / prior.revenue.value - 1;
    const ev = p.price * p.dilutedShares + p.netDebtAndOtherClaims;
    const frozen = dec8Inputs.PPG;
    const priorEv = frozen.price * frozen.dilutedShares + frozen.netDebtAndOtherClaims;
    expect((priorEv / frozen.ebitda).toFixed(2)).toBe("11.77");
    const published = await publishedSnapshot("PPG");
    if (published.quote) expect(p.price).toBe(published.quote.price);
    const [before, latest] = published.financials.annual.incomeStatements.slice(-2);
    const publishedGrowth = latest.revenue!.value / before.revenue!.value - 1;
    expect((100 * growth).toFixed(2)).toBe("0.19");
    const row = rows.find((r) => r.ticker === "PPG");
    if (published.quote) expect(row?.evEbitda).toBeCloseTo(ev / p.ebitda, 2);
    else expect([row?.price, row?.evEbitda]).toEqual([null, null]);
    expect(row?.growth).toBeCloseTo(publishedGrowth, 4);
    const historical = comparisonGroups(historicalRows);
    expect(historical.eligible).toBe(386);
    expect(historical.opposite).toHaveLength(131);
    expect(historical.review).toBe(31);
    const { eligible, opposite, review } = comparisonGroups(rows);
    // Compare the actual Terminal filter against the raw per-share comparisons above.
    const terminal = filter((await snapshot()).rows, { ...initial, position: "split" }, {}, "ticker", false);
    expect(terminal.eligible).toBe(eligible);
    expect(terminal.flagged).toBe(review);
    expect(terminal.visible.map(r => r.ticker)).toEqual(opposite.map(r => r.ticker).sort());
  }, 30000);

  it("distinguishes completed sessions from incomplete and unconfirmed weekly or monthly returns", () => {
    expect(periodClosed("2026-11-30", dec8)).toBe(true);
    expect(periodClosed("2026-12-07", dec8)).toBe(false);
    expect(periodClosed("2026-12-07", "2026-12-11")).toBe(false);
    expect(periodClosed("2026-12-07", "2026-12-11", "2026-12-11")).toBe(true);
    expect(periodClosed("2026-12-07", "2026-12-10", "2026-12-11")).toBe(false);
    expect(periodClosed("2026-12-07", "2026-12-11", "2026-12-10")).toBe(false);
    expect(periodClosed("2026-12-21", "2026-12-24", "2026-12-24")).toBe(true);
    expect(periodClosed("2026-12", "2026-12-30", "2026-12-31")).toBe(false);
    expect(periodClosed("2026-12", "2026-12-31", "2026-12-31")).toBe(true);
  });

  it("checks each observed beta through the saved close independently of the window label", () => {
    expect(prices.priceDate).toBe(ppg.quote.asOf);
    const records = Object.values(betas.betas);
    expect(records.length).toBeGreaterThan(0);
    const lastWeek = records.map(r => r.end).sort().at(-1);
    expect(lastWeek).toBe(betas.windowEnd);
    // The legacy December file has week-start labels and no confirmed endpoints.
    const endpoints = records.flatMap(r => r.sessionEnd ? [r.sessionEnd] : []);
    if (!endpoints.length) {
      expect(records).toHaveLength(531);
      expect(lastWeek).toBe("2026-11-30");
      expect(records.filter(r => Date.parse(r.end) + 6 * 86400000 > Date.parse(dec8))).toHaveLength(0);
    } else {
      expect(endpoints.sort().at(-1)).toBe(betas.windowSessionEnd);
    }
    const close = ppg.quote.asOf;
    const verify = (end: string, sessionEnd: string | undefined, monthly: boolean) => {
      const date = new Date(monthly ? end + "-01" : end);
      if (monthly) date.setUTCMonth(date.getUTCMonth() + 1, 0);
      else {
        expect(date.getUTCDay()).toBe(1);
        date.setUTCDate(date.getUTCDate() + 4);
      }
      const iso = () => date.toISOString().slice(0, 10);
      while (!isSession(iso())) date.setUTCDate(date.getUTCDate() - 1);
      if (sessionEnd !== undefined) {
        expect(sessionEnd).toBe(iso());
        expect(sessionEnd <= close).toBe(true);
      } else expect(iso() < close).toBe(true);
    };
    for (const r of records) {
      expect(r.observations).toBeGreaterThanOrEqual(52);
      if (r.monthly) expect(r.monthly.observations).toBeGreaterThanOrEqual(36);
      verify(r.end, r.sessionEnd, false);
      if (r.monthly) verify(r.monthly.end, r.monthly.sessionEnd, true);
      expect(betaAtClose(r, close)).toEqual(r);
    }
  });
});
