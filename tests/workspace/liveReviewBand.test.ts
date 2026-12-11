import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { headlineOn, defaultKnifeEdgeNote, knifeEdgeIn } from "@/workspace/headlineBand";
import { headlineWithComps } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";
import { liveReview } from "@/workspace/review";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/**
 * An edited model keeps the reviews of the headline's band and the default's knife-edge (outside review finding 2):
 * moving terminal growth from 2.50% to 2.51% had cleared both for Verizon and Newmont.
 */

async function edit(ticker: string, terminalGrowth: number) {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const inputs = { ...data.defaults, dcf: { ...data.defaults.dcf, terminalGrowthRate: terminalGrowth } };
  const filed = toHistoricalFinancials(data.company);
  const financials = adjustedFinancials(filed, inputs.ebitdaAdjustments);
  const results = evaluate(financials, data.quote, inputs);
  const price = data.quote?.price ?? null;
  const subject = peerFigures(financials, ticker, "LTM", price);
  const comps = compsFor(subject, inputs, {});
  const lens = liveReview(data.lens!, true, financials, results, data.quote, data.fieldNotes, data.company.warnings, (now) =>
    headlineOn(now, { financials, results, comps, subject, price, investmentsAsCash: inputs.investmentsAsCash }),
  );
  const lead = (l: typeof lens) =>
    headlineWithComps(l, { ltmEbitda: financials.ltm.incomeStatement?.ebitda ?? null, terminalShare: results.dcf.base.terminalValue.tvAsPctOfEV, dcfValue: results.dcf.base.impliedSharePrice }, comps.result.implied).lead;
  return { data, results, lens, lead, price };
}

describe("an edited model's review (finding 2)", () => {
  it("keeps Verizon's band review at terminal growth 2.51%, on the edited headline, without moving the lead", async () => {
    const start = await edit("VZ", 0.025);
    expect(start.data.lens!.review).toContain("is 2.02x the share price, outside 0.5x to 2x");
    const { results, lens, lead, price } = await edit("VZ", 0.0251);
    const value = results.dcf.base.impliedSharePrice;
    expect(value / price!).toBeGreaterThan(2.029);
    expect(lens.review).toContain(`The headline ($${value.toFixed(2)} a share) is 2.03x the share price, outside 0.5x to 2x`);
    expect(lens.reviewEdited).toBe(true);
    // The band alone is a review that leaves the lead where the figures put it.
    expect(lens.reviewKeepsLead).toBe(true);
    expect(lead(lens)).toBe("dcf");
    expect(lead(start.data.lens!)).toBe("dcf");
  });

  it("clears Verizon's band review when the edit brings the headline inside it", async () => {
    const { lens, results, price } = await edit("VZ", 0.0125);
    expect(results.dcf.base.impliedSharePrice / price!).toBeLessThan(2);
    expect(lens.review).toBeNull();
  });

  it("keeps Newmont's default knife-edge, labelled as the default's, at terminal growth 2.51%", async () => {
    const { data, lens, lead } = await edit("NEM", 0.0251);
    const sentence = knifeEdgeIn(data.lens!.review)!;
    expect(sentence).toContain("moves the headline from $56.82 to $106.35 a share (+87%)");
    expect(lens.review).toBe(defaultKnifeEdgeNote(sentence));
    expect(lens.review).toMatch(/^At the default assumptions, not rerun on the ones in use: Knife-edge:/);
    expect(lens.reviewEdited).toBe(true);
    expect(lens.reviewKeepsLead).toBe(true);
    expect(lead(lens)).toBe("dcf");
  });

  it("is untouched at the starting assumptions, and where the company was not opened under review", async () => {
    process.env.DATA_MODE = "demo";
    const loaded = await loadWorkspace("VZ");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    const lens = loaded.data.lens!;
    const financials = adjustedFinancials(toHistoricalFinancials(loaded.data.company), loaded.data.defaults.ebitdaAdjustments);
    const results = evaluate(financials, loaded.data.quote, loaded.data.defaults);
    expect(liveReview(lens, false, financials, results, loaded.data.quote)).toBe(lens);
    const clean = { ...lens, review: null };
    expect(liveReview(clean, true, financials, results, loaded.data.quote)).toBe(clean);
  });
});
