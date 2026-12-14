import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import { basisIssue } from "@/data/universe/eligibility";
import { limitations, transactionNote } from "@/data/universe/transactionNotes";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { reviewedEvents } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";

const expected = new Set(directory.map(r => r.cik_str)).size;
const steris: EventTarget = {
  cik: "0001757898", accession: "0001193125-26-492126", filed: "2026-12-09",
  accepted: "2026-12-09T21:33:38.000Z", form: "8-K", period: "2026-12-09",
  classification: "transaction", items: ["2.01", "2.03", "9.01"],
};
function activity(event: EventTarget, previous = "2026-12-08", session = "2026-12-11"): Activity {
  const none = { count: 0, example: null };
  return Activity.parse({
    schema: 2, previous, session, sampled: session + "T23:00:00.000Z", digest: "a".repeat(64),
    expected, checked: expected, interrupted: false, failures: [],
    changes: [{ symbol: "STE", periodic: none, deferred: none, reports: [],
      events: { count: 1, example: event.accession }, queue: [event] }],
  });
}

it("binds 138 decisions to the correct issuer, SEC accession and captured primary and exhibit hashes", () => {
  expect(reviewedEvents).toHaveLength(138);
  expect(new Set(reviewedEvents.map(([s,a]) => s + a)).size).toBe(138);
  expect(new Set(reviewedEvents.map(([,a]) => a)).size).toBe(135);
  for (const [symbol, accession, disposition, hash, sources] of reviewedEvents) {
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(sources.length).toBeGreaterThan(0);
    for (const [url, sourceHash] of sources) {
      expect(new URL(url).origin).toBe("https://www.sec.gov");
      expect(url).toContain("/" + accession.replaceAll("-", "") + "/");
      expect(sourceHash).toMatch(/^[a-f0-9]{64}$/);
    }
    if (disposition === "withhold") expect(limitations[symbol]).toMatchObject({ accession, withhold: true });
  }
  for (const [ticker, entry] of Object.entries(limitations)) {
    expect(reviewedEvents.some(([symbol, accession]) =>
      symbol === (ticker === "NWSA" ? "NWS" : ticker) && accession === entry.accession)).toBe(true);
  }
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

it("routes later routine filings but stops on opaque, mixed, amended or unreviewed material events", () => {
  const future = { ...steris, accession: "0001757898-26-654321", accepted: "2026-12-15T20:00:00.000Z",
    filed: "2026-12-15", period: "2026-12-15", classification: "other" as const };
  const next = (event: EventTarget) => activity(event, "2026-12-11", "2026-12-18");
  const routine = next({ ...future, items: ["5.02", "9.01"] });
  expect(reviewTransactions(routine).holds).toHaveLength(1);
  expect(reviewTransactions({ ...routine, interrupted: true, checked: expected - 1 }).holds).toHaveLength(2);
  for (const change of [
    { items: ["5.02", "7.01", "9.01"] }, { items: ["8.01"] }, { items: ["5.02"], form: "8-K/A" },
    { items: [], form: "OTHER" }, { items: [], form: "SCHEDULE 13D" }, { items: [], form: "424B3" },
    { items: ["2.01", "2.02"], classification: "transaction" as const },
    { items: ["3.02"], classification: "financing" as const },
  ]) {
    expect(reviewTransactions(next({ ...future, ...change })).holds.join(" ")).toContain(future.accession);
  }
  const results = next({ ...future, items: ["2.02", "9.01"], classification: "results" });
  expect(reviewTransactions(results).reviews[0]).toMatchObject({ disposition: "unresolved", periodicAccession: null });
  const target = { cik: steris.cik, accession: "0001757898-26-654322", form: "10-Q",
    filed: future.filed, accepted: future.accepted, period: "2026-10-31" };
  results.changes[0].reports.push({ target, review: "not-requested" });
  results.changes[0].periodic = { count: 1, example: target.accession };
  expect(reviewTransactions(results).reviews[0]).toMatchObject({ disposition: "unresolved", periodicAccession: null });
});

it("preserves historical accounts, excludes only invalid headlines and removes notes when a later period covers the event", () => {
  for (const ticker of ["STE", "GDDY", "BA", "APO", "NWSA", "CRL", "COST"]) {
    const company: CompanyFinancials = JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).financials;
    const ltm = company.ltm.incomeStatement!;
    const original = structuredClone(company);
    // The signed-off Dec 11 basis is September for these issuers except Costco.
    // Future weekly data can advance beyond that period.
    expect(transactionNote(company, "2026-12-08")).toBeUndefined();
    if (ltm.date < limitations[ticker].through) {
      const note = transactionNote(company, "2026-12-11");
      expect(note).toContain(limitations[ticker].accession);
      expect(basisIssue(company, "2026-12-11")).toBe(["STE", "GDDY", "BA", "COST"].includes(ticker) ? note : undefined);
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

it("holds unreviewed capital changes, mixed officer votes and corporate actions regardless of issuer",()=>{
  const event={...steris,accession:"0001757898-27-123456",filed:"2026-12-16",accepted:"2026-12-16T16:00:00.000Z"};
  for(const row of [
    {...event,form:"425",items:[]},
    {...event,classification:"financing" as const,items:["2.03","3.02"]},
    {...event,classification:"other" as const,items:["5.02","5.07","9.01"]},
    {...event,classification:"results" as const,items:["2.02","8.01","9.01"]},
  ]) expect(reviewTransactions(activity(row,"2026-12-11","2026-12-18")).holds[0]).toContain(event.accession);
});
