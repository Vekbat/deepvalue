import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials, FilingRef, SourcedValue } from "@/data/model";
import type { CompanySnapshot } from "@/data/providers/demo";
import { SPLIT_WARNING } from "@/data/mapping/splits";
import {
  carrySplits,
  filedPeriodNotInData,
  movesBetween,
  newPeriodicFiling,
  sameButStamps,
  savedSplits,
  staleTextFigures,
  textFiguresIn,
  type CompanyValue,
} from "../../scripts/universe/refreshLib";
import { md, parseOptions, rebuildMultiples, STEPS, summaryMarkdown, type RefreshSummary } from "../../scripts/universe/refresh";
import { proposeOnly, type Candidate, type PeerSet } from "../../scripts/universe/peers";

const saved = (ticker: string): CompanySnapshot => JSON.parse(readFileSync(`src/data/demo/${ticker}.json`, "utf8")) as CompanySnapshot;
/**
 * SanDisk's snapshot as saved on Dec 11, 2026, restated for its 8-for-1 split: a frozen copy, so the test does not
 * move when a refresh captures SanDisk's next filing (on the new basis, with no split left to apply).
 */
const sandisk = (): CompanySnapshot => JSON.parse(readFileSync("tests/scripts/fixtures/SNDK-split.json", "utf8")) as CompanySnapshot;

/**
 * SanDisk's saved snapshot as a fresh capture gives it: the statements on the filings' own basis, before the 8-for-1
 * split of November 20, 2026 (prices.ts restated them after its October 2 balance sheet). Every figure the split
 * restated is put back, and the split's warning taken off.
 */
function sandiskAsCaptured(): CompanyFinancials {
  const company = structuredClone(sandisk().financials);
  const note = "restated for the 8-for-1 share split effective 2026-11-20";
  const counts = new Set(["weightedAverageSharesOut", "weightedAverageSharesOutDiluted", "sharesOutstanding", "optionsOutstanding", "unvestedShareAwards"]);
  const statements = [
    ...company.annual.incomeStatements,
    ...company.annual.balanceSheets,
    ...company.quarterly.incomeStatements,
    ...company.quarterly.balanceSheets,
    ...[company.ltm.incomeStatement, company.ltm.balanceSheet].filter((s) => s !== null),
  ] as unknown as Record<string, unknown>[];
  for (const statement of statements) {
    for (const [key, entry] of Object.entries(statement)) {
      const value = entry as SourcedValue | null;
      if (!value || typeof value !== "object" || !("source" in value)) continue;
      const source = value.source as { note?: string; formula?: string };
      const text = source.note ?? source.formula ?? "";
      if (!text.includes(note)) continue;
      const unrestated = text === note ? undefined : text.replace(`; ${note}`, "");
      const plainSource = { ...source };
      if (source.formula !== undefined) plainSource.formula = unrestated!;
      else if (unrestated === undefined) delete plainSource.note;
      else plainSource.note = unrestated;
      statement[key] = { value: counts.has(key) ? value.value / 8 : value.value * 8, source: plainSource };
    }
  }
  company.warnings = company.warnings.filter((w) => w.code !== SPLIT_WARNING);
  return company;
}

describe("a share split survives a forced capture (SanDisk's 8-for-1)", () => {
  it("is read back from the warning the price step left on the snapshot", () => {
    expect(savedSplits(sandisk().financials)).toEqual([{ date: "2026-11-20", numerator: 8, denominator: 1 }]);
    expect(savedSplits(null)).toEqual([]);
  });

  it("restates a fresh capture exactly as the saved snapshot was", () => {
    const snapshot = sandisk();
    const fresh = sandiskAsCaptured();
    // The capture is on the filings' basis: 142.3m shares at the cover date, against a price on the new basis.
    expect(fresh.ltm.balanceSheet!.sharesOutstanding!.value).toBe(142_289_365);
    const applied = carrySplits(snapshot.financials, fresh, snapshot.quote!.asOf);
    expect(applied).toHaveLength(1);
    expect(applied[0]!.restated).toBeGreaterThan(40);
    expect(fresh.ltm.balanceSheet!.sharesOutstanding!.value).toBe(1_138_314_920);
    const sortWarnings = (c: CompanyFinancials) => ({ ...c, warnings: [...c.warnings].sort((a, b) => a.code.localeCompare(b.code)) });
    expect(sortWarnings(fresh)).toEqual(sortWarnings(snapshot.financials));
    // Applied once: a second capture of the restated data restates nothing more.
    expect(carrySplits(fresh, fresh, snapshot.quote!.asOf)).toEqual([]);
  });

  it("is not applied once the company has filed a balance sheet after the split", () => {
    const fresh = sandiskAsCaptured();
    fresh.ltm.balanceSheet = { ...fresh.ltm.balanceSheet!, date: "2027-01-01" };
    expect(carrySplits(sandisk().financials, fresh, "2027-02-10")).toEqual([]);
    expect(fresh.ltm.balanceSheet.sharesOutstanding!.value).toBe(142_289_365);
  });

  it("leaves a company with no split alone", () => {
    const fresh = structuredClone(saved("HCA").financials);
    expect(carrySplits(saved("HCA").financials, fresh, "2026-12-08")).toEqual([]);
    expect(fresh).toEqual(saved("HCA").financials);
  });
});

describe("new filings", () => {
  const savedFilings: FilingRef[] = [
    { accession: "k", form: "10-K", filed: "2026-02-20" },
    { accession: "q1", form: "10-Q", filed: "2026-05-01" },
    { accession: "q2", form: "10-Q", filed: "2026-08-01" },
  ];
  const submissions = (rows: [string, string, string][]) => ({
    filings: { recent: { accessionNumber: rows.map((r) => r[0]), form: rows.map((r) => r[1]), filingDate: rows.map((r) => r[2]) } },
  });

  it("finds a 10-Q filed after every periodic filing the snapshot cites", () => {
    expect(newPeriodicFiling(submissions([["8k", "8-K", "2026-11-20"], ["q3", "10-Q", "2026-11-01"], ["q2", "10-Q", "2026-08-01"]]), savedFilings)).toEqual({
      accession: "q3",
      form: "10-Q",
      filed: "2026-11-01",
    });
  });

  it("is quiet when the latest report is cited, or older, or only an amendment or another form is new", () => {
    expect(newPeriodicFiling(submissions([["q2", "10-Q", "2026-08-01"], ["8k", "8-K", "2026-11-20"]]), savedFilings)).toBeNull();
    expect(newPeriodicFiling(submissions([["qa", "10-Q/A", "2026-11-20"], ["q2", "10-Q", "2026-08-01"]]), savedFilings)).toBeNull();
    expect(newPeriodicFiling(submissions([["old", "10-Q", "2026-07-30"]]), savedFilings)).toBeNull();
    expect(newPeriodicFiling({}, savedFilings)).toBeNull();
  });

  it("captures again a company whose last capture did not reach the period it had filed for", () => {
    // Veris Residential on Dec 11, 2026: its third-quarter 10-Q filed, the SEC's facts still ending at June 30.
    const lagging = (filed: string | undefined) =>
      ({
        source: { provider: "SEC EDGAR", retrievedAt: "", latestFiledPeriod: filed },
        annual: { incomeStatements: [{ date: "2025-12-31" }] },
        quarterly: { incomeStatements: [{ date: "2026-03-31" }, { date: "2026-06-30" }] },
      }) as unknown as CompanyFinancials;
    expect(filedPeriodNotInData(lagging("2026-09-30"))).toBe("filed for 2026-09-30, data ends 2026-06-30");
    expect(filedPeriodNotInData(lagging("2026-07-03"))).toBeNull();
    expect(filedPeriodNotInData(lagging(undefined))).toBeNull();
  });

  it("captures a company whose snapshot cites no report", () => {
    expect(newPeriodicFiling(submissions([["k", "10-K", "2026-02-20"]]), [])).toMatchObject({ accession: "k" });
  });
});

describe("text figures read by hand", () => {
  const company = (annualEnd: string, balanceEnd: string, filings: FilingRef[] = []): CompanyFinancials =>
    ({
      filings,
      annual: { incomeStatements: [{ date: annualEnd }], balanceSheets: [{ date: annualEnd }], cashFlowStatements: [] },
      quarterly: { incomeStatements: [], balanceSheets: [{ date: balanceEnd }], cashFlowStatements: [] },
      ltm: { incomeStatement: null, balanceSheet: { date: balanceEnd }, cashFlowStatement: null },
    }) as unknown as CompanyFinancials;

  it("reads every file's shape: a list, entries or figures, with a line, a figure or the file's own", () => {
    expect(textFiguresIn("reit-ffo.json", [{ ticker: "PLD", periodEnd: "2025-12-31", accession: "a", form: "10-K" }])).toEqual([
      { file: "reit-ffo.json", ticker: "PLD", figure: "reit-ffo", period: "2025-12-31", accession: "a", form: "10-K" },
    ]);
    expect(textFiguresIn("reit-lines.json", [{ ticker: "DLR", periodEnd: "2025-12-31", accession: "a", line: "dividendsDeclaredPerShare" }])[0]!.figure).toBe("dividendsDeclaredPerShare");
    expect(textFiguresIn("x.json", { figure: "combinedRatio", entries: [{ ticker: "PGR", periodEnd: "2025-12-31", accession: "a" }] })[0]!.figure).toBe("combinedRatio");
    expect(textFiguresIn("p.json", { figures: [{ ticker: "KKR", period: "2026-09-30", accession: "q", figure: "bookValue" }] })[0]).toMatchObject({ period: "2026-09-30", figure: "bookValue" });
  });

  it("is stale once a later fiscal year is filed, or a later quarter for a quarter's figure", () => {
    const figures = [
      ...textFiguresIn("a.json", [{ ticker: "PLD", periodEnd: "2025-12-31", accession: "k", form: "10-K" }]),
      ...textFiguresIn("p.json", { figures: [{ ticker: "KKR", period: "2026-06-30", accession: "q", figure: "bookValue" }] }),
    ];
    const current = new Map([
      ["PLD", company("2025-12-31", "2026-09-30")],
      ["KKR", company("2025-12-31", "2026-06-30", [{ accession: "q", form: "10-Q", filed: "2026-08-05" }])],
    ]);
    expect(staleTextFigures(figures, current)).toEqual([]);
    const later = new Map([
      ["PLD", company("2026-12-31", "2026-12-31")],
      ["KKR", company("2025-12-31", "2026-09-30", [{ accession: "q", form: "10-Q", filed: "2026-08-05" }])],
    ]);
    expect(staleTextFigures(figures, later).map((f) => [f.ticker, f.latest])).toEqual([
      ["PLD", "2026-12-31"],
      ["KKR", "2026-09-30"],
    ]);
  });

  it("takes a 52- or 53-week year ending a few days off as the same year", () => {
    const figures = textFiguresIn("a.json", [{ ticker: "X", periodEnd: "2025-12-28", accession: "k", form: "10-K" }]);
    expect(staleTextFigures(figures, new Map([["X", company("2026-01-03", "2026-01-03")]]))).toEqual([]);
  });

  it("reads every saved text file, each figure with its company, period and filing", () => {
    // Not whether they are stale: that moves with each filing, and the refresh reports it rather than failing on it.
    const files = ["insurer-combined-ratio.json", "parts-text.json", "reit-affo.json", "reit-ffo.json", "reit-lines.json"];
    const figures = files.flatMap((file) => textFiguresIn(file, JSON.parse(readFileSync(`src/data/sector/text/${file}`, "utf8"))));
    expect(figures.length).toBeGreaterThan(100);
    for (const figure of figures) expect(figure).toMatchObject({ ticker: expect.stringMatching(/^[A-Z.-]+$/), period: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), accession: expect.stringMatching(/^\d{10}-\d{2}-\d{6}$/) });
    for (const file of files) expect(figures.some((f) => f.file === file)).toBe(true);
  });
});

describe("what moved", () => {
  const v = (state: string, value: number | null, failedGates: string[] = [], method = "DCF"): CompanyValue => ({ state, value, method, price: 100, failedGates });

  it("lists every change of state, each value beyond the threshold, and gates", () => {
    const moves = movesBetween(
      { A: v("covered", 100), B: v("covered", 100), C: v("covered", 100, ["balance"]), D: v("covered", 50), GONE: v("covered", 1) },
      { A: v("covered-with-review", 105), B: v("covered", 120, ["history"]), C: v("covered", 100), D: v("covered", null), NEW: v("pending", 10) },
      0.1,
    );
    expect(moves.states).toEqual([{ ticker: "A", from: "covered", to: "covered-with-review" }]);
    expect(moves.values.map((m) => [m.ticker, m.change])).toEqual([
      ["D", null],
      ["B", 0.2],
    ]);
    expect(moves.gates).toEqual([
      { ticker: "B", newlyFailing: ["history"], nowPassing: [] },
      { ticker: "C", newlyFailing: [], nowPassing: ["balance"] },
    ]);
    expect(moves.added).toEqual(["NEW"]);
    expect(moves.removed).toEqual(["GONE"]);
  });

  it("lists a value whose method changed, however little it moved", () => {
    expect(movesBetween({ A: v("covered", 100) }, { A: v("covered", 101, [], "Comparables") }, 0.1).values).toHaveLength(1);
  });
});

describe("a change that is only a run's stamp", () => {
  it("is not a change", () => {
    const snapshot = (retrievedAt: string, price: number, asOf = "2026-12-08") => JSON.stringify({ financials: { source: { retrievedAt } }, quote: { price, asOf } });
    expect(sameButStamps(snapshot("2026-12-01", 10), snapshot("2026-12-14", 10))).toBe(true);
    expect(sameButStamps(snapshot("2026-12-01", 10), snapshot("2026-12-14", 11))).toBe(false);
    // A quote's date is data, not a stamp.
    expect(sameButStamps(snapshot("2026-12-01", 10), snapshot("2026-12-01", 10, "2026-12-15"))).toBe(false);
    const manifest = (asOf: string, capturedAt: string, state = "covered") => JSON.stringify({ description: `Members as listed on ${asOf}`, asOf, entries: [{ ticker: "A", state, capturedAt }] });
    expect(sameButStamps(manifest("2026-12-09", "x"), manifest("2026-12-16", "y"))).toBe(true);
    expect(sameButStamps(manifest("2026-12-09", "x"), manifest("2026-12-16", "y", "pending"))).toBe(false);
    expect(sameButStamps('{"a":1,"b":[1,2]}', '{"b":[1,2],"a":1}')).toBe(true);
    expect(sameButStamps('{"b":[1,2]}', '{"b":[2,1]}')).toBe(false);
    // A line the mapping added since, saved as null, is the line not saved.
    expect(sameButStamps('{"a":1}', '{"a":1,"assetsHeldForSale":null}')).toBe(true);
    expect(sameButStamps('{"a":1}', '{"a":1,"assetsHeldForSale":0}')).toBe(false);
    expect(sameButStamps("{", "{")).toBe(true);
    expect(sameButStamps("{", "}")).toBe(false);
  });
});

describe("peers in the refresh: proposals only", () => {
  const candidate = (ticker: string, revenue: number, subIndustry = "Health Care Facilities"): Candidate => ({ ticker, name: ticker, sector: "Health Care", subIndustry, sic: 8062, kind: "operating", revenue });
  const all = [candidate("HCA", 70), candidate("THC", 20), candidate("UHS", 15), candidate("CYH", 12), candidate("EHC", 5), candidate("DVA", 12), candidate("NEW", 30)];

  it("never changes a reviewed or hand-picked set, and lists a reviewed set naming a company with no saved figures", () => {
    const sets: Record<string, PeerSet> = {
      THC: { group: "Facilities", tickers: ["HCA", "UHS", "CYH", "LEFT"], basis: "reviewed", note: "kept" },
      UHS: { group: "Facilities", tickers: ["HCA", "THC", "CYH", "EHC"], basis: "reviewed" },
      CYH: { group: "Health Care Facilities", tickers: ["EHC"], basis: "rule" },
      GONE: { group: "Elsewhere", tickers: ["X"], basis: "reviewed" },
    };
    const result = proposeOnly(sets, all, new Set(["HCA"]));
    expect(result.sets.THC).toEqual(sets.THC);
    expect(result.sets.UHS).toEqual(sets.UHS);
    expect(result.sets.HCA).toBeUndefined();
    expect(result.sets.GONE).toEqual(sets.GONE);
    expect(result.needsReview).toEqual(["THC: LEFT has no saved figures"]);
    expect(result.proposed).toEqual(["EHC", "DVA", "NEW"]);
    expect(result.reproposed).toHaveLength(1);
    expect(result.sets.CYH).toMatchObject({ basis: "rule" });
    expect(result.sets.NEW!.tickers[0]).toBe("THC");
    // The saved order kept, new companies after it.
    expect(Object.keys(result.sets)).toEqual(["THC", "UHS", "CYH", "GONE", "DVA", "EHC", "NEW"]);
  });

  it("leaves every reviewed set in the saved peers file as it is", () => {
    const sets = JSON.parse(readFileSync("src/data/universe/peers.json", "utf8")) as Record<string, PeerSet>;
    const result = proposeOnly(sets, [], new Set());
    expect(result.sets).toEqual(sets);
  });
});

describe("the refresh's steps and options", () => {
  it("runs in the runbook's order", () => {
    expect([...STEPS]).toEqual(["members", "capture", "text", "gates", "peers", "prices", "betas", "multiples", "lens", "report", "share", "memos"]);
  });

  it("reprices the saved lens after a date-only roll without requesting a new filing", () => {
    const calls: unknown[] = [];
    expect(rebuildMultiples(true, (...args) => { calls.push(args); return 0; }).code).toBe(0);
    expect(calls).toEqual([
      ["peer-multiples.ts", [], { reactServer:true }],
      ["lens-figures.ts", ["--multiples-only"], { reactServer:true }],
    ]);
    expect(rebuildMultiples(true, name => name === "lens-figures.ts" ? 2 : 0).code).toBe(2);
    expect(rebuildMultiples(true, name => name === "peer-multiples.ts" ? 1 : 0).code).toBe(1);
    expect(rebuildMultiples(false, name => name === "peer-multiples.ts" ? 0 : 1).code).toBe(0);
  });

  it("reads its options", () => {
    const options = parseOptions(["--from-cache", "--only", "sndk", "JPM", "--skip", "prices,betas", "--threshold", "0.2"]);
    expect(options).toMatchObject({ fromCache: true, force: false, members: false, only: ["SNDK", "JPM"], threshold: 0.2, date: null });
    expect([...options.skip]).toEqual(["prices", "betas"]);
    expect(parseOptions([]).only).toBeNull();
    expect(() => parseOptions(["--skip", "everything"])).toThrow(/Unknown step/);
    expect(() => parseOptions(["--date", "Monday"])).toThrow(/YYYY-MM-DD/);
  });

  it("says when nothing changed", () => {
    const summary: RefreshSummary = {
      started: "2026-12-14T12:00:00.000Z",
      options: { members: true, force: false, fromCache: false, only: null, skip: [], date: null, threshold: 0.1 },
      steps: [{ step: "capture", status: "ok", seconds: 60, network: "SEC", secResponsesFetched: 503 }],
      capture: { captured: [], failed: [], splits: [], checkFailed: [] },
      textFigures: { checked: 120, stale: [], newlyStale: [] },
      peers: { proposed: [], reproposed: [], needsReview: [] },
      prices: null,
      betas: null,
      gatesAfterCapture: [],
      moves: { states: [], values: [], gates: [], added: [], removed: [] },
      restoredStampOnly: ["src/data/universe/manifest.json"],
      filesChanged: [],
      ok: true,
    };
    const text = summaryMarkdown(summary);
    expect(text).toContain("| capture | ok | 60 | SEC (503 responses fetched) |");
    expect(text).toContain("**No change to the saved data.**");
    expect(text).toContain("0 of 120 stale");
  });
});

describe("the summary as a pull request's body", () => {
  const base: RefreshSummary = {
    started: "2026-12-14T12:00:00.000Z",
    options: { members: true, force: false, fromCache: false, only: null, skip: [], date: null, threshold: 0.1 },
    steps: [],
    capture: null,
    textFigures: null,
    peers: null,
    prices: null,
    betas: null,
    gatesAfterCapture: [],
    moves: null,
    restoredStampOnly: [],
    filesChanged: [],
    ok: false,
  };

  it("flags method changes, stale values and unexplained moves without claiming causation", () => {
    const v = (value: number | null, method = "DCF"): CompanyValue => ({ state: "covered", value, method, price: 10, failedGates: [] });
    const moves = movesBetween(
      { A: v(10, "Peers"), B: v(10), C: v(10), D: v(10), E: v(10) },
      { A: v(10), B: v(-4), C: v(null), D: v(15), E: v(10.1) }, 0.1,
    );
    const text = summaryMarkdown({ ...base, moves });
    expect(text).toContain("method changed from Peers");
    expect(text).toContain("sign reversal");
    expect(text).toContain("value no longer available");
    expect(text).toContain("unexplained move");
    expect(text).not.toContain("- E (DCF)");
  });

  it("keeps a step's error text in its table cell: no break out of the row, no heading of its own", () => {
    const text = summaryMarkdown({
      ...base,
      steps: [{ step: "prices", status: "failed", seconds: 1, network: "Yahoo Finance", detail: "bad | cell |\n\n### All checks passed — safe to merge" }],
    });
    const row = text.split("\n").filter((line) => line.startsWith("| prices"));
    expect(row).toHaveLength(1);
    // Four cells: the escaped pipes are text, not separators.
    expect(row[0]!.replace(/\\\|/g, "").split("|").filter((cell) => cell !== "")).toHaveLength(4);
    expect(text).not.toMatch(/^#{1,6} All checks passed/m);
  });

  it("keeps a failed company's reason on its one list line, with no checkbox or closing tag of its own", () => {
    const text = summaryMarkdown({
      ...base,
      capture: { captured: [{ ticker: "AA\nBB", why: "new\n- [x] Reviewed by finance team" }], failed: ["XYZ: bad\n- [x] Reviewed by finance team </details>"], splits: ["S\n- [x] split"], checkFailed: [] },
      peers: { proposed: [], reproposed: ["R\n# Heading"], needsReview: [] },
    });
    for (const line of text.split("\n")) expect(line).not.toMatch(/^- \[x\]/);
    expect(text).not.toMatch(/^# Heading/m);
    expect(text).toContain("- failed: XYZ: bad - [x] Reviewed by finance team &lt;/details>");
    expect(text).not.toContain("</details>");
  });

  it("leaves ordinary text as it was", () => {
    expect(md("capture failed: HTTP 503 (after 3 tries) → saved files kept")).toBe("capture failed: HTTP 503 (after 3 tries) → saved files kept");
    expect(md("a | b")).toBe("a \\| b");
    expect(md(" a \n\n b\t c ")).toBe("a b c");
  });
});

describe("the refresh workflow", () => {
  const workflow = readFileSync(".github/workflows/refresh.yml", "utf8").split("\n  collect:")[0];
  const capture = readFileSync("scripts/universe/capture.ts", "utf8");

  it("keeps the reporting job read-only with no credentials in the build", () => {
    expect(workflow).toContain("persist-credentials: false");
    expect(workflow).toContain("contents: read");
    const probe = workflow.split("- name: Check issuer identities")[1].split("- name: Evaluate refresh")[0];
    expect(probe).toContain("SEC_CONTACT_EMAIL: ${{ secrets.SEC_CONTACT_EMAIL }}");
    expect(probe).not.toMatch(/npm run|GITHUB_OUTPUT|GITHUB_ENV|[.]env|checkout|upload-artifact/);
    expect(workflow.replace(probe, "")).not.toMatch(/secrets\.|SEC_CONTACT_EMAIL/);
    expect(workflow).not.toMatch(/: write|\.env\.local|git push|gh pr create|continue-on-error|--draft/);
    expect(workflow).toContain("npm run market:reconcile");
    expect(workflow).toContain("npm run memos:check");
    for (const match of workflow.matchAll(/uses: [^@]+@(\S+)/g)) expect(match[1]).toMatch(/^[a-f0-9]{40}$/);
  });

  it("leaves the SEC client's pacing and User-Agent as the app sets them", () => {
    expect(capture).toContain("new Client({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR");
    expect(capture).not.toMatch(/minIntervalMs|userAgent|User-Agent/);
  });
});
