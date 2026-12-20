import verizon from "../fixtures/dec11/VZ.json";
import { historicalDcf, newmontChange, rollingDcf } from "../fixtures/dec2026";
import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { extremeReason, headlineOn, defaultKnifeEdgeNote, knifeEdgeIn } from "@/workspace/headlineBand";
import { headlineWithComps } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";
import { liveReview } from "@/workspace/review";
import { dcfGapDriver, outputChecks } from "@/data/universe/checks";

vi.mock("server-only", () => ({}));
// The classification, discount-rate and threshold examples are one historical release.
vi.mock("@/data/reference/yields.json", () => import("../fixtures/dec11/yields.json"));
vi.mock("@/data/reference/betas.json", () => import("../fixtures/dec11/betas.json"));
vi.mock("@/data/reference/peer-multiples.json", () => import("../fixtures/dec11/peer-multiples.json"));
vi.mock("@/data/universe/companies.json", () => import("../fixtures/dec11/companies.json"));
/**
 * Verizon at a fixture close, so the test reads the same on every weekly release. Its saved file's close is replaced by
 * one at which the default DCF headline is 2.02x the price: the band crossing finding 2 is about (2.02x on the Dec 8
 * review). The Dec 11 close gave 2.16x, and the Dec 18 close 1.9998x, inside the band with no review saved. The headline
 * itself does not depend on the close (rollingDcf has none), so the fixture fixes only where the release's own headline
 * sits against the band. Verizon opens under the review the universe report saves at that close (`reportReview`), in
 * place of the one the committed release saved. Newmont and both models’ market inputs also use the Dec 11 release.
 */
const VZ = vi.hoisted(() => ({ close: Number.NaN, review: null as string | null }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const readFile = (async (...args: Parameters<typeof fs.readFile>) => {
    const text = await fs.readFile(...args);
    if (String(args[0]).endsWith("/src/data/demo/NEM.json"))
      return fs.readFile(new URL("../fixtures/dec11/NEM.json", import.meta.url), "utf8");
    if (!String(args[0]).endsWith("/src/data/demo/VZ.json")) return text;
    if (!Number.isFinite(VZ.close)) throw new Error("Verizon's fixture close is not set");
    const saved = verizon;
    return JSON.stringify({ ...saved, quote: { ...saved.quote, price: VZ.close } });
  }) as typeof fs.readFile;
  return { ...fs, readFile, default: { ...fs, readFile } };
});
vi.mock("@/data/universe", async (original) => {
  const universe = await original<typeof import("@/data/universe")>();
  const universeEntry = (ticker: string) => {
    const entry = universe.universeEntry(ticker);
    if (entry?.ticker !== "VZ" || VZ.review === null) return entry;
    return { ...entry, state: "covered-with-review", review: VZ.review, reviewKeepsLead: true };
  };
  return { ...universe, universeEntry };
});
const { loadWorkspace } = await import("@/workspace/load");
VZ.close = Math.round((rollingDcf("VZ", verizon.quote.asOf).value / 2.02) * 100) / 100;

/**
 * The review the universe report saves for Verizon at the fixture close (scripts/universe/report.ts, modelChecks and
 * extremeReason): with no output check failed, the default headline's distance from the price, named with the DCF's
 * largest driver, and the lead left where the figures put it. Read before the fixture review is set, so Verizon's lens
 * here is the one the report reads its headline on.
 */
async function reportReview(): Promise<string> {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace("VZ");
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const { company, defaults, quote, lens } = loaded.data;
  if (quote?.price !== VZ.close) throw new Error("Verizon did not open at the fixture close");
  const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
  const results = evaluate(financials, quote, defaults);
  const subject = peerFigures(financials, "VZ", "LTM", quote.price);
  const comps = compsFor(subject, defaults, {});
  const { headline, evToEbitda } = headlineOn(lens, { financials, results, comps, subject, price: quote.price, investmentsAsCash: defaults.investmentsAsCash });
  const acquisitionSinceYearEnd = company.warnings.some((w) => w.code === "acquisition-since-year-end");
  const failed = outputChecks({ results, quote, evToEbitda, acquisitionSinceYearEnd });
  if (failed.length > 0) throw new Error(`Verizon's default figures fail an output check at the fixture close: ${failed.map((c) => c.reason).join(" ")}`);
  const review = extremeReason(headline, quote.price, null, dcfGapDriver({ results, quote, evToEbitda, acquisitionSinceYearEnd })?.text ?? null);
  if (!review) throw new Error("Verizon's default headline is inside the band at the fixture close");
  return review;
}
VZ.review = await reportReview();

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
  it("preserves the original Verizon band crossing before rounding and Newmont's default review", () => {
    const { value, price } = historicalDcf("VZ");
    const headline = { lead: "dcf", multiple: "evEbitda", value, dcf: value, comps: null } as const;
    expect(extremeReason(headline, price, null)).toContain("is 2.02x the share price, outside 0.5x to 2x");
    const edited = historicalDcf("VZ", 0.0251).value;
    expect(edited / price).toBeGreaterThan(2.029);
    expect(extremeReason({ ...headline, value: edited, dcf: edited }, price, null)).toContain("is 2.03x the share price");
    const review = "Knife-edge: a one-off year's margin gap (ONE_OFF_MARGIN_GAP, engines/shared/defaults.ts) at 0.9 times moves the headline from $60.68 to $110.84 a share (+83%), so the classification it rests on is a close call.";
    expect(knifeEdgeIn(review)).toContain("moves the headline from $60.68 to $110.84 a share (+83%)");
    expect(defaultKnifeEdgeNote(review)).toBe("At the default assumptions, not rerun on the ones in use: " + review);
  });

  it("keeps Verizon's band review at terminal growth 2.51%, on the edited headline, without moving the lead", async () => {
    const start = await edit("VZ", 0.025);
    const { asOf: close } = verizon.quote;
    const savedClose = VZ.close;
    expect(start.data.quote).toMatchObject({ asOf: close, price: savedClose });
    expect(savedClose).toBeGreaterThan(0);
    const base = rollingDcf("VZ", close);
    const edited = rollingDcf("VZ", close, 0.0251);
    const band = (v: number) =>
      `The headline ($${v.toFixed(2)} a share) is ${(v / savedClose).toFixed(2)}x the share price, outside 0.5x to 2x`;
    expect(start.data.lens!.review).toContain(band(base.value));
    const { results, lens, lead, price } = await edit("VZ", 0.0251);
    const value = results.dcf.base.impliedSharePrice;
    expect(price).toBe(savedClose);
    expect(value).toBeCloseTo(edited.value, 9);
    expect(value / price!).toBeGreaterThan(2);
    expect(lens.review).toContain(band(edited.value));
    expect(lens.reviewEdited).toBe(true);
    // The band alone is a review that leaves the lead where the figures put it.
    expect(lens.reviewKeepsLead).toBe(true);
    expect(lead(lens)).toBe("dcf");
    expect(lead(start.data.lens!)).toBe("dcf");
  });

  it("clears Verizon's band review when the edit brings the headline inside it", async () => {
    const { data, lens, results, price } = await edit("VZ", 0.0125);
    // Opened under the band review, so clearing it is the edit's doing.
    expect(data.lens!.review).toBe(VZ.review);
    expect(results.dcf.base.impliedSharePrice / price!).toBeLessThan(2);
    expect(lens.review).toBeNull();
  });

  it("keeps Newmont's default knife-edge, labelled as the default's, at terminal growth 2.51%", async () => {
    const { data, lens, lead } = await edit("NEM", 0.0251);
    const sentence = knifeEdgeIn(data.lens!.review)!;
    expect(sentence).toContain(newmontChange(data.quote!.asOf).line);
    expect(sentence).not.toContain(`from $${rollingDcf("NEM", data.quote!.asOf, 0.0251).value.toFixed(2)} `);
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
