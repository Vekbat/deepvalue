import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { toHistoricalFinancials } from "@/data/model";
import { withThresholdScales } from "@/engines/shared/thresholds";
import { recurringCharge } from "@/workspace/adjustments";
import { headlineLens, type CompanyLens } from "@/workspace/lens";

vi.mock("server-only", () => ({}));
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
    expect(base.value!).toBeCloseTo(56.82, 1);
  });

  it("is a knife-edge: FY2023's margin sits on the one-off line, so a tenth off the gap nearly doubles the value", async () => {
    const snapshot = await loadSnapshot("NEM");
    const base = await headlineOf(snapshot, same);
    const edge = (await knifeEdge(snapshot, base, same))!;
    expect(edge).toMatchObject({ rule: "oneOffMarginGap", scale: 0.9 });
    expect(edge.swing).toBeGreaterThan(STABILITY_SWING);
    expect(knifeEdgeReason(edge)).toMatch(/^Knife-edge: a one-off year's margin gap .* at 0\.9 times moves the headline from \$56\.82 to \$106\.\d\d a share \(\+87%\)/);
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
    expect(dcf.value!).toBeCloseTo(28.95, 1);
  });

  it("holds its comparables headline whatever the thresholds do, though its DCF moves on the turned-profitable share", async () => {
    const snapshot = await loadSnapshot("TWLO");
    const base = await headlineOf(snapshot, same);
    expect(base.lead).toBe("comps");
    expect(await knifeEdge(snapshot, base, same)).toBeNull();
    // The DCF alone: a 3-year margin at 0.252 of the latest sits on the 0.25 line.
    const moved = await withThresholdScales({ latestMarginShare: 1.1 }, () => headlineOf(snapshot, same, dcfLead));
    expect(moved.value! / 28.95 - 1).toBeGreaterThan(1);
    const scaledDown = await withThresholdScales({ latestMarginShare: 0.9 }, () => headlineOf(snapshot, same, dcfLead));
    expect(scaledDown.value!).toBeCloseTo(28.95, 1);
  });
});

describe("a review from the stability or extremes check keeps the lead method", () => {
  it("leads with the DCF under a knife-edge review, and with the comparables under a check's review", () => {
    const lens: CompanyLens = { utility: false, managedCare: false, review: "Knife-edge: …", reviewKeepsLead: true };
    expect(headlineLens(lens, { ltmEbitda: 1, terminalShare: 0.6 }).lead).toBe("dcf");
    expect(headlineLens({ ...lens, reviewKeepsLead: false }, { ltmEbitda: 1, terminalShare: 0.6 }).lead).toBe("comps");
  });

  it("names a headline outside a third to three times the price with the figure that drives it", () => {
    const comps = { lead: "comps", multiple: "evEbitda", value: 292.7, dcf: 10, comps: { multiple: 20.5, own: 3.6, measure: 3e9 } } as const;
    expect(extremeReason(comps, 36.36, null)).toBe(
      "The headline ($292.70 a share) is 8.05x the share price on the comparables: the peers' median EV / EBITDA of 20.5x against the 3.6x the market pays for the company's own EBITDA over the last twelve months.",
    );
    expect(extremeReason({ ...comps, value: 50 }, 36.36, null)).toBeNull();
    expect(extremeReason({ ...comps, value: -1.18 }, 237.24, null)).toMatch(/^The headline \(\$-1\.18 a share\) gives no positive value for the shares/);
  });
});
