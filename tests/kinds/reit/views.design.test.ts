// The REIT views' design rules (the K11 design review): every memo figure fits a phone's figure column and every
// sentence is given in words, and the rest of the review's rules as they are added. Run on every saved REIT.

import UNIVERSE_FOR_REITS from "@/data/universe/companies.json";
import { companyKind } from "@/data/kinds";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import peerFile from "@/data/reference/kind-peer-figures.json";
import { universeEntry } from "@/data/universe";
import { reitSpec } from "@/workspace/kinds/reit";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import { isMemoFigure, keyFigureRows, memoRows, memoWords, mergeRepeatedNotes, methodRows, plainLabel, REIT_TERMS } from "@/components/tabs/reit/overviewTables";
import { isOmittedLineWarning, NOT_A_REIT_STATEMENT_LINE, reitStatementRows } from "@/components/tabs/reit/lines";
import { buildReitWorkbook, REIT_SHEET } from "@/export/kinds/reit";
import { findSheet, shown } from "@/export/model";
import { caveatsFor } from "@/workspace/caveats";
import { statementTables } from "@/workspace/tables/statements";

const REIT_SET = new Set(UNIVERSE_FOR_REITS.entries.filter((e) => companyKind(e) === "reit").map((e) => e.ticker));
const SAVED = (peerFile as unknown as { companies: Record<string, KindPeerFigures> }).companies;
// The file holds every built kind's companies: the REITs are those of kind "reit".
const TICKERS = Object.keys(SAVED).filter((t) => REIT_SET.has(t)).sort();

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };
const contextOf = (ticker: string): KindContext => {
  const peers = TICKERS.filter((t) => t !== ticker).slice(0, 8);
  return {
    ticker,
    group: universeEntry(ticker)?.group ?? null,
    deals: [],
    reference: {
      riskFreeRate: 0.0501,
      riskFreeAsOf: "2026-12-07",
      equityRiskPremium: 0.0423,
      peerBeta: 0.8,
      peerBetaBasis: "Illustrative",
      peers,
      peerFigures: Object.fromEntries(peers.map((peer) => [peer, SAVED[peer]!])),
    },
  };
};

async function openReit(ticker: string) {
  const { financials: company, quote } = await snapshotOf(ticker);
  const context = contextOf(ticker);
  const defaults = reitSpec.defaults(company, quote, context);
  const results = reitSpec.evaluate(company, quote, defaults.settings, context);
  return { company, quote, context, defaults, results };
}

describe("the REIT memo", () => {
  it.each(TICKERS)("%s: figures in the table, short enough for a phone; sentences given in words; every fact placed once", async (ticker) => {
    const { company, quote, results } = await openReit(ticker);
    const facts = reitSpec.memoFacts(results, company, quote).filter((fact) => fact.label !== "Method");
    const rows = memoRows(facts, results.valuation.multiples).flatMap((group) => group.rows);
    const words = memoWords(facts);
    expect(rows.length + words.length).toBe(facts.length);
    for (const row of rows) {
      const cell = row.cells![0]!;
      expect(cell.source.kind).not.toBe("missing");
      expect((cell.display ?? "").length).toBeLessThanOrEqual(34);
      expect(cell.display).not.toMatch(/[;.]\s/);
    }
    for (const fact of words) expect(isMemoFigure({ group: fact.group, label: fact.label, value: fact.value })).toBe(false);
    // The value per share is the headline figure the view opens on.
    expect(rows.some((row) => row.key === "Valuation-Value per share")).toBe(results.headline.perShare !== null);
  });

  it("shows P/FFO and P/AFFO above 40x as not meaningful, as the other tabs do, the figure kept in its source", async () => {
    const { company, quote, results } = await openReit("WELL");
    const facts = reitSpec.memoFacts(results, company, quote);
    const rows = memoRows(facts, results.valuation.multiples).flatMap((group) => group.rows);
    const ffo = rows.find((row) => row.label === "Price to FFO")!.cells![0]!;
    expect(results.valuation.multiples.priceToFfo!).toBeGreaterThan(40);
    expect(ffo.display).toBe("not meaningful");
    expect(ffo.source.kind === "derived" && ffo.source.formula).toContain("above 40x");
    const spg = await openReit("SPG");
    const spgRows = memoRows(reitSpec.memoFacts(spg.results, spg.company, spg.quote), spg.results.valuation.multiples).flatMap((group) => group.rows);
    expect(spgRows.find((row) => row.label === "Price to FFO")!.cells![0]!.display).toMatch(/x$/);
  });
});

describe("the REIT base statements", () => {
  it.each(TICKERS)("%s: carry only a REIT's lines, on the page and in the workbook, with no band left empty", async (ticker) => {
    const { company, quote, defaults, results } = await openReit(ticker);
    const built = statementTables(company, "annual", caveatsFor(company, []));
    for (const statement of ["income", "balance", "cashFlow"] as const) {
      const rows = reitStatementRows(built[statement], statement);
      for (const row of rows) if (row.cells) expect(NOT_A_REIT_STATEMENT_LINE[statement].has(row.key)).toBe(false);
      rows.forEach((row, i) => {
        if (!row.cells) expect(rows[i + 1]?.cells).toBeDefined();
      });
    }
    expect(reitStatementRows(built.income, "income").find((row) => row.key === "revenue")?.label).toMatch(/^Total revenue/);
    const workbook = buildReitWorkbook({ company, quote, results, notes: defaults.notes, generatedOn: "2026-12-11", savedData: true });
    const labels = [...findSheet(workbook, REIT_SHEET.financials).cells.entries()].filter(([at]) => /^A\d+$/.test(at)).map(([, cell]) => String(shown(cell)));
    expect(labels.some((label) => label.startsWith("Total revenue (rental revenue and all other)"))).toBe(true);
    for (const omitted of ["Cost of revenue", "EBITDA margin", "Total current assets", "Total current liabilities", "Free cash flow"]) expect(labels.some((label) => label === omitted || label.startsWith(`${omitted} `))).toBe(false);
    const notes = [...findSheet(workbook, REIT_SHEET.notes).cells.values()].map((cell) => String(shown(cell)));
    for (const warning of company.warnings.filter(isOmittedLineWarning)) expect(notes).not.toContain(warning.message);
  });
});

describe("the overview's notes", () => {
  it("say once what several lines' notes say alike, naming the lines", async () => {
    const { company } = await openReit("AMT");
    const infos = company.warnings.filter((warning) => warning.severity === "info");
    const merged = mergeRepeatedNotes(infos);
    const debt = merged.filter((note) => note.message.startsWith("Long-term debt and finance leases falling due"));
    expect(debt).toHaveLength(1);
    expect(debt[0]!.message).toMatch(/^Long-term debt and finance leases falling due \(year 1, year 2, year 3, year 4, year 5, after five years\), read from /);
    expect(merged.length).toBe(infos.length - 5);
    const single = [{ code: "a", message: "One line, read from somewhere." }, { code: "b", message: "Another, read from somewhere." }];
    expect(mergeRepeatedNotes(single)).toEqual(single);
  });

  it("quote no internal document", async () => {
    for (const ticker of TICKERS) {
      const { defaults } = await openReit(ticker);
      for (const note of [...Object.values(defaults.fieldNotes ?? {}), ...defaults.notes]) expect(String(note)).not.toMatch(/runbook/i);
    }
  });
});

describe("the overview's words", () => {
  it("names the bars in words, says what the short forms mean, and names each yield's basis", async () => {
    const { company, quote, context, results } = await openReit("SPG");
    const labels = methodRows(reitSpec.footballRows(results, context, quote), quote).map((row) => row.label);
    expect(labels).toContain("Peers' price to FFO");
    expect(plainLabel({ id: "dealPriceToFfo", label: "Deal P / FFO" })).toBe("Deals' price to FFO");
    expect(labels.some((label) => /^(P|Deal P) \/ /.test(label))).toBe(false);
    for (const term of ["NOI", "FFO (funds from operations)", "AFFO (adjusted FFO)", "NAV (net asset value)", "cap rate", "EBITDAre"]) expect(REIT_TERMS).toContain(term);
    const figures = keyFigureRows(results, company, quote).map((row) => row.label);
    expect(figures).toContain("Cap rate assumed, on in-place NOI");
    expect(figures).toContain("Cap rate the price implies, on in-place NOI");
    expect(figures).toContain("Dividend yield, on dividends declared");
  });
});

describe("the deal and peer tables' words", () => {
  it("cut a long acquirer at a word with an ellipsis, the full name in the source", async () => {
    const { shortName, dealRows } = await import("@/components/tabs/reit/precedentTables");
    expect(shortName("Prologis")).toBe("Prologis");
    expect(shortName("Blackstone Real Estate Income Trust")).toBe("Blackstone Real Estate…");
    expect(shortName("Brookfield Asset Management")).toBe("Brookfield Asset…");
    const deal = {
      id: "x", kind: "reit", target: "Target", acquirer: "Blackstone Real Estate Income Trust", announced: "2022-02-16", equityValue: null, equityValueDerived: false,
      multiples: {}, quotes: [], filing: { form: "DEFM14A", filed: "2022-03-01", accession: "a", url: "u" },
    } as unknown as Parameters<typeof dealRows>[0][number];
    const cell = dealRows([deal])[0]!.cells![0]!;
    expect(cell.text).toBe("Blackstone Real Estate…");
    expect(cell.source.kind === "entry" && cell.source.note).toContain("Blackstone Real Estate Income Trust");
  });

  it("name each yield's basis in the implied tables", async () => {
    const { impliedRows } = await import("@/components/tabs/reit/compsTables");
    const { results } = await openReit("SPG");
    const labels = impliedRows(results).map((row) => row.label);
    expect(labels).toContain("Implied cap rate, on in-place NOI");
    expect(labels).toContain("Dividend yield, on dividends declared");
  });
});

describe("the dividend discount on a phone", () => {
  it("keeps the first and last forecast years and the terminal value, every row's cells with them", async () => {
    const { ddmColumns, ddmRows, phoneDdmKeys, withColumns } = await import("@/components/tabs/reit/navTables");
    const { results } = await openReit("SPG");
    const years = results.valuation.dividendDiscount.years;
    expect(years.length).toBeGreaterThan(2);
    const table = withColumns(ddmColumns(results), ddmRows(results), phoneDdmKeys(results));
    expect(table.columns.map((column) => column.label)).toEqual([`Year ${years[0]!.year}`, `Year ${years.at(-1)!.year}`, "Terminal"]);
    for (const row of table.rows) if (row.cells) expect(row.cells).toHaveLength(3);
    const full = ddmRows(results).find((row) => row.key === "dividend")!.cells!;
    expect(table.rows.find((row) => row.key === "dividend")!.cells!.at(-1)).toEqual(full.at(-1));
  });
});
