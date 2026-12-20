// The Dec 18 2026 weekly run (50584737283 on e020512b) stopped the whole release at "Rebuild all companies and verify the
// data-only tree offline": Deere's FY2026 10-K (period Nov 1 2026) mapped, tied and was read, DE's balance sheet moved
// past the captive finance figures reviewed through Aug 2 2026, and lens-figures.ts --multiples-only failed "DE stale
// captive finance basis". One company's problem never holds the release (owner policy), so a periodic report past any
// hand-reviewed, evidence-hashed figure set is now left unread, like one past a reviewed mapping rule: the stage
// (liveFilings.ts checkMapped) and, on its own, the proposal verifier (verifyReports, reportsRead, verifyCarried) apply
// the same rule (reviewedFigures.ts pastReview). tests/refresh/carried.test.ts stages DE's carry end to end.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import directory from "../../scripts/refresh/issuer-baseline.json";
import lensFile from "@/data/reference/lens-figures.json";
import affiliateRows from "@/data/reference/affiliateReview.json";
import {
  APD_AFFILIATE_PERIOD, FORD_CREDIT_PERIOD, REVIEWED_TEXT_FILES, REVIEWED_WINDOW, unresolvedStale, verifyAffiliates, verifyLens, verifyText,
} from "../../scripts/refresh/disclosures";
import { pastReview, pastReviewText } from "../../scripts/refresh/reviewedFigures";
import { Activity } from "../../scripts/refresh/secActivity";
import type { PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { proposalCoverage, verifyReports } from "../../scripts/refresh/verifyProposal";
import { pastRule } from "../../scripts/refresh/overrideGuards";
import { coveringReport, heldFor, carryReasonText, holdEnds, REVIEWED_FIGURES } from "@/data/universe/filingHolds";
import { CarryReason } from "../../scripts/refresh/pendingFilings";

const main = (t: string): CompanyFinancials => JSON.parse(readFileSync(join("src/data/demo", t + ".json"), "utf8")).financials;
const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
const textFiles = Object.fromEntries(REVIEWED_TEXT_FILES.map(f => [f, JSON.parse(readFileSync(join("src/data/sector/text", f), "utf8"))]));

/** Deere's 10-K as the SEC listed it on Dec 17 2026. */
const deere: PeriodicTarget = { cik: "0000315189", accession: "0001104659-26-138268", filed: "2026-12-17",
  accepted: "2026-12-17T16:13:02.000Z", form: "10-K", period: "2026-11-01" };

describe("the reviewed figure sets a periodic report runs past", () => {
  it("names DE's captive finance figures for its FY2026 10-K, and nothing for the 10-Q they were reviewed against", () => {
    expect(pastReview("DE", deere)).toEqual([{ figures: "captive-finance", through: "2026-08-02" }]);
    expect(pastReviewText("DE", deere)).toBe("DE 10-K for 2026-11-01 runs past reviewed figures (captive finance through 2026-08-02)");
    expect(pastReview("DE", { form: "10-Q", period: "2026-08-02" })).toEqual([]);
    // No reviewed mapping rule covers DE: on e020512b nothing kept the report out.
    expect(pastRule("DE", deere)).toBeNull();
  });

  it("covers every set the weekly checks pin to a filing period", () => {
    const cases: [string, string, string, unknown][] = [
      ["GM", "10-K", "2026-12-31", [{ figures: "captive-finance", through: "2026-09-30" }]],
      ["CAT", "10-K", "2026-12-31", [{ figures: "captive-finance", through: "2026-09-30" }]],
      ["AEE", "10-K", "2026-12-31", [{ figures: "utility", through: "2026-09-30" }]],
      // ATO's fiscal year ends Sep 30: its first quarter is past the window too.
      ["ATO", "10-Q", "2026-12-31", [{ figures: "utility", through: "2026-09-30" }]],
      ["F", "10-K", "2026-12-31", [{ figures: "ford-credit", through: FORD_CREDIT_PERIOD }]],
      ["ADM", "10-K", "2026-12-31", [{ figures: "affiliate", through: "2026-09-30" }]],
      ["APD", "10-Q", "2026-12-31", [{ figures: "affiliate", through: APD_AFFILIATE_PERIOD }]],
      ["O", "10-K", "2026-12-31", ["reit-affo", "reit-ffo", "reit-lines"].map(figures => ({ figures, through: "2025-12-31" }))],
      ["HST", "10-K", "2026-12-31", [{ figures: "reit-affo", through: "2025-12-31" }, { figures: "reit-ffo", through: "2025-12-31" },
        { figures: "reit-lines", through: "2026-06-30" }]],
      ["CB", "10-K", "2026-12-31", [{ figures: "combined-ratio", through: "2025-12-31" }]],
      ["KKR", "10-K", "2026-12-31", [{ figures: "parts-text", through: "2026-09-30" }]],
      ["BRK-B", "10-Q", "2027-03-31", [{ figures: "parts-text", through: "2026-09-30" }]],
    ];
    for (const [t, form, period, sets] of cases) expect(pastReview(t, { form, period }), t + " " + form + " " + period).toEqual(sets);
    // An annual figure stays good through the next fiscal year's 10-Qs, and goes stale with its 10-K or anything after.
    expect(pastReview("O", { form: "10-Q", period: "2026-09-30" })).toEqual([]);
    expect(pastReview("CB", { form: "10-Q", period: "2026-09-30" })).toEqual([]);
    expect(pastReview("O", { form: "10-Q", period: "2027-03-31" }).map(s => s.figures)).toEqual(["reit-affo", "reit-ffo", "reit-lines"]);
    // An issuer with no reviewed figures, and a 52-53 week year a few days off its reviewed period, are not past anything.
    expect(pastReview("AAPL", { form: "10-K", period: "2026-09-26" })).toEqual([]);
    expect(pastReview("CB", { form: "10-K", period: "2026-01-04" })).toEqual([]);
    // Every set has its words on every surface.
    expect(Object.keys(REVIEWED_FIGURES).sort()).toEqual(["affiliate", "captive-finance", "combined-ratio", "ford-credit", "parts-text",
      "reit-affo", "reit-ffo", "reit-lines", "utility"]);
  });

  it("knows every issuer a reviewed set names", () => {
    const next = { form: "10-K", period: "2027-12-31" };
    const named = new Set([...REVIEWED_WINDOW.map(r => r[0]), "F", "APD", ...Object.keys(affiliateRows),
      ...REVIEWED_TEXT_FILES.flatMap(f => verifyText(f, textFiles[f]).map(x => x.ticker))]);
    expect(named.size).toBeGreaterThan(80);
    for (const t of named) expect(pastReview(t, next), t).not.toEqual([]);
    // The window table is the one the evidence hash binds, and the statements on main match it.
    expect(Object.keys({ ...lensFile.captives, ...lensFile.utilities }).sort()).toEqual(REVIEWED_WINDOW.map(r => r[0]));
    expect(verifyLens(lensFile as never, main)).toBe(REVIEWED_WINDOW.length);
  });
});

/**
 * Reading a report as the mapping would: a new latest 10-Q or 10-K and the statements moved to its period (the annual
 * ones too for a 10-K). Enough for every reviewed-figure check, which reads only those dates and the latest report.
 */
function read(c: CompanyFinancials, form: string, period: string): CompanyFinancials {
  const f = structuredClone(c);
  const filed = addDays(period, 40);
  f.filings.push({ accession: c.identity.cik + "-27-900001", form, filed, accepted: filed + "T21:00:00.000Z" } as CompanyFinancials["filings"][number]);
  f.ltm.balanceSheet = { ...f.ltm.balanceSheet!, date: period };
  f.ltm.incomeStatement = { ...f.ltm.incomeStatement!, date: period };
  f.source = { ...f.source, latestFiledPeriod: period };
  if (form === "10-K") {
    f.annual.balanceSheets = [...f.annual.balanceSheets, { ...f.annual.balanceSheets.at(-1)!, date: period }];
    f.annual.incomeStatements = [...f.annual.incomeStatements, { ...f.annual.incomeStatements.at(-1)!, date: period }];
  }
  return f;
}
/** Whether the weekly checks (validateDisclosures, verifyLens, verifyAffiliates, Ford Credit) would stop on `candidate`. */
function checksFail(ticker: string, candidate: CompanyFinancials) {
  const lookup = (t: string) => t === ticker ? candidate : main(t);
  const fails = (check: () => unknown) => { try { check(); return false; } catch { return true; } };
  const figures = REVIEWED_TEXT_FILES.flatMap(f => verifyText(f, textFiles[f])).filter(f => f.ticker === ticker);
  return fails(() => verifyLens(lensFile as never, lookup)) || fails(() => verifyAffiliates(affiliateRows, lookup)) ||
    (ticker === "F" && candidate.ltm.balanceSheet?.date !== FORD_CREDIT_PERIOD) ||
    unresolvedStale(figures, new Map([[ticker, candidate]])).length > 0;
}

describe("the rule against the checks it keeps from stopping the release", () => {
  // Each issuer a reviewed set names, reading its next 10-Q and its next 10-K: the rule leaves a report unread exactly
  // when reading it would fail a check. On e020512b the stage read all of them.
  const tickers = [...new Set([...REVIEWED_WINDOW.map(r => r[0]), "F", "APD", ...Object.keys(affiliateRows),
    ...REVIEWED_TEXT_FILES.flatMap(f => verifyText(f, textFiles[f]).map(x => x.ticker))])].sort();
  it("accepts every saved covering report including the historical HST special", () => {
    expect(tickers.filter(t => pastReview(t, coveringReport(main(t))!).length)).toEqual([]);
    for (const t of tickers) {
      const current = main(t);
      expect(pastReview(t, coveringReport(current)!, current), t).toEqual([]);
    }
  });
  it("checks accessions and actual annual dates, including a short transition year", () => {
    for (const t of ["DE", "ADM", "APD"]) {
      const report = { ...coveringReport(main(t))!, accession: "0000000001-26-990001" };
      expect(pastReview(t, report), t).toHaveLength(1);
    }
    const de = main("DE");
    de.annual.balanceSheets.at(-1)!.date = "2025-11-03";
    expect(pastReview("DE", coveringReport(de)!, de)).toHaveLength(1);
    const transition = read(main("O"), "10-K", "2026-06-30");
    transition.filings.at(-1)!.form = "10-KT";
    const q = read(transition, "10-Q", "2026-09-30");
    expect(checksFail("O", q)).toBe(true);
    expect(pastReview("O", {form:"10-Q",period:"2026-09-30"}, q)).toHaveLength(3);
  });
  it("agrees with them for every such issuer's next 10-Q and 10-K", () => {
    const disagree: string[] = [];
    for (const t of tickers) {
      const c = main(t);
      const quarter = addDays(c.ltm.balanceSheet!.date, 91), year = addDays(c.annual.balanceSheets.at(-1)!.date, 364);
      for (const [form, period] of [["10-Q", quarter], ["10-K", year === c.ltm.balanceSheet!.date ? addDays(year, 364) : year]]) {
        const past = pastReview(t, { form, period }).length > 0;
        if (past !== checksFail(t, read(c, form, period))) disagree.push(t + " " + form + " " + period + (past ? " unread" : " read"));
      }
    }
    expect(disagree).toEqual([]);
  }, 120_000);

  it("reproduces the Dec 18 failure for DE's 10-K read, and passes main's statements kept", () => {
    const mapped = read(main("DE"), "10-K", deere.period);
    expect(() => verifyLens(lensFile as never, t => t === "DE" ? mapped : main(t))).toThrow("DE stale captive finance basis");
    expect(verifyLens(lensFile as never, main)).toBe(REVIEWED_WINDOW.length);
  });
});

describe("the proposal verifier, on its own", () => {
  const expected = new Set(directory.map(r => r.cik_str)).size;
  const none = { count: 0, example: null };
  const week = (symbol: string, report: PeriodicTarget) => Activity.parse({
    schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
    expected, checked: expected, interrupted: false, failures: [],
    changes: [{ symbol, deferred: none, queue: [], events: none, periodic: { count: 1, example: report.accession },
      reports: [{ target: report, review: { ...report, digest: "d".repeat(64), evidence: 2, tags: ["Assets", "LiabilitiesAndStockholdersEquity"], balance: "tied" } }] }],
  });
  const cites = (ticker: string, accessions: string[]) => (t: string) => t === ticker ? new Set(accessions) : null;
  const reason = "DE 10-K for 2026-11-01 runs past reviewed figures (captive finance through 2026-08-02), but the candidate reads it";

  it("rejects a candidate that reads DE's 10-K, though it ties and the statements cite it", () => {
    expect(() => verifyReports(week("DE", deere), [deere], [], cites("DE", [deere.accession]))).toThrow(reason);
    expect(() => proposalCoverage({ activity: week("DE", deere), read: [deere], candidate: () => null, published: () => null,
      session: "2026-12-18", tickers: [] })).toThrow(reason);
  });

  it("accepts it as the stage leaves it: not read, a mapping failure, the saved statements main's", () => {
    const failed = { ticker: "DE", subject: "mapping" as const, report: deere };
    expect(verifyReports(week("DE", deere), [], [failed], cites("DE", []))).toEqual([failed]);
  });

  it("rejects a REIT's 10-K read past its reviewed FFO, AFFO and filing text (Realty Income)", () => {
    const c = main("O");
    const report: PeriodicTarget = { cik: c.identity.cik, accession: c.identity.cik + "-27-000101", filed: "2026-12-17",
      accepted: "2026-12-17T21:00:00.000Z", form: "10-K", period: "2026-11-30" };
    expect(() => verifyReports(week("O", report), [report], [], cites("O", [report.accession])))
      .toThrow("O 10-K for 2026-11-30 runs past reviewed figures (REIT AFFO through 2025-12-31, REIT FFO through 2025-12-31, " +
        "REIT filing text through 2025-12-31), but the candidate reads it");
    expect(verifyReports(week("O", report), [], [{ ticker: "O", subject: "mapping", report }], cites("O", []))).toHaveLength(1);
  });
});

describe("the carry's words and register entry", () => {
  const check = { kind: "report" as const, subject: "mapping", since: "2026-12-18", report: deere };
  it("names each set and the period it was reviewed through", () => {
    expect(carryReasonText({ kind: "contained", check, reviewed: [{ figures: "captive-finance", through: "2026-08-02" }] }))
      .toBe("The 10-K for the period ended Nov 1, 2026, filed Dec 17, 2026 (SEC 0001104659-26-138268) is not read into the " +
        "statements: the reviewed captive finance figures apply through the period ended Aug 2, 2026 and await re-review.");
    expect(carryReasonText({ kind: "contained", check, reviewed: [{ figures: "reit-affo", through: "2025-12-31" },
      { figures: "reit-ffo", through: "2025-12-31" }] })).toMatch(/: the reviewed REIT AFFO figures \(period ended Dec 31, 2025\) and REIT FFO figures \(period ended Dec 31, 2025\) await re-review\.$/);
    // With a reviewed mapping rule as well, both are named.
    expect(carryReasonText({ kind: "contained", check, rule: { basis: "basis", through: "2026-08-02" },
      reviewed: [{ figures: "affiliate", through: "2026-08-02" }] }))
      .toMatch(/the statements wait for the rule to be reviewed\. The reviewed equity-method affiliate figures apply through the period ended Aug 2, 2026 and await re-review\.$/);
  });

  it("joins three kinds of review as a series", () => {
    expect(heldFor({events:[],carry:{since:check.since,from:null,reasons:[
      {kind:"identity",symbol:"DE",cik:deere.cik,listed:[],filing:null},
      {kind:"contained",check,rule:{basis:"basis",through:"2026-08-02"},reviewed:[{figures:"affiliate",through:"2026-08-02"}]}
    ]}})).toBe("SEC identity, mapping and figure review");
  });

  it("says when a carry past several sets ends", () => {
    const reviewed = (["reit-affo", "reit-ffo", "reit-lines"] as const).map(figures => ({ figures, through: "2025-12-31" }));
    const hold = { events: [], checks: [check], carry: { since: "2026-12-18", reasons: [{ kind: "contained" as const, check, reviewed }],
      from: { asOf: "2026-12-11", snapshot: "a".repeat(64), row: "b".repeat(64) } } };
    expect(holdEnds(hold as never)).toMatch(/^the REIT AFFO, REIT FFO and REIT filing text figures are reviewed for the new statements, and /);
    expect(carryReasonText(hold.carry.reasons[0])).toMatch(/: the reviewed REIT AFFO figures \(period ended Dec 31, 2025\), REIT FFO figures \(period ended Dec 31, 2025\) and REIT filing text figures \(period ended Dec 31, 2025\) await re-review\.$/);
  });

  it("accepts only the known sets, at least one, each with a period", () => {
    const parse = (reviewed: unknown) => CarryReason.safeParse({ kind: "contained", check, reviewed }).success;
    expect(parse([{ figures: "captive-finance", through: "2026-08-02" }])).toBe(true);
    expect(parse([{ figures: "segments", through: "2026-08-02" }])).toBe(false);
    expect(parse([{ figures: "captive-finance" }])).toBe(false);
    expect(parse([])).toBe(false);
    // Unsorted, repeated or not-past sets are rejected with the register (tests/refresh/carried.test.ts).
  });
});
