import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { TERMINAL_SHARE_BAND } from "@/workspace/lens";
import { BAND_CANDIDATES } from "../helpers/bandSubject";

/**
 * P5 (decision D3): the Terminal, the company page and the Excel workbook choose a company's method from the same
 * recorded lead (UniverseEntry.terminalComps) under the same assumptions. Inside the 88% to 90% band the recorded lead
 * alone decides: the DCF where the last release published it, the comparables' EV / EBITDA where it published them.
 *
 * Any release's shares differ, so the test puts its company inside the band itself: it moves the saved US Treasury
 * yield, which every surface reads, until the DCF rests 89% on its terminal value (Alphabet on the Dec 11, 2026
 * release needed no move: 89.83%).
 */

const index = JSON.parse(readFileSync("src/data/universe/companies.json", "utf8"));
const yields = JSON.parse(readFileSync("src/data/reference/yields.json", "utf8"));

/** A fresh module graph that reads `ticker`'s recorded lead as given and the US Treasury yield moved by `shift`. */
async function modules(ticker: string, terminalComps: boolean, shift: number) {
  vi.resetModules();
  vi.doMock("server-only", () => ({}));
  vi.doMock("@/data/universe/companies.json", () => ({
    default: { ...index, entries: index.entries.map((e: { ticker: string }) => {
      if (e.ticker !== ticker) return e;
      const entry: { ticker: string; terminalComps?: boolean } = { ...e };
      if (terminalComps) entry.terminalComps = true;
      else delete entry.terminalComps;
      return entry;
    }) },
  }));
  vi.doMock("@/data/reference/yields.json", () => ({ default: { ...yields, USD: { ...yields.USD, value: yields.USD.value + shift } } }));
  process.env.DATA_MODE = "demo";
  const { resolveDataSources } = await import("@/data/sources");
  const { loadWorkspace } = await import("@/workspace/load");
  const { toHistoricalFinancials } = await import("@/data/model");
  const { adjustedFinancials } = await import("@/workspace/adjustments");
  const { evaluate } = await import("@/workspace/model");
  const { bandEligible } = await import("../helpers/bandSubject");
  const loaded = await loadWorkspace(ticker, resolveDataSources({ DATA_MODE: "demo" }));
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const { data } = loaded;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  const results = evaluate(financials, data.quote, data.defaults);
  return { data, financials, results, share: results.dcf.base.terminalValue.tvAsPctOfEV, eligible: bandEligible(data) };
}

/** The subject and the Treasury move that puts its terminal share at 89%, by the secant method on the full loader. */
async function inBand() {
  for (const ticker of BAND_CANDIDATES) {
    const saved = await modules(ticker, false, 0);
    if (!saved.eligible) continue;
    const target = 0.89;
    let [x0, y0] = [0, saved.share - target];
    let [x1, y1] = [0.001, (await modules(ticker, false, 0.001)).share - target];
    for (let n = 0; n < 8 && Math.abs(y0) > 0.002; n++) {
      const x2 = x1 - (y1 * (x1 - x0)) / (y1 - y0);
      [x0, y0] = [x1, y1];
      [x1, y1] = [x2, (await modules(ticker, false, x2)).share - target];
      [x0, y0, x1, y1] = Math.abs(y1) < Math.abs(y0) ? [x1, y1, x0, y0] : [x0, y0, x1, y1];
    }
    if (Math.abs(y0) <= 0.002) return { ticker, shift: x0 };
  }
  throw new Error("No candidate company can be put inside the band: " + BAND_CANDIDATES.join(", "));
}

async function surfaces(ticker: string, terminalComps: boolean, shift: number) {
  const { data, financials, results, share } = await modules(ticker, terminalComps, shift);
  const { modelRows } = await import("@/components/landing/screenData");
  const { headlineOn } = await import("@/workspace/headlineBand");
  const { buildWorkbook, SHEET } = await import("@/export/build");
  const { findSheet, shown } = await import("@/export/model");
  const { peerFigures } = await import("@/workspace/peers");
  const { compsFor, precedentsFor } = await import("@/workspace/relative");
  const { defaults, quote } = data;
  const price = quote?.price ?? null;
  const subject = peerFigures(financials, data.company.identity.name, "LTM", price);
  const comps = compsFor(subject, defaults, data.peerSeed ?? {});
  const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
  // The company page: the Overview's headline (headlineBand.ts), from the lens the loader gives it.
  const page = headlineOn(data.lens, { financials, results, comps, subject, price, investmentsAsCash: defaults.investmentsAsCash }).headline;
  // The workbook the page exports, on the same inputs.
  const book = buildWorkbook({ ...data, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-11", savedData: true });
  const cover = findSheet(book, SHEET.cover);
  // The Terminal's row for the company, valued on the same saved snapshot and yield.
  const row = (await modelRows()).find((r) => r.ticker === ticker)!;
  return { lens: data.lens, riskFree: defaults.dcf.riskFreeRate, share, page, cover: { label: shown(cover.cells.get("A12")), value: shown(cover.cells.get("B12")) }, row };
}

describe("one recorded lead, three surfaces", async () => {
  const { ticker, shift } = await inBand();
  const [dcf, comps] = [await surfaces(ticker, false, shift), await surfaces(ticker, true, shift)];

  it("puts the company inside the band on the same assumptions for both recorded leads", () => {
    for (const side of [dcf, comps]) {
      expect(side.share, ticker).toBeGreaterThan(TERMINAL_SHARE_BAND.low);
      expect(side.share, ticker).toBeLessThan(TERMINAL_SHARE_BAND.high);
    }
    expect(comps.riskFree).toBe(dcf.riskFree);
    expect(comps.share).toBe(dcf.share);
  });

  it("leads with the DCF everywhere where the last release published it", () => {
    expect(dcf.lens?.terminalComps).toBeUndefined();
    expect(dcf.page.lead).toBe("dcf");
    expect(dcf.row.method).toBe("DCF");
    expect(dcf.cover.label).toBe("DCF value per share, recalculated");
    expect(dcf.row.value).toBeCloseTo(dcf.page.value!, 6);
    expect(dcf.cover.value as number).toBeCloseTo(dcf.page.value!, 6);
  });

  it("leads with the comparables everywhere where the last release published them", () => {
    expect(comps.lens?.terminalComps).toBe(true);
    expect(comps.page).toMatchObject({ lead: "comps", multiple: "evEbitda" });
    expect(comps.row.method).toBe("Peer EV / EBITDA");
    expect(comps.cover.label).toBe("Headline per share from peer EV / EBITDA");
    expect(comps.page.value).not.toBeNull();
    expect(comps.row.value).toBeCloseTo(comps.page.value!, 6);
    expect(comps.cover.value as number).toBeCloseTo(comps.page.value!, 6);
    // The DCF stays beside it, unchanged by the recorded lead.
    expect(comps.page.dcf).toBeCloseTo(dcf.page.dcf!, 9);
  });
});
