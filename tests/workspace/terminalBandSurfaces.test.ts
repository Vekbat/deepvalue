import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

/**
 * P5 (decision D3): the Terminal, the company page and the Excel workbook choose Alphabet's method from the same
 * recorded lead (UniverseEntry.terminalComps) under the same, saved assumptions. Its DCF rests 89.83% on its terminal
 * value, inside the 88% to 90% band, so the recorded lead alone decides: the DCF on the saved release, and the
 * comparables' EV / EBITDA had a release recorded them (one where the share went above 90%).
 */

const index = JSON.parse(readFileSync("src/data/universe/companies.json", "utf8"));

async function surfaces(ticker: string, terminalComps: boolean) {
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
  process.env.DATA_MODE = "demo";
  const { resolveDataSources } = await import("@/data/sources");
  const { loadWorkspace } = await import("@/workspace/load");
  const { modelRows } = await import("@/components/landing/screenData");
  const { headlineOn } = await import("@/workspace/headlineBand");
  const { buildWorkbook, SHEET } = await import("@/export/build");
  const { findSheet, shown } = await import("@/export/model");
  const { toHistoricalFinancials } = await import("@/data/model");
  const { adjustedFinancials } = await import("@/workspace/adjustments");
  const { evaluate } = await import("@/workspace/model");
  const { peerFigures } = await import("@/workspace/peers");
  const { compsFor, precedentsFor } = await import("@/workspace/relative");

  const loaded = await loadWorkspace(ticker, resolveDataSources({ DATA_MODE: "demo" }));
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const { data } = loaded;
  const { defaults, quote } = data;
  const price = quote?.price ?? null;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), defaults.ebitdaAdjustments);
  const results = evaluate(financials, quote, defaults);
  const subject = peerFigures(financials, data.company.identity.name, "LTM", price);
  const comps = compsFor(subject, defaults, data.peerSeed ?? {});
  const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
  // The company page: the Overview's headline (headlineBand.ts), from the lens the loader gives it.
  const page = headlineOn(data.lens, { financials, results, comps, subject, price, investmentsAsCash: defaults.investmentsAsCash }).headline;
  // The workbook the page exports, on the same inputs.
  const book = buildWorkbook({ ...data, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-11", savedData: true });
  const cover = findSheet(book, SHEET.cover);
  // The Terminal's row for the company, valued on the saved snapshot.
  const row = (await modelRows()).find((r) => r.ticker === ticker)!;
  return { lens: data.lens, share: results.dcf.base.terminalValue.tvAsPctOfEV, page, cover: { label: shown(cover.cells.get("A12")), value: shown(cover.cells.get("B12")) }, row };
}

describe("one recorded lead, three surfaces", () => {
  let savedDcf: number | null = null;
  it("leads Alphabet with the DCF everywhere on the saved release", async () => {
    const { lens, share, page, cover, row } = await surfaces("GOOGL", false);
    savedDcf = page.dcf;
    expect(lens?.terminalComps).toBeUndefined();
    expect(share).toBeGreaterThan(0.88);
    expect(share).toBeLessThan(0.9);
    expect(page.lead).toBe("dcf");
    expect(row.method).toBe("DCF");
    expect(cover.label).toBe("DCF value per share, recalculated");
    expect(row.value).toBeCloseTo(page.value!, 6);
    expect(cover.value as number).toBeCloseTo(page.value!, 6);
  }, 60_000);

  it("leads Alphabet with the comparables everywhere when a release recorded them", async () => {
    const { lens, share, page, cover, row } = await surfaces("GOOGL", true);
    expect(lens?.terminalComps).toBe(true);
    expect(share).toBeLessThan(0.9);
    expect(page).toMatchObject({ lead: "comps", multiple: "evEbitda" });
    expect(row.method).toBe("Peer EV / EBITDA");
    expect(cover.label).toBe("Headline per share from peer EV / EBITDA");
    expect(page.value).not.toBeNull();
    expect(row.value).toBeCloseTo(page.value!, 6);
    expect(cover.value as number).toBeCloseTo(page.value!, 6);
    // The DCF stays beside it, unchanged ($157.15 on the saved release).
    expect(savedDcf).toBeCloseTo(157.151296407, 6);
    expect(page.dcf).toBeCloseTo(savedDcf!, 9);
  }, 60_000);
});
