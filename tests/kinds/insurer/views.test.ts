// The insurer views' pure helpers (components/tabs/insurer/*.ts) on all 18 saved insurers, and the insurer workbook's
// live formulas (export/kinds/insurer.ts) evaluated against the engine.

import { describe, expect, it } from "vitest";
import type { SheetCell, SheetRow } from "@/components/ui/Sheet";
import { possessive, valueTitle, withArticle } from "@/components/tabs/insurer/cells";
import {
  BOARD_ONLY_PC_DEALS,
  BOARD_ONLY_PC_HIGHER,
  checkRows,
  compsImpliedRows,
  DEAL_COLUMNS,
  dealRows,
  dealSource,
  insurerDeals,
  leftOutLine,
  LIFE_LEFT_OUT,
  insurerLinesTable,
  keyFigureRows,
  isMemoFigure,
  memoRows,
  memoWords,
  peerTableRows,
  precedentImpliedRows,
  regressionGeometry,
} from "@/components/tabs/insurer/tables";
import {
  capitalPositionRows,
  capitalRuleTable,
  investmentTable,
  payoutRows,
  statedRatioRows,
  statedRatioTitle,
  underwritingColumns,
  underwritingTable,
  underwritingTitle,
} from "@/components/tabs/insurer/underwritingTables";
import { assumptionRows, buildUpTable, excessSummaryRows, gridTable, impliedRows } from "@/components/tabs/insurer/valueTables";
import { KIND_DEALS, type KindDeal } from "@/data/precedents/kinds";
import { buildInsurerWorkbook, erCell, ER_ROW, INSURER_SHEET, type InsurerWorkbookInput } from "@/export/kinds/insurer";
import { evaluateWorkbook } from "@/export/formulas";
import { findSheet, setValue, shown } from "@/export/model";
import { formatFigure } from "@/workspace/format";
import { insurerDeal, insurerSpec, type InsurerSettings } from "@/workspace/kinds/insurer";
import { DROPPED } from "../../../scripts/precedents/insurer";
import { addPeer, contextWithPeers, removePeer } from "@/workspace/kinds/peers";
import { INSURERS, insurerCase, savedPeer, type InsurerCase } from "./viewsFixture";

const cases = INSURERS.map(insurerCase);
const byTicker = (ticker: string): InsurerCase => cases.find((c) => c.ticker === ticker)!;
const pgr = byTicker("PGR");
const met = byTicker("MET");
const amp = byTicker("AMP");

/** Every figure a table would show, as the page writes it. */
function texts(rows: SheetRow[]): string[] {
  return rows.flatMap((row) => [row.label, ...(row.cells ?? []).filter((cell): cell is SheetCell => cell !== null).map((cell) => cell.text ?? cell.display ?? formatFigure(cell.value, cell.kind, cell.decimals))]);
}

/** A cell with no figure must say why; a cell with one must name where it came from. */
function checkSources(rows: SheetRow[]): void {
  for (const row of rows) {
    for (const cell of row.cells ?? []) {
      if (!cell) continue;
      if (cell.value === null && cell.text === undefined && cell.display === undefined) expect(cell.source.kind, `${row.label} has no figure but a ${cell.source.kind} source`).toBe("missing");
      if (cell.source.kind === "missing") expect(cell.source.reason.length, `${row.label}: a dash with no reason`).toBeGreaterThan(10);
      if (cell.source.kind === "reported") expect(cell.source.url).toMatch(/^https:\/\/www\.sec\.gov\//);
    }
  }
}

const workbookInput = (c: InsurerCase): InsurerWorkbookInput => ({
  company: c.snapshot.financials,
  quote: c.snapshot.quote,
  results: c.results,
  peerFigures: c.context.reference.peerFigures,
  notes: c.defaults.notes,
  savedData: true,
  generatedOn: "2026-12-11",
});

describe("every insurer's tables", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: no NaN, Infinity, null or undefined reaches a cell, and every cell has its source", (_, c) => {
    const { results, snapshot, context, defaults } = c;
    const company = snapshot.financials;
    const tables: SheetRow[][] = [
      keyFigureRows(results, company, snapshot.quote),
      insurerLinesTable(company, "annual", results.family).rows,
      insurerLinesTable(company, "quarterly", results.family).rows,
      peerTableRows(results, context.reference.peerFigures, company.identity.name, snapshot.quote),
      compsImpliedRows(results),
      dealRows(context.deals),
      precedentImpliedRows(results),
      assumptionRows(results.settings, defaults.settings, defaults.fieldNotes ?? {}, () => undefined).rows,
      excessSummaryRows(results, snapshot.quote),
      buildUpTable(results).rows,
      gridTable(results).rows,
      impliedRows(results, snapshot.quote),
      underwritingTable(results, company).rows,
      investmentTable(results, company).rows,
      capitalRuleTable(results).rows,
      capitalPositionRows(results),
      payoutRows(results),
      memoRows(insurerSpec.memoFacts(results, company, snapshot.quote)),
      checkRows(insurerSpec.outputChecks(results, snapshot.quote)),
    ];
    for (const rows of tables) {
      const all = texts(rows).join(" | ");
      expect(all).not.toMatch(/\bNaN\b|\bInfinity\b(?! Property)|\bnull\b|\bundefined\b|\[object Object\]/);
      checkSources(rows);
    }
    for (const sentence of [valueTitle(results, company.identity.name, snapshot.quote), underwritingTitle(results, company.identity.name)]) {
      expect(sentence).not.toMatch(/NaN|undefined|null|n\/a/);
    }
    expect(keyFigureRows(results, company, snapshot.quote).length).toBeGreaterThan(12);
    expect(underwritingTable(results, company).rows.length).toBeGreaterThan(3);
  });
});

describe("the key figures", () => {
  it("open Progressive's book per share on its formula and terms, and show its combined ratio", () => {
    const rows = keyFigureRows(pgr.results, pgr.snapshot.financials, pgr.snapshot.quote);
    const bvps = rows.find((row) => row.key === "bvps")!.cells![0]!;
    expect(bvps.value).toBeCloseTo(pgr.results.figures!.bookPerShare!, 6);
    expect(bvps.source.kind === "derived" && bvps.source.terms?.length).toBe(2);
    expect(rows.find((row) => row.key === "bvps")!.style).toBe("total");
    const combined = rows.find((row) => row.key === "combined")!.cells![0]!;
    expect(combined.value).toBeCloseTo(pgr.results.underwriting.latest!.combinedRatio!, 9);
  });

  it("say plainly that a combined ratio does not apply to a life insurer or Ameriprise, and lead with book excluding AOCI", () => {
    for (const c of [met, amp]) {
      const rows = keyFigureRows(c.results, c.snapshot.financials, c.snapshot.quote);
      const combined = rows.find((row) => row.key === "combined")!.cells![0]!;
      expect(combined.display).toBe("Does not apply");
      expect(rows.some((row) => row.key === "lossRatio")).toBe(false);
      expect(rows.find((row) => row.key === "bvpsExAoci")!.style).toBe("total");
      expect(underwritingTitle(c.results, c.snapshot.financials.identity.name)).toMatch(/^A combined ratio does not apply to /);
    }
  });

  it("show and check no combined ratio for Loews and Assurant, whose data marks it as not meaningful, and say why", () => {
    for (const c of [byTicker("L"), byTicker("AIZ")]) {
      const company = c.snapshot.financials;
      const why = company.warnings.find((w) => w.code === "insurer-no-combined-ratio")!.message;
      expect(c.results.family).toBe("multiLine");
      expect(c.results.underwriting.combinedRatioApplies).toBe(false);
      expect(c.results.underwriting.note).toBe(why);
      const rows = keyFigureRows(c.results, company, c.snapshot.quote);
      expect(rows.find((row) => row.key === "combined")!.cells![0]!.display).toBe("Does not apply");
      expect(insurerSpec.outputChecks(c.results, c.snapshot.quote).some((check) => check.id === "combinedRatio")).toBe(false);
      expect(insurerSpec.filingCheckFigures.find((f) => f.id === "combinedRatio")!.read(company)).toBeNull();
      expect(insurerSpec.memoFacts(c.results, company, c.snapshot.quote).some((fact) => fact.label === "Combined ratio")).toBe(false);
      const lines = insurerLinesTable(company, "annual", c.results.family);
      expect(lines.rows.some((row) => row.key === "combinedRatio" || row.key === "combinedDerived")).toBe(false);
      // Their claims are losses, not a life insurer's benefits.
      expect(lines.rows.find((row) => row.key === "claimsIncurred")?.label).toBe("Losses and loss adjustment expenses");
      const table = underwritingTable(c.results, company);
      expect(table.rows.some((row) => row.key === "combinedRatio" || row.key === "accidentYear" || row.key === "reportedCombinedRatio")).toBe(false);
      expect(table.rows.find((row) => row.key === "lossRatio")!.label).toBe("Loss ratio");
      expect(underwritingTitle(c.results, company.identity.name)).toMatch(/^A combined ratio does not apply to .*not one underwriting business's/);
    }
    // AIG, the third multi-line insurer, keeps its combined ratio.
    expect(byTicker("AIG").results.underwriting.combinedRatioApplies).toBe(true);
  });

  it("name the method and the gap to the price in the title", () => {
    expect(valueTitle(pgr.results, "Progressive", pgr.snapshot.quote)).toMatch(/^Progressive is valued at \$\d+\.\d\d a share on excess return on book value, \d+% (above|below) the \$\d+\.\d\d market price$/);
    expect(valueTitle(amp.results, "Ameriprise Financial", amp.snapshot.quote)).toMatch(/on (price to earnings \(P\/E\) against peers|excess return on book value excluding AOCI)/);
  });

  it("read a figure's article aloud and a name's possessive", () => {
    expect(["84%", "8.1%", "11.5%", "18%", "110%", "22.2%"].map(withArticle)).toEqual(["an 84%", "an 8.1%", "an 11.5%", "an 18%", "a 110%", "a 22.2%"]);
    expect(possessive("Loews")).toBe("Loews'");
    expect(possessive("Progressive")).toBe("Progressive's");
  });
});

describe("the insurer lines table", () => {
  it("carries each line's filing, and drops the combined ratio for a life insurer", () => {
    const p = insurerLinesTable(pgr.snapshot.financials, "annual", pgr.results.family);
    const premiums = p.rows.find((row) => row.key === "premiumsEarned")!;
    expect(premiums.cells!.some((cell) => cell?.source.kind === "reported")).toBe(true);
    expect(p.rows.some((row) => row.key === "combinedRatio")).toBe(true);
    expect(p.rows.some((row) => row.key === "combinedDerived" && row.style === "ratio")).toBe(true);
    const life = insurerLinesTable(met.snapshot.financials, "annual", met.results.family);
    expect(life.rows.some((row) => row.key === "combinedRatio" || row.key === "combinedDerived")).toBe(false);
    expect(life.rows.find((row) => row.key === "claimsIncurred")?.label).toBe("Policyholder benefits and claims");
  });
});

describe("comps on the peers in use", () => {
  it("read the spec's own comps: the line's value and the company's row", () => {
    const implied = compsImpliedRows(pgr.results);
    const line = pgr.results.comps.pbOnRoe;
    if (line?.perShare) expect(implied.find((row) => row.key === "lineValue")!.cells![1]!.value).toBeCloseTo(line.perShare.mid, 9);
    const rows = peerTableRows(pgr.results, pgr.context.reference.peerFigures, "Progressive", pgr.snapshot.quote);
    expect(rows[0]!.cells![1]!.value).toBeCloseTo(pgr.results.comps.own.priceToBook!, 9);
    expect(rows.length).toBe(pgr.results.comps.peers.length + 2);
    // Each peer's price is its saved one.
    const peer = rows[1]!;
    expect(peer.cells![0]!.value).toBe(pgr.context.reference.peerFigures[peer.key]!.price);
  });

  it("follow a peer added or taken out: the provider's context is the set in use, and the views read it", () => {
    let settings: InsurerSettings & { peerEdits?: { added: never[]; removed: string[] } } = pgr.results.settings;
    const extra = savedPeer("MET")!;
    settings = addPeer(settings, extra);
    const first = Object.keys(pgr.context.reference.peerFigures)[0]!;
    settings = removePeer(settings, first);
    const context = contextWithPeers(pgr.context, settings.peerEdits);
    const results = insurerSpec.evaluate(pgr.snapshot.financials, pgr.snapshot.quote, settings, context);
    const rows = peerTableRows(results, context.reference.peerFigures, "Progressive", pgr.snapshot.quote);
    const keys = rows.map((row) => row.key);
    expect(keys).toContain("MET");
    expect(keys).not.toContain(first);
    expect(rows.find((row) => row.key === "MET")!.cells![0]!.value).toBe(extra.price);
  });

  it("put P/B ex-AOCI quartiles on a life insurer's comps, not a P&C insurer's", () => {
    expect(compsImpliedRows(met.results).some((row) => row.key === "section-priceToBookExAoci")).toBe(met.results.comps.priceToBookExAoci !== null);
    expect(compsImpliedRows(pgr.results).some((row) => row.key === "section-priceToBookExAoci")).toBe(false);
  });

  it("draw the line across the peers and mark the company", () => {
    const geometry = regressionGeometry(pgr.results);
    expect(geometry.points.length).toBeGreaterThan(0);
    if (pgr.results.comps.pbOnRoe) {
      expect(geometry.line).not.toBeNull();
      expect(geometry.own?.x).toBeCloseTo(pgr.results.figures!.roe.returnOnBook!, 9);
      expect(geometry.xRange[0]).toBeLessThan(Math.min(...geometry.points.map((p) => p.x)));
    }
  });
});

describe("the insurer deals", () => {
  const deal: KindDeal = {
    id: "test-deal",
    kind: "insurer",
    target: "Target Insurance",
    acquirer: "Acquirer Group",
    announced: "2024-05-01",
    filing: { cik: "1", accession: "0000000001-24-000001", form: "DEFM14A", filed: "2024-06-01", url: "https://www.sec.gov/Archives/edgar/data/1/000000000124000001/d.htm" },
    equityValue: 5e9,
    multiples: { priceToBook: 1.8, priceEarnings: 14 },
    basis: { priceEarnings: "ltm" },
    quotes: [{ metric: "priceToBook", words: "1.80x book value" }],
  };

  it("are the saved library's, newest first, each figure opening its merger filing", () => {
    const rows = dealRows(pgr.context.deals);
    expect(rows.length).toBe(KIND_DEALS.insurer.length);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const dates = rows.map((row) => KIND_DEALS.insurer.find((d) => d.id === row.key)!.announced);
    expect(dates).toEqual([...dates].sort().reverse());
    checkSources(rows);
    // The old Chubb's ticker is Chubb Limited's now: its deal is not set beside Chubb Limited itself.
    expect(byTicker("CB").context.deals.some((d) => d.target === "Chubb Corporation")).toBe(false);
    expect(met.context.deals.some((d) => d.target === "Chubb Corporation")).toBe(true);
  });

  it("show a blank, with its reason, where the adviser states no P/B ex-AOCI", () => {
    const column = DEAL_COLUMNS.findIndex((c) => c.key === "priceToBookExAoci");
    expect(DEAL_COLUMNS.at(-1)!.key).toBe("priceToBook");
    const row = dealRows([deal])[0]!;
    const cell = row.cells![column]!;
    expect(cell.value).toBeNull();
    expect(cell.source.kind === "missing" && cell.source.reason).toBe("The adviser's analysis in the DEFM14A does not state a price to book excluding AOCI for this deal.");
  });

  it("apply a life insurer's life deals' P/B ex-AOCI to its book excluding AOCI, and a property and casualty insurer's deals' P/B to its book", () => {
    const sections = (rows: ReturnType<typeof precedentImpliedRows>) => rows.filter((row) => row.key.startsWith("section-")).map((row) => [row.key, row.label]);
    expect(sections(precedentImpliedRows(met.results))).toEqual([
      ["section-priceToBookExAoci", "Deal P / B ex-AOCI: 3 life insurer deals, 2015"],
      ["section-priceEarnings", "Deal P / E (indicative): 2 life insurer deals, 2015"],
    ]);
    expect(sections(precedentImpliedRows(pgr.results))).toEqual([
      ["section-priceToBook", "Deal P / B: 7 property and casualty deals, 2015 to 2026"],
      ["section-priceEarnings", "Deal P / E (indicative): 7 property and casualty deals, 2015 to 2026"],
    ]);
    expect(met.results.precedents.priceToBookExAoci!.base).toBe(met.results.figures!.bookExAociPerShare);
  });

  it("are each of one line, and every member reads only its own line's", () => {
    expect(KIND_DEALS.insurer.every((d) => insurerDeal(d).family === "life" || insurerDeal(d).family === "pc")).toBe(true);
    expect(insurerDeals(KIND_DEALS.insurer, "life").map((d) => d.target).sort()).toEqual(["Phoenix Companies", "StanCorp Financial Group", "Symetra Financial"]);
    for (const ticker of ["AFL", "GL", "MET", "PFG", "PRU", "AMP"]) expect(byTicker(ticker).results.precedents.family).toBe("life");
    for (const ticker of ["ACGL", "AIG", "AIZ", "ALL", "CB", "CINF", "EG", "HIG", "L", "PGR", "TRV", "WRB"]) expect(byTicker(ticker).results.precedents.family).toBe("pc");
  });

  it("say what each P/E's earnings are, from the filing, and flag Phoenix's distressed sale on its ex-AOCI multiple", () => {
    const rows = dealRows(KIND_DEALS.insurer);
    const on = DEAL_COLUMNS.findIndex((c) => c.key === "earningsOn");
    const pe = DEAL_COLUMNS.findIndex((c) => c.key === "priceEarnings");
    const ex = DEAL_COLUMNS.findIndex((c) => c.key === "priceToBookExAoci");
    expect(DEAL_COLUMNS[on]!.label).toBe("Earnings on");
    const row = (target: string) => rows.find((r) => r.label === target)!;
    expect(row("Bowhead Specialty Holdings").cells![on]!.text).toBe("LTM adjusted");
    for (const r of rows) {
      if (r.cells![pe]!.value === null) expect(r.cells![on]!.source.kind).toBe("missing");
      else expect(r.cells![on]!.source).toMatchObject({ kind: "reported", note: expect.stringContaining("as the filing states it: “") });
    }
    expect(row("Phoenix Companies").cells![on]!.source.kind).toBe("missing");
    const phoenix = row("Phoenix Companies").cells![ex]!.source;
    expect(phoenix.kind === "reported" && phoenix.note).toContain("A distressed sale: the filing reports “a net loss for the year ended December 31, 2014");
  });

  it("say under the table which deals are left out, each as the drop list records it", () => {
    const reason = (target: string) => DROPPED.find((d) => d.target === target)?.reason ?? "";
    const keptPc = insurerDeals(KIND_DEALS.insurer, "pc").map((d) => d.multiples.priceToBook!).sort((a, b) => a - b);
    const keptMedian = keptPc[Math.floor(keptPc.length / 2)]!;
    expect(BOARD_ONLY_PC_DEALS.length).toBe(8);
    for (const d of BOARD_ONLY_PC_DEALS) {
      expect(reason(d.target)).toMatch(d.about ? /about 1\.0x\)/ : new RegExp(`${d.priceToBook.toFixed(2).replace(".", "\\.")}x book is stated in the`));
      expect(d.priceToBook).toBeLessThan(keptMedian);
    }
    expect(reason(BOARD_ONLY_PC_HIGHER.target)).toContain(`${BOARD_ONLY_PC_HIGHER.priceToBookExAoci.toFixed(2)}x book excluding AOCI is stated in the board's reasons`);
    for (const d of LIFE_LEFT_OUT) expect(reason(d.target)).toMatch(/reference ranges only|no multiple of the deal itself/);
    expect(leftOutLine("pc")).toBe(
      "Deals whose proxies state a book multiple only in the board's reasons or the background, not in an adviser's analysis, are left out. Eight such property and casualty deals sit lower than the kept ones' median: XL 1.51x, Validus 1.57x, Endurance 1.36x, Allied World 1.35x, Alleghany 1.26x, Montpelier 1.21x, Argo 0.90x and Enstar about 1.0x book. So the kept deals may lean high. One, State Auto, states 2.35x book excluding AOCI.",
    );
    expect(leftOutLine("life")).toContain("American Equity, Brighthouse, National Western, FGL, Midwest, Athene and Corebridge");
  });

  it("open a deal's merger filing with the adviser's words", () => {
    const rows = dealRows([deal, { ...deal, id: "bank", kind: "bank" }]);
    expect(rows.length).toBe(1);
    const source = dealSource(deal, "priceToBook");
    expect(source.kind === "reported" && source.url).toBe(deal.filing.url);
    expect(source.kind === "reported" && source.note).toContain("1.80x book value");
    checkSources(rows);
  });
});

describe("the excess return tables", () => {
  it("edit a setting through the store's change, keeping the hold within the fade", () => {
    let settings: InsurerSettings = pgr.results.settings;
    const edit = (change: (s: InsurerSettings) => InsurerSettings) => {
      settings = change(settings);
    };
    const { rows } = assumptionRows(settings, pgr.defaults.settings, pgr.defaults.fieldNotes ?? {}, edit);
    rows.find((row) => row.key === "fadeEndYear")!.cells![0]!.onEdit!(3);
    expect(settings.fadeEndYear).toBe(3);
    expect(settings.holdYears).toBe(3);
    rows.find((row) => row.key === "costOfEquity")!.cells![0]!.onEdit!(0.11);
    expect(settings.costOfEquity).toBe(0.11);
  });

  it.each(cases.map((c) => [c.ticker, c] as const))("%s: numbers each field note once, and every mark has its note", (_, c) => {
    const { rows, notes } = assumptionRows(c.results.settings, c.defaults.settings, c.defaults.fieldNotes ?? {}, undefined);
    expect(new Set(notes.map((n) => n.text)).size).toBe(notes.length);
    expect(notes.map((n) => n.mark)).toEqual(notes.map((_, i) => String(i + 1)));
    const marks = new Set(rows.flatMap((row) => row.marks ?? []));
    expect([...marks].sort()).toEqual(notes.map((n) => n.mark).sort());
    // Every note the defaults wrote is shown beside a setting.
    for (const text of Object.values(c.defaults.fieldNotes ?? {})) expect(notes.some((n) => n.text === text)).toBe(true);
  });

  it("state the capital target as its basis does: premiums to equity for P&C, equity to assets for life", () => {
    const p = assumptionRows(pgr.results.settings, pgr.defaults.settings, {}, undefined).rows.find((row) => row.key === "capitalTarget")!;
    expect(p.label).toBe("Premiums to equity target");
    expect(p.cells![0]!.kind).toBe("multiple");
    const l = assumptionRows(met.results.settings, met.defaults.settings, {}, undefined).rows.find((row) => row.key === "capitalTarget")!;
    expect(l.label).toBe("Equity to assets target");
    expect(l.cells![0]!.kind).toBe("percent");
  });

  it("sum the build-up to the value per share, and mark the grid's centre as the value in use", () => {
    const er = pgr.results.excessReturn;
    if (!er.ok) throw new Error("PGR must value");
    const summary = excessSummaryRows(pgr.results, pgr.snapshot.quote);
    expect(summary.find((row) => row.key === "perShare")!.cells![0]!.value).toBeCloseTo(er.perShare!, 9);
    expect(buildUpTable(pgr.results).columns.length).toBe(er.years.length + 1);
    const centre = gridTable(pgr.results).rows.flatMap((row) => row.cells ?? []).find((cell) => cell?.base);
    expect(centre?.value).toBeCloseTo(er.perShare!, 6);
    expect(impliedRows(pgr.results, pgr.snapshot.quote).find((row) => row.key === "impliedReturn")!.cells![0]!.value).toBeCloseTo(pgr.results.impliedReturn!, 9);
  });
});

describe("the underwriting tables", () => {
  it("line each year up with its statement, the combined ratio with the engine's, and drop an LTM that repeats the year", () => {
    const columns = underwritingColumns(pgr.results, pgr.snapshot.financials);
    for (const c of columns) expect(c.statement.date).toBe(c.year.date);
    const table = underwritingTable(pgr.results, pgr.snapshot.financials);
    const combined = table.rows.find((row) => row.key === "combinedRatio")!;
    columns.forEach((c, i) => {
      if (c.year.combinedRatio !== null) expect(combined.cells![i]!.value).toBeCloseTo(c.year.combinedRatio, 9);
    });
    expect(table.rows.some((row) => row.key === "accidentYear")).toBe(pgr.results.underwriting.years.some((y) => y.accidentYearCombinedRatio !== null));
  });

  it("show the combined ratio the company tags as a percentage beside ours", () => {
    const table = underwritingTable(pgr.results, pgr.snapshot.financials);
    const tagged = table.rows.find((row) => row.key === "reportedCombinedRatio")!;
    const ours = table.rows.find((row) => row.key === "combinedRatio")!;
    tagged.cells!.forEach((cell, i) => {
      expect(cell?.kind).toBe("percent");
      if (cell && cell.value !== null) {
        expect(cell.value).toBeGreaterThan(0.5);
        expect(Math.abs(cell.value - ours.cells![i]!.value!)).toBeLessThan(0.02);
      }
    });
  });

  it("set the combined ratio each 10-K states beside ours for the same year, with its basis and the gap, and leave the value alone", () => {
    const stating = ["ACGL", "ALL", "CB", "CINF", "EG", "HIG", "PGR", "TRV", "WRB", "AIG", "L"];
    for (const c of cases) {
      const stated = c.results.underwriting.stated;
      expect(stated.length > 0, c.ticker).toBe(stating.includes(c.ticker));
      const rows = statedRatioRows(c.results);
      expect(rows.length).toBe(stated.length);
      checkSources(rows);
      stated.forEach((entry, i) => {
        const [given, ours, gap] = rows[i]!.cells!;
        expect(given!.value).toBe(entry.value);
        expect(given!.source.kind === "reported" && given!.source.accession).toBe(entry.accession);
        expect(given!.source.kind === "reported" && given!.source.tag).toContain(entry.quote);
        if (!c.results.underwriting.combinedRatioApplies) {
          expect(ours!.value, c.ticker).toBeNull();
          return;
        }
        const year = c.results.underwriting.years.find((y) => y.label !== "LTM" && y.date === entry.periodEnd)!;
        expect(ours!.value, c.ticker).toBeCloseTo(year.combinedRatio!, 12);
        expect(gap!.value, c.ticker).toBeCloseTo((year.combinedRatio! - entry.value) * 100, 9);
      });
    }
    // Progressive tags its ratio, and states the same: ours agrees with both.
    expect(pgr.results.underwriting.stated[0]!.gap).toBeCloseTo(0, 3);
    expect(statedRatioTitle(pgr.results, "Progressive")).toBe("Progressive's 10-K states 87.4% for underwriting operations for 2025; ours, on the whole company, is 87.4%, the same");
    // Hartford states two segments and no whole-company ratio.
    const hig = byTicker("HIG");
    expect(statedRatioRows(hig.results).map((r) => r.label)).toEqual(["Business Insurance, 2025", "Personal Insurance, 2025"]);
    expect(statedRatioTitle(hig.results, "Hartford")).toMatch(/^Hartford's 10-K states 88\.3% for Business Insurance and 91\.9% for Personal Insurance for 2025; ours/);
    // Loews states CNA's; it has no ratio of its own to set beside it.
    expect(statedRatioTitle(byTicker("L").results, "Loews")).toBe("Loews's 10-K states 94.7% for CNA Property & Casualty for 2025; no whole-company ratio is worked out to set beside it");
    expect(statedRatioRows(met.results)).toEqual([]);
  });

  it("carry the stated ratio into the key figures, the memo and the workbook", () => {
    const cb = byTicker("CB");
    const figures = keyFigureRows(cb.results, cb.snapshot.financials, cb.snapshot.quote);
    const row = figures.find((r) => r.key === "stated-propertyCasualty")!;
    expect(row.cells![0]!.value).toBe(0.857);
    expect(figures.some((r) => r.key === "stated-gap-propertyCasualty")).toBe(true);
    const facts = insurerSpec.memoFacts(cb.results, cb.snapshot.financials, cb.snapshot.quote);
    const fact = facts.find((f) => f.label === "Combined ratio the 10-K states")!;
    expect(fact.value).toMatch(/^85\.7% for 2025 \(property and casualty\); ours \d+\.\d% on the whole company, \d+\.\d points (higher|lower)$/);
    expect(fact.source?.kind === "reported" && fact.source.accession).toBe("0000896159-26-000005");
    const higFacts = insurerSpec.memoFacts(byTicker("HIG").results, byTicker("HIG").snapshot.financials, byTicker("HIG").snapshot.quote);
    expect(higFacts.filter((f) => f.label.startsWith("Combined ratio the 10-K states")).map((f) => f.label)).toEqual([
      "Combined ratio the 10-K states, Business Insurance",
      "Combined ratio the 10-K states, Personal Insurance",
    ]);
    const sheet = findSheet(buildInsurerWorkbook(workbookInput(cb)), INSURER_SHEET.underwriting);
    const values = [...sheet.cells.values()].map((cell) => shown(cell));
    expect(values).toContain("The combined ratio the 10-K states, against ours (shown, never used)");
    expect(values).toContain(0.857);
    expect(values.some((v) => typeof v === "string" && v.includes("P&C Combined ratio 85.7 %"))).toBe(true);
  });

  it("put the underwriting result under the combined ratio, and drop the reserve band where no development is filed", () => {
    const hig = byTicker("HIG");
    const keys = underwritingTable(hig.results, hig.snapshot.financials).rows.map((row) => row.key);
    expect(keys.indexOf("underwritingResult")).toBeGreaterThan(keys.indexOf("combinedRatio"));
    if (!keys.includes("priorYearDevelopment")) expect(keys).not.toContain("section-development");
    const pgrKeys = underwritingTable(pgr.results, pgr.snapshot.financials).rows.map((row) => row.key);
    expect(pgrKeys.indexOf("underwritingResult")).toBeLessThan(pgrKeys.indexOf("section-development"));
  });

  it("show a life insurer's ratios for reference, with no combined ratio", () => {
    const table = underwritingTable(met.results, met.snapshot.financials);
    expect(table.rows.some((row) => row.key === "combinedRatio" || row.key === "accidentYear" || row.key === "reportedCombinedRatio")).toBe(false);
    expect(table.rows.find((row) => row.key === "section-ratios")!.label).toBe("Underwriting ratios, for reference");
  });

  it("set the capital target at the five-year median, and the excess as the engine's", () => {
    for (const c of [pgr, met]) {
      const rule = c.results.capital.rule!;
      const table = capitalRuleTable(c.results);
      expect(table.columns.filter((column) => column.base).length).toBe(rule.years);
      const median = table.rows.find((row) => row.key === "median")!.cells!.at(-1)!;
      expect(median.value).toBeCloseTo(rule.target!, 9);
      const position = capitalPositionRows(c.results);
      const excess = position.find((row) => row.key === "excess")!.cells![0]!;
      expect(excess.value).toBeCloseTo(c.results.capital.position!.excess / 1e6, 6);
    }
  });
});

describe("the memo", () => {
  it("bands the facts by group and lists the checks failed first", () => {
    const facts = insurerSpec.memoFacts(pgr.results, pgr.snapshot.financials, pgr.snapshot.quote);
    const rows = memoRows(facts);
    expect(rows.filter((row) => !row.cells).map((row) => row.label)).toEqual([...new Set(facts.filter(isMemoFigure).map((f) => f.group))]);
    // Every fact is either a figure in the table or a sentence in words, never both, never neither.
    expect(rows.filter((row) => row.cells).length + memoWords(facts).length).toBe(facts.length);
    const checks = checkRows([
      { id: "book", ok: true, message: "Book value is positive." },
      { id: "valueToPrice", ok: false, message: "The default value is 2.10x the share price." },
    ]);
    expect(checks.map((row) => row.cells![0]!.text)).toEqual(["For review", "Passes"]);
  });
});

describe("the insurer workbook", () => {
  it.each(cases.filter((c) => c.results.excessReturn.ok).map((c) => [c.ticker, c] as const))("%s: the excess-return formulas give the engine's value per share and its dividend discount", (_, c) => {
    const er = c.results.excessReturn;
    if (!er.ok) return;
    const workbook = buildInsurerWorkbook(workbookInput(c));
    const sheet = findSheet(workbook, INSURER_SHEET.value);
    expect(shown(sheet.cells.get(erCell(ER_ROW.equityValue))) as number).toBeCloseTo(er.equityValue / 1e6, 4);
    expect(shown(sheet.cells.get(erCell(ER_ROW.excessCapital))) as number).toBeCloseTo(er.inputs.excessCapital / 1e6, 4);
    if (er.perShare !== null) {
      expect(shown(sheet.cells.get(erCell(ER_ROW.perShare))) as number).toBeCloseTo(er.perShare, 6);
      expect(shown(sheet.cells.get(erCell(ER_ROW.ddmPerShare))) as number).toBeCloseTo(er.dividendDiscount.perShare!, 6);
      expect(shown(sheet.cells.get(erCell(ER_ROW.difference))) as number).toBeCloseTo(0, 6);
    }
    expect(workbook.sheets.map((s) => s.name)).toEqual(Object.values(INSURER_SHEET));
  });

  it.each([pgr, met].map((c) => [c.ticker, c] as const))("%s: moves the value when a blue cell is changed, as the engine does", (_, c) => {
    const workbook = buildInsurerWorkbook(workbookInput(c));
    const sheet = findSheet(workbook, INSURER_SHEET.value);
    const target = c.results.settings.capitalTarget! * 1.1;
    setValue(sheet, erCell(ER_ROW.costOfEquity), 0.12, { role: "input" });
    setValue(sheet, erCell(ER_ROW.holdYears), 3, { role: "input" });
    setValue(sheet, erCell(ER_ROW.target), target, { role: "input" });
    evaluateWorkbook(workbook);
    const settings = { ...c.results.settings, costOfEquity: 0.12, holdYears: 3, capitalTarget: target };
    const expected = insurerSpec.evaluate(c.snapshot.financials, c.snapshot.quote, settings, c.context).excessReturn;
    if (!expected.ok) throw new Error("must value");
    expect(shown(sheet.cells.get(erCell(ER_ROW.perShare))) as number).toBeCloseTo(expected.perShare!, 6);
  });

  it("writes the notes sheet with the memo's facts and the checks", () => {
    const workbook = buildInsurerWorkbook(workbookInput(pgr));
    const notes = findSheet(workbook, INSURER_SHEET.notes);
    const values = [...notes.cells.values()].map((cell) => shown(cell)).filter((v): v is string => typeof v === "string");
    expect(values.some((v) => v.startsWith("Company filings on SEC EDGAR"))).toBe(true);
    expect(values).toContain("Valuation");
    expect(values.some((v) => v === "Passes" || v === "For review")).toBe(true);
  });
});

describe("the combined ratio is printed as the whole company's, derived, with the stated one and the gap beside it (K10 round 1, decision 5)", () => {
  const byTicker = (ticker: string) => cases.find((c) => c.ticker === ticker)!;

  it("marks ours approximate where a ratio stated for part of the company sits more than three points under it: HIG, AIG and ALL only", () => {
    const flagged = cases.filter((c) => c.results.underwriting.approximate !== null).map((c) => c.ticker);
    expect(flagged.sort()).toEqual(["AIG", "ALL", "HIG"]);
    expect(byTicker("HIG").results.underwriting.approximate).toContain("points above Business Insurance's 88.3% and");
    expect(byTicker("HIG").results.underwriting.approximate).toContain("so ours, and the normalisation of underwriting it drives, are approximate");
  });

  it("names ours as the whole company's in the check, with the stated ratio and the gap", () => {
    const hig = insurerSpec.outputChecks(byTicker("HIG").results, byTicker("HIG").snapshot.quote).find((c) => c.id === "combinedRatio")!;
    expect(hig.message).toMatch(/^Whole-company combined ratio \d+\.\d% \(LTM\), derived/);
    expect(hig.message).toContain("The 10-K states its own for FY2025: Business Insurance 88.3% (ours ");
    expect(hig.message).toContain("Personal Insurance 91.9% (ours ");
    expect(hig.message).toContain("approximate");
    const trv = insurerSpec.outputChecks(byTicker("TRV").results, byTicker("TRV").snapshot.quote).find((c) => c.id === "combinedRatio")!;
    expect(trv.message).toContain("whole company 89.9% (ours 2.6 points higher)");
    expect(trv.message).not.toContain("approximate");
  });

  it("labels it so on the overview's key figures, the Underwriting tab, the memo and the starting return's note", () => {
    const hig = byTicker("HIG");
    const key = keyFigureRows(hig.results, hig.snapshot.financials, hig.snapshot.quote).find((r) => r.key === "combined")!;
    expect(key.label).toBe("Combined ratio, whole company (derived)");
    expect(underwritingTable(hig.results, hig.snapshot.financials).rows.find((r) => r.key === "combinedRatio")!.label).toBe("Combined ratio, whole company (derived)");
    expect(underwritingTitle(hig.results, "Hartford")).toMatch(/^A whole-company combined ratio \(derived\) of/);
    expect(insurerSpec.memoFacts(hig.results, hig.snapshot.financials, hig.snapshot.quote).find((f) => f.label === "Combined ratio, whole company (derived)")!.value).toContain("approximate");
    expect(hig.defaults.fieldNotes!.startingReturn).toContain("median whole-company combined ratio (derived)");
    expect(hig.defaults.fieldNotes!.startingReturn).toContain("The 10-K states its own for FY2025: Business Insurance 88.3%");
    expect(hig.defaults.fieldNotes!.startingReturn).toContain("are approximate");
  });
});

describe("P/B and ROE excluding AOCI beside the book figures; the capital history on the target's basis (K10 round 1, decision 7)", () => {
  const trv = cases.find((c) => c.ticker === "TRV")!;
  const met = cases.find((c) => c.ticker === "MET")!;
  const value = (rows: SheetRow[], key: string) => rows.find((r) => r.key === key)?.cells?.[0]?.value ?? null;

  it("shows P/B and ROE excluding AOCI on the Value tab and in the memo for an insurer valued on book, not for one valued ex-AOCI", () => {
    const rows = impliedRows(trv.results, trv.snapshot.quote);
    const f = trv.results.figures!;
    expect(value(rows, "priceToBookExAoci")).toBeCloseTo(trv.snapshot.quote!.price / f.bookExAociPerShare!, 12);
    expect(value(rows, "priceToBook")).toBeCloseTo(trv.snapshot.quote!.price / f.bookPerShare!, 12);
    expect(value(rows, "roeExAoci")).toBeCloseTo(f.roeExAoci.returnOnBook!, 12);
    const recent = f.roeExAociYears.map((y) => y.returnOnBook!).slice(-5).sort((a, b) => a - b);
    expect(value(rows, "roeExAociMedian")).toBeCloseTo(recent[2]!, 12);
    expect(impliedRows(met.results, met.snapshot.quote).some((r) => r.key === "priceToBookExAoci")).toBe(false);
    const memo = insurerSpec.memoFacts(trv.results, trv.snapshot.financials, trv.snapshot.quote);
    expect(memo.find((m) => m.label === "Price to book excluding AOCI")!.value).toBe(`${(trv.snapshot.quote!.price / f.bookExAociPerShare!).toFixed(2)}x`);
    expect(memo.find((m) => m.label === "ROE excluding AOCI")!.value).toContain("5-year median");
    expect(trv.defaults.fieldNotes!.equityBasis).toContain("AOCI included (runbook section 9)");
    expect(met.defaults.fieldNotes!.equityBasis).not.toContain("AOCI included");
  });

  it("gives each fiscal year's ROE on book and excluding AOCI in the Financials ratios", () => {
    const table = insurerLinesTable(trv.snapshot.financials, "annual", "pc");
    const f = trv.results.figures!;
    const ex = table.rows.find((r) => r.key === "roeExAoci")!;
    const book = table.rows.find((r) => r.key === "roe")!;
    f.periods.forEach((p, i) => {
      const fromSpec = f.roeExAociYears.find((y) => y.fiscalYear === p.fiscalYear)!;
      if (fromSpec.basis === "average") expect(ex.cells![i]!.value).toBeCloseTo(fromSpec.returnOnBook!, 12);
      else expect(ex.cells![i]!.value).toBeNull();
      const onBook = f.roeYears.find((y) => y.fiscalYear === p.fiscalYear)!;
      if (onBook.basis === "average") expect(book.cells![i]!.value).toBeCloseTo(onBook.returnOnBook!, 12);
    });
  });

  it("shows premiums to equity excluding AOCI for reference under the history the target is taken from", () => {
    const table = capitalRuleTable(trv.results);
    const ref = table.rows.find((r) => r.key === "ratioExAoci")!;
    const p = trv.results.figures!.periods.at(-1)!;
    expect(ref.label).toBe("Premiums to equity excluding AOCI, for reference");
    expect(ref.cells!.at(-1)!.value).toBeCloseTo(p.premiumsEarned! / p.bookExAoci!, 12);
    expect(capitalRuleTable(met.results).rows.some((r) => r.key === "ratioExAoci")).toBe(false);
  });
});
