import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import { basisIssue } from "@/data/universe/eligibility";
import { limitations, noteCovers, reviewClose, transactionNote } from "@/data/universe/transactionNotes";
import { workspaceSymbol } from "@/data/universe/symbols";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { decemberReviews, reviewedEvents, type ReviewedEvent } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { reviewTransactions, supersedingReport } from "../../scripts/refresh/transactionReview";
import { filingLabel } from "@/data/universe/filingHolds";
import { inspectFilingQueue, type EventTarget } from "../../scripts/refresh/submissionWindow";

const expected = new Set(directory.map(r => r.cik_str)).size;
const steris: EventTarget = {
  cik: "0001757898", accession: "0001193125-26-492126", filed: "2026-12-09",
  accepted: "2026-12-09T21:33:38.000Z", form: "8-K", period: "2026-12-09",
  classification: "transaction", items: ["2.01", "2.03", "9.01"],
};
function activity(event: EventTarget, previous = "2026-12-08", session = "2026-12-11", symbol = "STE"): Activity {
  const none = { count: 0, example: null };
  return Activity.parse({
    schema: 2, previous, session, sampled: session + "T23:00:00.000Z", digest: "a".repeat(64),
    expected, checked: expected, interrupted: false, failures: [],
    changes: [{ symbol, periodic: none, deferred: none, reports: [],
      events: { count: 1, example: event.accession }, queue: [event] }],
  });
}

// Every decision, December's and any appended later: bound to its issuer, its SEC accession and the filing's own
// documents on sec.gov. A withhold or filed-basis decision needs the note written for exactly that accession, looked up
// under the workspace ticker (NWS files as News Corp, whose note is NWSA's), agreeing with it on withholding; every note
// belongs to a decision in the log that it covers, December's or a later one.
function checkDecisions(rows: readonly ReviewedEvent[], notes: typeof limitations = limitations) {
  expect(new Set(rows.map(([s, a]) => s + "/" + a)).size).toBe(rows.length);
  for (const [symbol, accession, disposition, hash, sources] of rows) {
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(sources.length).toBeGreaterThan(0);
    for (const [url, sourceHash] of sources) {
      expect(new URL(url).origin).toBe("https://www.sec.gov");
      expect(url).toContain("/" + accession.replaceAll("-", "") + "/");
      expect(sourceHash).toMatch(/^[a-f0-9]{64}$/);
    }
    if (disposition === "withhold" || disposition === "filed-basis") {
      const note = notes[workspaceSymbol(symbol)];
      expect(noteCovers(note, accession), symbol + " " + accession).toBe(true);
      expect(!!note.withhold, symbol + " " + accession).toBe(disposition === "withhold");
    }
  }
  for (const [ticker, note] of Object.entries(notes)) {
    expect(rows.some(([symbol, accession]) => workspaceSymbol(symbol) === ticker && noteCovers(note, accession)), ticker).toBe(true);
  }
}

it("binds the 138 December decisions to the correct issuer, SEC accession and captured primary and exhibit hashes", () => {
  // The fixed archive is December's. Later decisions are appended after it and never change these counts.
  expect(decemberReviews).toHaveLength(138);
  expect(new Set(decemberReviews.map(([s,a]) => s + a)).size).toBe(138);
  expect(new Set(decemberReviews.map(([,a]) => a)).size).toBe(135);
  expect(reviewedEvents.slice(0, decemberReviews.length)).toEqual(decemberReviews);
  checkDecisions(reviewedEvents);
  // Each December note is bound to a December decision.
  const december = Object.entries(limitations).filter(([, note]) => note.through <= reviewClose);
  for (const [ticker, note] of december)
    expect(decemberReviews.some(([symbol, accession]) => workspaceSymbol(symbol) === ticker && noteCovers(note, accession)), ticker).toBe(true);
});

it("accepts the first decision appended after the December archive", () => {
  // Regression: the count test pinned the whole log at 138, so the first real decision failed CI.
  const later: ReviewedEvent = ["STE", "0001757898-26-700001", "no-impact", "b".repeat(64),
    [["https://www.sec.gov/Archives/edgar/data/1757898/000175789826700001/ste-20261218.htm", "c".repeat(64)]]];
  const log = [...decemberReviews, later];
  checkDecisions(log);
  expect(log.slice(0, decemberReviews.length)).toEqual(decemberReviews);
  expect(log).toHaveLength(139);
});

it("accepts a later decision with its own exact-accession note, and a grouped symbol's note under its workspace ticker", () => {
  // Regression: every note had to be one of December's, so a new ITW filed-basis decision and its note failed CI.
  const accession = "0000049826-26-000201";
  const itw: ReviewedEvent = ["ITW", accession, "filed-basis", "b".repeat(64),
    [["https://www.sec.gov/Archives/edgar/data/49826/000004982626000201/itw-20261218.htm", "c".repeat(64)]]];
  const note = { through: "2026-12-17", accession, text: "Illinois Tool Works released results through December 17." };
  checkDecisions([...decemberReviews, itw], { ...limitations, ITW: note });
  // Its note without the decision, or the decision without its note, still fails.
  expect(() => checkDecisions(decemberReviews, { ...limitations, ITW: note })).toThrow();
  expect(() => checkDecisions([...decemberReviews, itw])).toThrow();
  // News Corp's December decisions are filed under NWS; the note covering all three is NWSA's.
  const nws = decemberReviews.filter(([symbol]) => symbol === "NWS");
  expect(nws.map(([, accession]) => noteCovers(limitations.NWSA, accession))).toEqual([true, true, true]);
  // A later decision filed under another class's symbol (FOX) withholds the company saved as FOXA, under whose ticker
  // its note is found; under the symbol it would be missed.
  const fox: ReviewedEvent = ["FOX", "0001754301-26-000301", "withhold", "b".repeat(64),
    [["https://www.sec.gov/Archives/edgar/data/1754301/000175430126000301/fox-20261218.htm", "c".repeat(64)]]];
  const foxa = { through: "2026-12-17", accession: "0001754301-26-000301", withhold: true as const, text: "Fox agreed a sale." };
  checkDecisions([...decemberReviews, fox], { ...limitations, FOXA: foxa });
  expect(() => checkDecisions([...decemberReviews, fox], { ...limitations, FOX: foxa })).toThrow();
});

it("withholds a reviewed acquisition, detects missing rows and rejects changed item codes on the same accession", () => {
  const result = reviewTransactions(activity(steris));
  expect(result.withheld).toEqual(["STE"]);
  expect(result.reviews[0]).toMatchObject({ disposition: "withhold", note: expect.stringContaining("Xodus") });
  expect(result.holds[0]).toContain("Missing reviewed SEC events");
  const changed = reviewTransactions(activity({ ...steris, items: ["2.01"] }));
  expect(changed.reviews[0].disposition).toBe("unresolved");
  expect(changed.holds.join(" ")).toContain(steris.accession);
  expect(changed.digest).not.toBe(result.digest);
});

it("preserves Costco's reviewed dividend exclusion even though the filing lists only results and exhibits", () => {
  const cost: EventTarget = {
    cik: "0000909832", accession: "0000909832-26-000181", filed: "2026-12-10",
    accepted: "2026-12-10T21:20:01.000Z", form: "8-K", period: "2026-12-10",
    classification: "results", items: ["2.02", "9.01"],
  };
  const reviewed = reviewTransactions(activity(cost, "2026-12-08", "2026-12-11", "COST"));
  expect(reviewed.withheld).toEqual(["COST"]);
  expect(reviewed.reviews[0]).toMatchObject({ disposition: "withhold", note: expect.stringContaining("special dividend") });
});

it("routes later routine filings, notes the residue and stops on tripwire, unknown or unread material events", () => {
  const future = { ...steris, accession: "0001757898-26-654321", accepted: "2026-12-15T20:00:00.000Z",
    filed: "2026-12-15", period: "2026-12-15", classification: "other" as const };
  const next = (event: EventTarget) => activity(event, "2026-12-11", "2026-12-18");
  // An officer or director change alone clears by rule (plan P1); incomplete coverage still holds the release.
  const routine = next({ ...future, items: ["5.02", "9.01"] });
  expect(reviewTransactions(routine)).toMatchObject({ holds: [], reviews: [{ disposition: "governance" }] });
  expect(reviewTransactions({ ...routine, interrupted: true, checked: expected - 1 }).holds).toHaveLength(1);
  // Withheld by rule, or a Schedule 13D whose document is not read: the issuer is held.
  for (const change of [
    { items: [], form: "OTHER" }, { items: [], form: "SCHEDULE 13D" },
    { items: ["5.02"], form: "8-K/A" }, { items: ["5.02", "7.01", "9.01"], form: "8-K/A" },
    { items: ["2.01", "2.02"], classification: "transaction" as const },
    { items: ["2.02", "2.03", "3.02", "9.01"], classification: "financing" as const },
    { items: ["3.02"], classification: "financing" as const },
  ]) {
    expect(reviewTransactions(next({ ...future, ...change })).holds.join(" ")).toContain(future.accession);
  }
  // No rule covers these (owner decision D6): published on the filed statements with the generic cited note, no hold.
  for (const change of [
    { items: ["5.02", "7.01", "9.01"] }, { items: ["8.01"] },
    { items: [], form: "424B3" }, { items: ["2.02", "2.03", "9.01"], classification: "financing" as const },
    { items: ["2.02"], form: "8-K/A", classification: "results" as const },
  ]) {
    const event = { ...future, ...change };
    expect(reviewTransactions(next(event)), JSON.stringify(change)).toMatchObject({ holds: [], pending: [],
      filedBasis: [{ ticker: "STE" }], reviews: [{ disposition: "filed-basis", note: "Filing not yet reviewed (" + filingLabel(event) +
        "). Values stay on the filed statements and do not reflect it." }] });
  }
});

it.each([["10-Q", ["2.02"]], ["10-K", ["2.02", "9.01"]], ["10-Q", ["2.02", "7.01", "9.01"]], ["10-K", ["2.02", "7.01"]]])(
  "supersedes an earnings release by the issuer's own %s in the window, else retains filed statements (%j)", (form, items) => {
  // Plan P2 and decision D5: a release (Item 2.02, with 7.01 and 9.01 at most) never feeds a figure to the model.
  const release: EventTarget = { ...steris, accession: "0001757898-26-654321", accepted: "2026-12-15T20:00:00.000Z",
    filed: "2026-12-15", period: "2026-12-15", items, classification: "results" };
  const results = activity(release, "2026-12-11", "2026-12-18");
  expect(reviewTransactions(results)).toMatchObject({ holds: [], filedBasis: [{ ticker: "STE" }], reviews: [{
    disposition: "filed-basis", periodicAccession: null,
    note: "Results announcement only (" + filingLabel(release) + "). Retain filed statements until reconciled.",
  }] });
  const target = { cik: steris.cik, accession: "0001757898-26-654322", form,
    filed: "2026-12-17", accepted: "2026-12-17T17:00:00.000Z", period: "2026-10-31" };
  const week = (...reports: typeof target[]) => {
    const next = structuredClone(results);
    next.changes[0].reports = reports.map(t => ({ target: t, review: "not-requested" as const }));
    next.changes[0].periodic = { count: reports.length, example: reports[0]?.accession ?? null };
    return reviewTransactions(Activity.parse(next));
  };
  // Its own report for the period it announces, accepted in the same window, a day or two later: superseded, no note.
  expect(week(target)).toMatchObject({ holds: [], filedBasis: [], reviews: [{ disposition: "reconciled", periodicAccession: target.accession, note: null }] });
  // Beside an amendment the original still supersedes it (the mapping step holds a week with two reports on its own).
  const amendment = { ...target, accession: "0001757898-26-654323", form: form + "/A", accepted: "2026-12-17T18:00:00.000Z" };
  expect(week(target, amendment).reviews[0]).toMatchObject({ disposition: "reconciled", periodicAccession: target.accession });
  // An amendment alone, a report for a period more than 100 days before the release, or two originals supersede
  // nothing: the release keeps its note (and the issuer publishes on its last filed statements).
  for (const reports of [[amendment], [{ ...target, period: "2026-09-05" }],
    [target, { ...target, accession: "0001757898-26-654324", form: form === "10-Q" ? "10-K" : "10-Q", period: "2026-09-30" }]]) {
    expect(week(...reports), reports.map(r => r.form + " " + r.period).join()).toMatchObject({ holds: [], filedBasis: [{ ticker: "STE" }],
      reviews: [{ disposition: "filed-basis", periodicAccession: null }] });
  }
  // Another registrant's report never supersedes the issuer's release.
  expect(supersedingReport(release, [target])).toEqual(target);
  expect(supersedingReport(release, [{ ...target, cik: "0001234567" }])).toBeUndefined();
});

it("keeps the reviewer's December reconciliation and supersedes the same shape in a later week by rule", () => {
  // Casey's Dec 8 release (2.02, 9.01) and 10-Q, as captured.
  const release: EventTarget = { cik: "0000726958", accession: "0000726958-26-000093", filed: "2026-12-08",
    period: "2026-12-08", accepted: "2026-12-08T21:30:23.000Z", form: "8-K", items: ["2.02", "9.01"], classification: "results" };
  const target = { cik: release.cik, accession: "0000726958-26-000094", form: "10-Q", filed: "2026-12-08",
    accepted: "2026-12-08T21:31:19.000Z", period: "2026-10-31" };
  const december = activity(release, "2026-12-08", "2026-12-11", "CASY");
  december.changes[0].reports.push({ target, review: "not-requested" });
  december.changes[0].periodic = { count: 1, example: target.accession };
  expect(reviewTransactions(december).reviews[0]).toMatchObject({ disposition: "reconciled", periodicAccession: target.accession });
  // The same shape in a later week has no reviewed row: its own same-window 10-Q supersedes it by rule (plan P2).
  const later = structuredClone(december);
  later.previous = "2026-12-11";
  later.session = "2026-12-18";
  later.sampled = "2026-12-18T23:00:00.000Z";
  Object.assign(later.changes[0].queue[0], { accession: "0000726958-26-000193", filed: "2026-12-15", accepted: "2026-12-15T21:30:23.000Z" });
  Object.assign(later.changes[0].reports[0].target, { accession: "0000726958-26-000194", filed: "2026-12-15", accepted: "2026-12-15T21:31:19.000Z" });
  later.changes[0].events.example = "0000726958-26-000193";
  later.changes[0].periodic.example = "0000726958-26-000194";
  const superseded = reviewTransactions(Activity.parse(later));
  expect(superseded).toMatchObject({ holds: [], filedBasis: [],
    reviews: [{ disposition: "reconciled", periodicAccession: "0000726958-26-000194" }] });
});

it("keeps December's share-record decision for a proxy and clears a new DEF 14A by rule", () => {
  const proxy: EventTarget = { cik: "0000002969", accession: "0001308179-26-000456", filed: "2026-12-10",
    period: "2027-01-28", accepted: "2026-12-10T11:00:54.000Z", form: "DEF 14A", items: [], classification: "other" };
  expect(reviewTransactions(activity(proxy, "2026-12-08", "2026-12-11", "APD")).reviews[0].disposition).toBe("share-record");
  // A proxy is a meeting and its agenda, never a valuation input (plan P1): it publishes with no note.
  const next: EventTarget = { ...proxy, accession: "0001308179-26-000999", filed: "2026-12-16", accepted: "2026-12-16T11:00:54.000Z" };
  const cleared = reviewTransactions(activity(next, "2026-12-11", "2026-12-18", "APD"));
  expect(cleared).toMatchObject({ holds: [], pending: [], filedBasis: [], reviews: [{ disposition: "governance" }] });
  // An amended proxy is not on the rule's list: no rule covers it, so it takes the generic note (D6).
  const amended = reviewTransactions(activity({ ...next, form: "DEF 14A/A" }, "2026-12-11", "2026-12-18", "APD"));
  expect(amended).toMatchObject({ holds: [], filedBasis: [{ ticker: "APD" }], reviews: [{ disposition: "filed-basis" }] });
});

it("opens no review for untagged 13F-HR, 11-K and ARS filings and none for a plain results release", () => {
  const cik = steris.cik;
  const rows: [string, string, string, number][] = [
    ["0001757898-26-700001", "13F-HR", "", 0], ["0001757898-26-700002", "11-K", "", 0],
    ["0001757898-26-700003", "ARS", "", 0], ["0001757898-26-700004", "13F-HR/A", "", 0],
    ["0001757898-26-700005", "8-K", "2.02,9.01", 1],
  ];
  const page = (list: typeof rows) => ({ cik, filings: { files: [], recent: {
    accessionNumber: list.map(r => r[0]), filingDate: list.map(() => "2026-12-15"),
    acceptanceDateTime: list.map(() => "2026-12-15T20:00:00.000Z"), reportDate: list.map(() => ""),
    form: list.map(r => r[1]), items: list.map(r => r[2]), primaryDocDescription: list.map(() => ""),
    isXBRL: list.map(r => r[3]), isInlineXBRL: list.map(r => r[3]),
  } } });
  const week = (list: typeof rows) => {
    const { events } = inspectFilingQueue(page(list), cik, "2026-12-11", "2026-12-18");
    const none = { count: 0, example: null };
    return reviewTransactions(Activity.parse({
      schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
      expected, checked: expected, interrupted: false, failures: [],
      changes: [{ symbol: "STE", periodic: none, deferred: none, reports: [],
        events: { count: events.length, example: events[0].accession }, queue: events }],
    }));
  };
  expect(week(rows)).toMatchObject({ holds: [], reviews: [{ accession: "0001757898-26-700005", disposition: "filed-basis" }] });
  // A tagged plan report could reach Company Facts, so it stays in review.
  const tagged = week([...rows, ["0001757898-26-700006", "11-K", "", 1]]);
  expect(tagged.reviews.map(r => [r.accession, r.form, r.disposition])).toEqual([
    ["0001757898-26-700005", "8-K", "filed-basis"], ["0001757898-26-700006", "OTHER", "unresolved"]]);
  expect(tagged.holds).toHaveLength(1);
});

it("preserves historical accounts, excludes only invalid headlines and removes notes when a later period covers the event", () => {
  for (const ticker of ["STE", "GDDY", "BA", "APO", "NWSA", "CRL", "COST"]) {
    const { financials: company, quote }: { financials: CompanyFinancials; quote: { asOf: string } } =
      JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8"));
    const ltm = company.ltm.incomeStatement!;
    const original = structuredClone(company);
    // The signed-off Dec 11 basis is September for these issuers except Costco.
    // Future weekly data can advance beyond that period.
    expect(transactionNote(company, "2026-12-08")).toBeUndefined();
    if (ltm.date < limitations[ticker].through) {
      // At the saved release's close, which its statements' filings precede (Costco's 10-Q for the quarter to Nov 22 was
      // filed after the Dec 11 close, so the Dec 18 statements are not that close's).
      expect(quote.asOf >= "2026-12-11").toBe(true);
      const note = transactionNote(company, quote.asOf);
      expect(note).toContain(limitations[ticker].accession);
      expect(basisIssue(company, quote.asOf)).toBe(["STE", "GDDY", "BA", "COST"].includes(ticker) ? note : undefined);
    }
    expect(company).toEqual(original);
    if (ticker === "COST") {
      ltm.date = "2026-11-22";
      expect(transactionNote(company, "2026-12-18")).toContain("0000909832-26-000181");
    }
    ltm.date = "2026-12-31";
    expect(transactionNote(company, "2027-02-12")).toBeUndefined();
  }
  // Daily purchases are different from the cumulative program totals.
  expect(limitations.NWSA.text).toContain((26973 + 28539 + 28539).toLocaleString("en-US"));
  expect(limitations.NWSA.text).toContain((11741 + 12422 + 12422).toLocaleString("en-US"));
});

it("holds an unregistered equity sale, notes mixed officer votes and corporate actions regardless of issuer",()=>{
  const event={...steris,accession:"0001757898-27-123456",filed:"2026-12-16",accepted:"2026-12-16T16:00:00.000Z"};
  // Item 3.02 is a tripwire: the issuer is withheld by rule.
  expect(reviewTransactions(activity({...event,classification:"financing" as const,items:["2.03","3.02"]},"2026-12-11","2026-12-18")).holds)
    .toEqual([expect.stringContaining(event.accession + " unresolved SEC event (8-K 2.03,3.02): withholds STE by rule (Item 3.02, unregistered sale of equity)")]);
  // No rule covers these: the generic cited note (owner decision D6), never a clearance.
  for(const row of [
    {...event,classification:"other" as const,items:["5.02","5.07","9.01"]},
    {...event,classification:"results" as const,items:["2.02","8.01","9.01"]},
  ]) expect(reviewTransactions(activity(row,"2026-12-11","2026-12-18")),row.items.join()).toMatchObject({ holds: [],
    reviews: [{ disposition: "filed-basis", note: expect.stringMatching(/^Filing not yet reviewed /) }] });
  // A merger communication is a pending deal: published on standalone values with a cited note (plan P1).
  const deal=reviewTransactions(activity({...event,form:"425",items:[]},"2026-12-11","2026-12-18"));
  expect(deal).toMatchObject({ holds: [], pending: [], reviews: [{ disposition: "filed-basis",
    note: "Pending transaction filing (425 filed Dec 16, 2026 (SEC 0001757898-27-123456)). Values stay standalone on the filed statements." }] });
  expect(deal.filedBasis.map(r=>r.ticker)).toEqual(["STE"]);
});
