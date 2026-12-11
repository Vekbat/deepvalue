// The figures the parts companies state only in their 10-K text (src/data/sector/text/parts-text.json): each quote is
// found word for word in the filing where the shared EDGAR cache holds it (skipped where it does not, as on CI), a
// figure the filing does not state is left empty and says so, and the spec's part notes carry that note.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import { filingWords } from "@/data/sector/text/filingWords";
import { PARTS_TEXT, partsTextFor, partsTextForm, partsTextLatest } from "@/data/sector/text/partsText";
import { partsSpec } from "@/workspace/kinds/parts";
import type { KindContext } from "@/workspace/kinds/types";

const grouped = (value: number): string => Math.round(value).toLocaleString("en-US");

describe("parts text figures", () => {
  it("cite a 10-K's primary document, its accession and the period, with a note", () => {
    expect(PARTS_TEXT.length).toBeGreaterThan(0);
    for (const entry of PARTS_TEXT) {
      expect(entry.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
      const folder = entry.accession.replace(/-/g, "");
      expect(entry.document).toMatch(new RegExp(`^https://www\\.sec\\.gov/Archives/edgar/data/\\d+/${folder}/[a-z0-9-]+\\.htm$`));
      expect(entry.period).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.quote.length).toBeGreaterThan(20);
      expect(entry.note.length).toBeGreaterThan(20);
    }
  });

  it("quote words that state each figure given (in thousands, millions or billions, a count of shares, or in a table's brackets or column), and leave a figure not stated empty", () => {
    for (const entry of PARTS_TEXT) {
      if (entry.value === null) {
        expect(entry.note, entry.figure).toMatch(/states no .*Left empty, not estimated\.$/);
        continue;
      }
      const words = ` ${entry.quote.replace(/\$ /g, "$")} `;
      const stated =
        entry.unit === "shares"
          ? entry.quote.includes(`${(entry.value / 1e6).toFixed(1)} million shares`)
          : [grouped(entry.value / 1e3), grouped(entry.value / 1e6)].some((figure) => words.includes(`$${figure}`) || words.includes(`(${figure})`) || words.includes(` ${figure} `)) ||
            entry.quote.includes(`$${entry.value / 1e9} billion`);
      expect(stated, `${entry.ticker} ${entry.figure}`).toBe(true);
    }
  });

  it("says KKR states neither Global Atlantic's book nor its net accrued carried interest (worked from the gross and the carry pool)", () => {
    expect(partsTextFor("KKR", "ownedInsurerBook")).toMatchObject({ value: null, accession: "0001404912-26-000007", period: "2025-12-31" });
    expect(partsTextFor("kkr", "accruedPerformanceFees")).toMatchObject({ value: null });
    // The latest stated of a figure, and the form it is read from.
    const book = partsTextLatest("KKR", "bookValue")!;
    expect(book).toMatchObject({ period: "2026-09-30", value: 35_512_081_000, accession: "0001404912-26-000034" });
    expect(partsTextForm(book)).toBe("10-Q");
    expect(partsTextForm(PARTS_TEXT.find((e) => e.ticker === "KKR" && e.figure === "bookValue" && e.period === "2025-12-31")!)).toBe("10-K");
    expect(partsTextLatest("BX", "bookValue")).toBeNull();
    expect(partsTextFor("KKR", "accruedPerformanceFees")!.note).toMatch(/the net is worked from those two/);
    expect(partsTextFor("BX", "ownedInsurerBook")).toBeNull();
  });
});

describe("the spec's part notes", () => {
  const company = (JSON.parse(readFileSync(new URL("../../../src/data/demo/KKR.json", import.meta.url), "utf8")) as { financials: CompanyFinancials }).financials;
  const context: KindContext = {
    ticker: "KKR",
    group: "Asset Management & Custody Banks",
    deals: [],
    reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "None", peers: [], peerFigures: {} },
  };
  const defaults = partsSpec.defaults(company, null, context);
  const results = partsSpec.evaluate(company, null, defaults.settings, context);

  it("say why KKR's insurer has no figure, citing the 10-K, and value its carry from the stated gross less the carry pool", () => {
    const insurer = results.valuation.parts.find((p) => p.id === "insurance")!;
    expect(insurer.method).toBe("insurer");
    expect(insurer.metric).toBeNull();
    expect(insurer.included).toBe(false);
    expect(defaults.fieldNotes!["part:insurance"]).toMatch(/states no book value or equity for Global Atlantic.*0001404912-26-000007/);
    const carry = results.valuation.parts.find((p) => p.id === "performanceFees")!;
    expect(carry.metric!.value).toBe(9_605_000_000 - 6_977_207_000);
    expect(carry.value).toBeCloseTo((9_605_000_000 - 6_977_207_000) * 0.7, 0);
  });
});

// The filings themselves, from the shared EDGAR cache where this machine has one (filled through the lock).
const cacheDirs = [process.env.EDGAR_CACHE_DIR, join(homedir(), "deepvalue-work", "edgar-cache"), join(tmpdir(), "deepvalue-edgar-cache")].filter(
  (dir): dir is string => typeof dir === "string" && dir.length > 0,
);
const cached = (url: string): string | null => {
  const name = `${createHash("sha256").update(url).digest("hex").slice(0, 32)}.json`;
  for (const dir of cacheDirs) {
    const path = join(dir, name);
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as string;
  }
  return null;
};

describe("parts text figures against the filings", () => {
  for (const document of [...new Set(PARTS_TEXT.map((entry) => entry.document))]) {
    const html = cached(document);
    it.skipIf(html === null)(`finds every quote word for word in ${document.split("/").at(-1)}`, () => {
      const words = filingWords(html!);
      for (const entry of PARTS_TEXT.filter((e) => e.document === document)) expect(words.includes(entry.quote), `${entry.ticker} ${entry.figure}`).toBe(true);
    });
  }
});
