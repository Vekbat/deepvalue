import { readFileSync } from "node:fs";
import { join } from "node:path";
import { currentComps, historicalComps } from "../helpers/refreshPeers";
import { historicalDcf, newmontChange, rollingDcf } from "../fixtures/dec2026";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { toHistoricalFinancials } from "@/data/model";
import { withThresholdScales } from "@/engines/shared/thresholds";
import { recurringCharge } from "@/workspace/adjustments";
import { dcfGapDriver } from "@/data/universe/checks";
import { adjustedFinancials } from "@/workspace/adjustments";
import { ratioText } from "@/workspace/kinds/shared";
import { headlineLens, headlineWithComps, type CompanyLens } from "@/workspace/lens";
import { assembleWorkspace } from "@/workspace/load";
import { evaluate } from "@/workspace/model";

vi.mock("server-only", () => ({}));
// The classification, discount-rate and threshold examples are one historical release.
// headlineOf rebuilds Take-Two's five peers directly from their filings, even
// when the independent median reads the peer artifact. Use the same close for both.
vi.mock("@/data/providers/demo", async original => {
  const { dec11Snapshot } = await import("../fixtures/dec11");
  return { ...await original<typeof import("@/data/providers/demo")>(), loadSnapshot: async (ticker: string) => dec11Snapshot(ticker) };
});
vi.mock("@/data/reference/yields.json", () => import("../fixtures/dec11/yields.json"));
vi.mock("@/data/reference/betas.json", () => import("../fixtures/dec11/betas.json"));
vi.mock("@/data/reference/peer-multiples.json", () => import("../fixtures/dec11/peer-multiples.json"));
vi.mock("@/data/universe/companies.json", () => import("../fixtures/dec11/companies.json"));
const { extremeReason, headlineOf, knifeEdge, knifeEdgeReason, STABILITY_SWING } = await import("../../scripts/universe/stability");

/**
 * The universe report's stability check: each classification threshold at 0.9 and 1.1 times, and the charges added back
 * at 95% and 105%. Newmont's and Twilio's values swung on a median of 24m and 15m of restructuring before the recurrence
 * test had a materiality floor and the classification tests read every charge in full.
 */

const same = (lens: CompanyLens | undefined): CompanyLens | undefined => lens;
const dcfLead = { lead: "dcf", multiple: "evEbitda" } as const;

beforeAll(() => {
  process.env.DATA_MODE = "demo";
});

describe("Newmont: a one-off year on the line", () => {
  it("no longer counts its 4m to 186m of restructuring as recurring, so its DCF is the one before the rule", async () => {
    const snapshot = await loadSnapshot("NEM");
    expect(recurringCharge(toHistoricalFinancials(snapshot.financials), "restructuring")).toBeNull();
    const base = await headlineOf(snapshot, same);
    expect(base.lead).toBe("dcf");
    expect(historicalDcf("NEM").value).toBeCloseTo(60.6837, 3);
    expect(base.value!).toBeCloseTo(rollingDcf("NEM", snapshot.quote!.asOf).value, 9);
  });

  it("is a knife-edge: FY2023's margin sits on the one-off line, so a tenth off the gap nearly doubles the value", async () => {
    const snapshot = await loadSnapshot("NEM");
    const base = await headlineOf(snapshot, same);
    const edge = (await knifeEdge(snapshot, base, same))!;
    expect(edge).toMatchObject({ rule: "oneOffMarginGap", scale: 0.9 });
    expect(edge.swing).toBeGreaterThan(STABILITY_SWING);
    const expected = newmontChange(snapshot.quote!.asOf);
    expect(edge.from).toBeCloseTo(expected.from, 9);
    expect(edge.to).toBeCloseTo(expected.to, 9);
    expect(edge.swing).toBeCloseTo(expected.swing, 9);
    expect(knifeEdgeReason(edge)).toMatch(/^Knife-edge: a one-off year's margin gap .* at 0\.9 times /);
    expect(knifeEdgeReason(edge)).toContain(expected.line);
    const from = historicalDcf("NEM").value;
    const to = historicalDcf("NEMAlternative").value;
    expect(knifeEdgeReason({ ...edge, from, to, swing: to / from - 1 })).toMatch(/^Knife-edge: a one-off year's margin gap .* at 0\.9 times moves the headline from \$60\.68 to \$110\.84 a share \(\+83%\)/);
    // The add-backs moved 5% either way cross the same line one way only.
    const lower = await withThresholdScales({ addBacks: 0.95 }, () => headlineOf(snapshot, same, dcfLead));
    const higher = await withThresholdScales({ addBacks: 1.05 }, () => headlineOf(snapshot, same, dcfLead));
    expect(lower.value! / base.value! - 1).toBeGreaterThan(STABILITY_SWING);
    expect(Math.abs(higher.value! / base.value! - 1)).toBeLessThan(0.1);
  });
});

describe("Twilio: the turned-profitable test", () => {
  it("no longer counts its 13m and 15m years as recurring restructuring, so its DCF is the one before the rule", async () => {
    const snapshot = await loadSnapshot("TWLO");
    expect(recurringCharge(toHistoricalFinancials(snapshot.financials), "restructuring")).toBeNull();
    const dcf = await headlineOf(snapshot, same, dcfLead);
    expect(historicalDcf("TWLO").value).toBeCloseTo(24.70654, 1);
    expect(dcf.value!).toBeCloseTo(rollingDcf("TWLO", snapshot.quote!.asOf).value, 9);
  });

  it("keeps the DCF lead through a large price gap and reports the margin threshold sensitivity", async () => {
    const snapshot = await loadSnapshot("TWLO");
    const base = await headlineOf(snapshot, same);
    expect(base.lead).toBe("dcf");
    expect(await knifeEdge(snapshot, base, same)).toMatchObject({ scale: 1.1 });
    // The DCF alone: a 3-year margin at 0.252 of the latest sits on the 0.25 line.
    const moved = await withThresholdScales({ latestMarginShare: 1.1 }, () => headlineOf(snapshot, same, dcfLead));
    const expected = rollingDcf("TWLO", snapshot.quote!.asOf).value;
    expect(moved.value! / expected - 1).toBeGreaterThan(1);
    const scaledDown = await withThresholdScales({ latestMarginShare: 0.9 }, () => headlineOf(snapshot, same, dcfLead));
    expect(scaledDown.value!).toBeCloseTo(expected, 9);
  });
});

describe("a review from the stability or extremes check keeps the lead method", () => {
  it("leads with the DCF under a knife-edge review, and with the comparables under a check's review", () => {
    const lens: CompanyLens = { utility: false, managedCare: false, review: "Knife-edge: …", reviewKeepsLead: true };
    expect(headlineLens(lens, { ltmEbitda: 1, terminalShare: 0.6 }).lead).toBe("dcf");
    expect(headlineLens({ ...lens, reviewKeepsLead: false }, { ltmEbitda: 1, terminalShare: 0.6 }).lead).toBe("comps");
  });

  it("names a headline outside half to twice the price with the figure that drives it", () => {
    const comps = { lead: "comps", multiple: "evEbitda", value: 292.7, dcf: 10, comps: { multiple: 20.5, own: 3.6, measure: 3e9 } } as const;
    expect(extremeReason(comps, 36.36, null)).toBe(
      "The headline ($292.70 a share) is 8.05x the share price on the comparables: the peers' median EV / EBITDA of 20.5x against the 3.6x the market pays for the company's own EBITDA over the last twelve months.",
    );
    expect(extremeReason({ ...comps, value: 50 }, 36.36, null)).toBeNull();
    expect(extremeReason({ ...comps, value: -1.18 }, 237.24, null)).toMatch(/^The headline \(\$-1\.18 a share\) gives no positive value for the shares/);
    // Inside the DCF check's third to three times but outside half to twice: the DCF's driver is named, the lead kept.
    const dcf = { lead: "dcf", multiple: "evEbitda", value: 60.33, dcf: 60.33, comps: null } as const;
    expect(extremeReason(dcf, 25.34, null, "the discount rate is 6.9%, 4.4 points above terminal growth")).toBe(
      "The headline ($60.33 a share) is 2.38x the share price, outside 0.5x to 2x: the discount rate is 6.9%, 4.4 points above terminal growth.",
    );
    expect(extremeReason(dcf, 40, null, "anything")).toBeNull(); // 1.51x
  });
});

describe("the band check and its words agree", () => {
  it("shows a ratio to the precision the check compares it at", () => {
    const band = { low: 0.5, high: 2 };
    expect(ratioText(0.4992, band)).toBe("0.499"); // outside, so not 0.50
    expect(ratioText(0.4996, band)).toBe("0.4996");
    expect(ratioText(0.5004, band)).toBe("0.50"); // inside, and 0.50 is inside
    expect(ratioText(2.004, band)).toBe("2.004");
    expect(ratioText(0.47, band)).toBe("0.47");
    expect(ratioText(0.3298, { low: 0.33, high: 3 })).toBe("0.3298"); // 0.33 and 0.330 would read inside
    const dcf = { lead: "dcf", multiple: "evEbitda", value: 49.92, dcf: 49.92, comps: null } as const;
    expect(extremeReason(dcf, 100, null, "x")).toMatch(/^The headline \(\$49\.92 a share\) is 0\.499x the share price, outside 0\.5x to 2x/);
    expect(extremeReason({ ...dcf, value: 50.04 }, 100, null, "x")).toBeNull();
  });
});

describe("comparables that give no positive value are not meaningful", () => {
  const lens: CompanyLens = { utility: false, managedCare: false, review: "A check failed.", reviewKeepsLead: false };

  it("leads with the DCF where it is positive, and with nothing where it is not", () => {
    const figures = { ltmEbitda: 15e6, terminalShare: 0.8 };
    expect(headlineLens(lens, { ...figures, compsValue: 50, dcfValue: 37.78 })).toMatchObject({ lead: "comps", notMeaningful: null });
    const dcf = headlineLens(lens, { ...figures, compsValue: -1.18, dcfValue: 37.78 });
    expect(dcf).toMatchObject({ lead: "dcf", reason: null });
    expect(dcf.notMeaningful).toBe(
      "The comparables' value is not meaningful (−$1.18 a share on the peers' median EV / EBITDA): EBITDA over the last twelve months does not cover the net debt and other claims ahead of the shares, so the DCF leads.",
    );
    const none = headlineLens(lens, { ...figures, compsValue: 0, dcfValue: -4 });
    expect(none.lead).toBe("none");
    expect(none.notMeaningful).toMatch(/and the DCF gives no positive value either \(−\$4\.00 a share\), so there is no value for the shares\.$/);
    // The page reads the comparables' median on the multiple the lens leads with.
    expect(headlineWithComps(lens, { ...figures, dcfValue: 37.78 }, [{ kind: "evEbitda", mid: { perShare: -1.18 } }]).lead).toBe("dcf");
    expect(headlineWithComps(lens, { ...figures, dcfValue: 37.78 }, [{ kind: "evEbitda", mid: { perShare: null } }]).lead).toBe("comps");
  });

  it("Take-Two: a thin EBITDA denominator alone cannot displace the DCF", async () => {
    const snapshot = await loadSnapshot("TTWO");
    const independent = await headlineOf(snapshot, same);
    expect(independent.lead).toBe("dcf");
    expect(independent.notMeaningful).toBeUndefined();
    const base = await headlineOf(snapshot, lens => lens && ({ ...lens, reviewKeepsLead: false }));
    expect(base.lead).toBe("dcf");
    expect(base.value).toBe(base.dcf);
    expect(base.value!).toBeGreaterThan(0);
    const prior = historicalComps("TTWO");
    expect(prior.value).toBeCloseTo(-1.18, 2);
    const current = currentComps("TTWO");
    expect(current.value).toBeLessThan(0);
    expect(base.comps?.multiple).toBeCloseTo(current.median, 10);
    expect(base.notMeaningful).toBe(
      "The comparables' value is not meaningful (−$" + Math.abs(current.value).toFixed(2) +
      " a share on the peers' median EV / EBITDA): EBITDA over the last twelve months does not cover the net debt and other claims ahead of the shares, so the DCF leads.",
    );
  });
});

describe("the DCF's driver for a headline outside half to twice the price", () => {
  // Each company as the Dec 11 release saved it, statements and close (tests/fixtures/stability, byte for byte): the gaps
  // are measured against the price, so a later close reorders them (PulteGroup at the Dec 18 close of $113.96 traded at
  // 8.6x EBITDA, and the market multiple became its largest gap). The market inputs are frozen at Dec 11 too.
  const saved = (ticker: string) => JSON.parse(readFileSync(join(__dirname, "../fixtures/stability", ticker + "-2026-12-11.json"), "utf8")) as
    Awaited<ReturnType<typeof loadSnapshot>>;
  it("names the largest gap for PulteGroup (margin path) and Kraft Heinz (discount rate)", async () => {
    const driver = async (ticker: string) => {
      const snapshot = saved(ticker);
      expect([snapshot.quote?.asOf, snapshot.financials.identity.ticker]).toEqual(["2026-12-11", ticker]);
      const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
      const results = evaluate(adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments), snapshot.quote, data.defaults);
      return dcfGapDriver({ results, quote: snapshot.quote });
    };
    expect(await driver("PHM")).toMatchObject({ driver: "margin", text: expect.stringMatching(/^the forecast's EBITDA margin rises from 15\.6% /) });
    expect(await driver("KHC")).toMatchObject({ driver: "discountRate", text: "the discount rate is 6.7%, 4.2 points above terminal growth" });
  });
});
