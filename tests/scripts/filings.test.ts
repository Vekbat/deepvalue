import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { CompanyFactsJson } from "@/data/mapping/build";
import { EdgarProvider, filingsToRead } from "@/data/providers/edgar/provider";
import { EdgarClient, RefreshEdgarClient } from "@/data/providers/edgar/client";
import { itemSet } from "@/data/providers/edgar/eligibility";
import { assertFilingBasis, factsAtClose, filingsAtClose, priorListings, reconcileMembership, type MembershipAction } from "../../scripts/refresh/filings";
import { readManifest } from "../../scripts/universe/manifest";
import { collectPeers, repricePeers, requiredOutsidePeers } from "../../scripts/capture-peers";
import { MARKET_ADJUSTMENT } from "../../scripts/refresh/marketData";
import uhs from "./fixtures/UHS-peer.json";

vi.mock("server-only", () => ({}));

const window = { session: "2026-12-24", previousSession: "2026-12-18" };
const accns = [11, 12, 13].map(id => "0000123456-26-0000" + id);
const recent = {
  accessionNumber: accns, filingDate: ["2026-11-01", window.session, window.session],
  acceptanceDateTime: ["2026-11-01T19:00:00Z", "2026-12-24T13:00:00-05:00", "2026-12-24T18:00:01Z"],
  form: ["10-Q", "10-Q/A", "10-Q/A"], reportDate: accns.map(() => "2026-09-30"),
};
const input = { filings: { recent } };
const facts = (rows = [0, 1, 2]): CompanyFactsJson => ({ facts: { "us-gaap": {
  Revenues: { units: { USD: rows.map(i => ({
    accn: accns[i], filed: recent.filingDate[i], form: recent.form[i], start: "2026-07-01", end: "2026-09-30", val: [100, 115, 700][i],
  })) } },
  Assets: { units: { USD: [{ accn: accns[0], filed: recent.filingDate[0], form: "10-Q", end: "2026-09-30", val: 500 }] } },
} } });

describe("SEC acceptance at the exchange close", () => {
  it("amends only reported contexts and excludes after-close amendments before mapping, including on an early close", () => {
    const selected = filingsAtClose(input, window);
    expect(selected.changes.map(r => r.accession)).toEqual([accns[1]]);
    expect(selected.deferred.map(r => r.accession)).toEqual([accns[2]]);
    expect(filingsToRead("0000123456", selected.submissions).map(r => r.accession)).toEqual([accns[1], accns[0]]);
    const data = factsAtClose(facts(), selected);
    expect(data.facts["us-gaap"].Revenues.units!.USD.map(r => [r.val, r.accn])).toEqual([[115, accns[1]]]);
    expect(data.facts["us-gaap"].Assets.units!.USD[0].val).toBe(500);
    expect(JSON.stringify(factsAtClose(facts([2, 0, 1]), selected))).toEqual(JSON.stringify(data));
    expect(filingsAtClose(input, { session: "2026-12-31", previousSession: window.session }).changes[0].accession).toBe(accns[2]);
    expect(recent.form).toHaveLength(3);
  });

  it("uses an amendment's exact accession when Company Facts labels it with its base form", () => {
    // UNFI 0001020859-15-000044 is 10-K/A in Submissions and 10-K in Company Facts.
    const selected = filingsAtClose(input, window);
    const raw = facts();
    const amendment = raw.facts["us-gaap"].Revenues.units!.USD[1];
    amendment.form = "10-Q";
    const rows = factsAtClose(raw, selected).facts["us-gaap"].Revenues.units!.USD;
    expect(rows).toEqual([{ ...amendment, form: "10-Q/A" }]);
    expect(amendment.form).toBe("10-Q");
    for (const invalid of ["10-K", "10-K/A", "8-K"]) {
      amendment.form = invalid;
      expect(() => factsAtClose(raw, selected)).toThrow(/Invalid SEC fact/);
    }
    const original = facts();
    original.facts["us-gaap"].Revenues.units!.USD[0].form = "10-Q/A";
    expect(() => factsAtClose(original, selected)).toThrow(/Invalid SEC fact/);
  });

  it("never maps figures tagged in a current report, even once its event is accepted", () => {
    // A results-only 8-K accepted in an earlier week tags September cash that the
    // 10-Q omits. The release must not supply the missing input.
    const ids = ["0000123456-26-000021", "0000123456-26-000022"];
    const filings = { filings: { recent: {
      accessionNumber: ids, filingDate: ["2026-11-01", "2026-12-15"],
      acceptanceDateTime: ["2026-11-01T19:00:00Z", "2026-12-15T21:00:00Z"],
      form: ["10-Q", "8-K"], reportDate: ["2026-09-30", "2026-12-15"], items: ["", "2.02,9.01"],
    } } };
    const selected = filingsAtClose(filings, window);
    expect([...selected.accepted.keys()]).toEqual([ids[1], ids[0]]);
    const cash = (accn: string, form: string, filed: string, val: number) => ({ accn, form, filed, end: "2026-09-30", val });
    const data = factsAtClose({ facts: { "us-gaap": {
      CashAndCashEquivalentsAtCarryingValue: { units: { USD: [cash(ids[1], "8-K", "2026-12-15", 111)] } },
      Assets: { units: { USD: [cash(ids[0], "10-Q", "2026-11-01", 500), cash(ids[1], "8-K", "2026-12-15", 999)] } },
    } } }, selected);
    expect(data.facts["us-gaap"].CashAndCashEquivalentsAtCarryingValue).toBeUndefined();
    expect(data.facts["us-gaap"].Assets.units!.USD.map(r => [r.val, r.accn])).toEqual([[500, ids[0]]]);
    // A mislabeled fact is still an error, not silently dropped.
    expect(() => factsAtClose({ facts: { "us-gaap": { Assets: { units: { USD: [cash(ids[1], "10-Q", "2026-12-15", 1)] } } } } }, selected))
      .toThrow(/Invalid SEC fact/);
  });

  it("holds missing acceptance times, late facts, missing accession joins and incomplete source records", () => {
    const selected = filingsAtClose(input, window);
    expect(() => filingsAtClose({ filings: { recent: { ...recent, acceptanceDateTime: [] } } }, window)).toThrow(/acceptance/);
    expect(() => factsAtClose(facts([0, 2]), selected)).toThrow(/Pending SEC facts/);
    const mismatch = facts();
    mismatch.facts["us-gaap"].Revenues.units!.USD[1].accn = "0000123456-26-000999";
    expect(() => factsAtClose(mismatch, selected)).toThrow(/Unmatched/);
    const invalid = facts();
    invalid.facts["us-gaap"].Revenues.units!.USD[1].val = NaN;
    expect(() => factsAtClose(invalid, selected)).toThrow(/Invalid SEC fact/);
  });

  it("requires a matching disposition for each new 8-K and treats after-close events as deferred", () => {
    const events = { filings: { recent: { ...recent, form: ["10-Q", "8-K", "8-K"], items: ["", "2.01,9.01", "4.02"] } } };
    expect(() => filingsAtClose(events, window)).toThrow(/Unreviewed SEC event 8-K/);
    const review = { accession: accns[1], items: "2.01,9.01", evidence: "a".repeat(64), disposition: "reconciled" as const };
    expect(() => filingsAtClose(events, { ...window, reviewedEvents: [{ ...review, items: "9.01" }] })).toThrow(/Unreviewed/);
    expect(filingsAtClose(events, { ...window, reviewedEvents: [review] }).deferred[0].accession).toEqual(accns[2]);
  });

  it("matches a decision's item codes as a set, however SEC or the reviewer formatted or ordered them", () => {
    // Regression: "2.02, 7.01, 9.01" or a reordered list failed the exact string comparison.
    const events = { filings: { recent: { ...recent, form: ["10-Q", "8-K", "8-K"], items: ["", "9.01, 2.02,7.01", "4.02"] } } };
    const review = { accession: accns[1], items: "2.02,7.01,9.01", evidence: "a".repeat(64), disposition: "no-impact" as const };
    expect(filingsAtClose(events, { ...window, reviewedEvents: [review] }).deferred[0].accession).toEqual(accns[2]);
    expect(filingsAtClose(events, { ...window, reviewedEvents: [{ ...review, items: "2.02, 7.01, 9.01" }] }).changes.length).toBeGreaterThan(0);
    // A different set is still a different filing.
    expect(() => filingsAtClose(events, { ...window, reviewedEvents: [{ ...review, items: "2.02,9.01" }] })).toThrow(/Unreviewed/);
    expect(itemSet(" 9.01;2.02 ,2.02")).toBe("2.02,9.01");
  });

  it("maps the periodic report of an issuer withheld for an unresolved event only for that exact filing", () => {
    // The event stays unresolved: the issuer's valuation is withheld (pending-filings.json), its statements still map.
    const events = { cik: "123456", filings: { recent: { ...recent, form: ["10-Q", "8-K", "8-K"], items: ["", "2.02,7.01,9.01", "4.02"] } } };
    const held = { accession: accns[1], items: "2.02,7.01,9.01", evidence: "a".repeat(64), disposition: "withheld" as const,
      cik: "0000123456", form: "8-K", filed: window.session, accepted: new Date(recent.acceptanceDateTime[1]).toISOString(), period: "2026-09-30" };
    expect(filingsAtClose(events, { ...window, reviewedEvents: [held] }).changes.map(f => f.accession)).toEqual([accns[1]]);
    for (const change of [{ cik: "0000654321" }, { form: "8-K/A" }, { filed: "2026-12-23" }, { accepted: "2026-12-24T17:59:00.000Z" },
      { period: "2026-12-24" }, { items: "2.02,9.01" }])
      expect(() => filingsAtClose(events, { ...window, reviewedEvents: [{ ...held, ...change }] }), JSON.stringify(change)).toThrow(/Unreviewed SEC event/);
    expect(() => filingsAtClose({ filings: events.filings }, { ...window, reviewedEvents: [held] })).toThrow(/Unreviewed SEC event/);
  });

  it("rejects same-day mapped references without proof of timely acceptance", () => {
    const ref = { accession: accns[1], filed: window.session, form: "10-Q/A" };
    const check = (accepted?: string) => assertFilingBasis({ identity: uhs.identity, filings: [{ ...ref, accepted }] }, window.session);
    expect(() => check()).toThrow(/filing cutoff/);
    expect(() => check(recent.acceptanceDateTime[2])).toThrow(/filing cutoff/);
    expect(() => check(recent.acceptanceDateTime[1])).not.toThrow();
  });

  it("refreshes a pre-run SEC cache once, and holds rather than ignoring a long Retry-After", async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), "edgar-refresh-"));
    try {
      const url = "https://data.sec.gov/submissions/CIK0000123456.json";
      const fetchImpl = vi.fn(async () => Response.json({ value: 1 }));
      const options = { cacheDir, contactEmail: "sample@example.com", fetchImpl };
      await new EdgarClient(options).getJson(url, 60_000);
      for (const name of await readdir(cacheDir)) await utimes(join(cacheDir, name), new Date(0), new Date(Date.now() - 25_000));
      fetchImpl.mockImplementationOnce(async () => Response.json({ value: 2 }));
      const fresh = new RefreshEdgarClient(options);
      expect(await fresh.getJson(url, 60_000)).toEqual({ value: 2 });
      expect(await fresh.getJson(url, 60_000)).toEqual({ value: 2 });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      fetchImpl.mockImplementationOnce(async () => Response.json({}, { status: 429, headers: { "retry-after": "60" } }));
      await expect(fresh.getJson(url + "?test", 0)).rejects.toThrow(/later retry/);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });

  it("checks the issuer and acceptance before attempting to build financials", async () => {
    const ticker = { 0: { ticker: "FIX", cik_str: 123456, title: "Fixture" } };
    const provider = (cik: number) => new EdgarProvider({
      getJson: async (url: string) => url.includes("company_tickers") ? ticker : url.includes("submissions")
        ? { ...input, cik: "0000123456" } : { ...facts([0, 2]), cik },
    } as unknown as EdgarClient);
    await expect(provider(123457).getFinancials("FIX", window)).rejects.toThrow(/issuer mismatch/);
    await expect(provider(123456).getFinancials("FIX", window)).rejects.toThrow(/Pending SEC facts/);
  });
});

describe("effective membership", () => {
  const before = { ticker: "ONE", cik: "0000123456", security: "old-class-a" };
  const after = { ...before, ticker: "NEW" };
  const second = { ...before, ticker: "TWO", security: "old-class-b" };
  const action: MembershipAction = {
    kind: "symbol", before, after, announced: "2026-12-17T12:00:00Z", effective: "2026-12-24T18:00:01Z", evidence: "a".repeat(64),
  };
  const rows = (members: typeof before[]) => members.map(t => ({ ...t, addedToIndex: null }));
  const sec = (members: typeof before[]) => members.map(t => ({ ticker: t.ticker, cik_str: Number(t.cik) }));
  it("keeps distinct classes and queues a change effective one second after close", () => {
    const prior = [before, second];
    const held = reconcileMembership(window.session, prior, rows(prior), sec(prior), [action]);
    expect(held.queued).toEqual([action]);
    const next = reconcileMembership("2026-12-31", held.active, rows([after, second]), sec([after, second]), held.queued);
    expect(next.active).toEqual([after, second]);
    expect(next.historical).toEqual([before]);
    expect(next.queued).toEqual([]);
  });
  it("rejects ambiguous identities, mismatched CIKs and silent removals", () => {
    expect(() => reconcileMembership(window.session, [before], rows([before]), sec([before, before]), [])).toThrow(/Ambiguous/);
    expect(() => reconcileMembership(window.session, [before], rows([before]), [{ ticker: before.ticker, cik_str: 2 }], [])).toThrow(/conflicting SEC/);
    expect(() => reconcileMembership(window.session, [before], [], [], [])).toThrow(/removals/);
    expect(() => reconcileMembership(window.session, [before], rows([after]), sec([after]), [action])).toThrow(/Unverified/);
  });
  it("separates a spin-off, a merger into an existing issuer and a delisting", () => {
    const child = { ticker: "CHLD", security: "child-id", cik: "0000123457" };
    const spin = { ...action, kind: "spin-off" as const, after: child };
    const current = reconcileMembership("2026-12-31", [before], rows([before, child]), sec([before, child]), [spin]);
    expect(current.active).toHaveLength(2);
    const merged = reconcileMembership("2026-12-31", current.active, rows([child]), sec([child]), [{ ...spin, kind: "merger" }]);
    expect(merged.active).toEqual([child]);
    expect(reconcileMembership("2026-12-31", [child], [], [], [{ ...action, kind: "delist", before: child, after: null }]).historical).toEqual([child]);
  });
  it("excludes featured ex-members from active index listings", async () => {
    const manifest = await readManifest();
    const featured = { ...manifest.entries[0], featured: true, inIndex: false };
    expect(priorListings({ ...manifest, entries: [featured] })).toEqual([]);
  });
});

// Minimal UHS statement inputs from 2230f18, 10-Q 0001193125-26-451866 and 10-K 0001193125-26-071676.
// Modeled here as an outside peer. Prices and split are explicit scenarios, not a replacement data feed.
describe("outside peers at a staged close", () => {
  const snapshots = { UHS: uhs as unknown as CompanyFinancials };
  const quote = { ticker: "UHS", price: 174.91, asOf: window.session, marketCap: null, yearHigh: null, yearLow: null, source: "fixture" };
  const actions = { UHS: [] };
  const split = { date: "2026-12-21", numerator: 2, denominator: 1 };
  const priceAt = (price: number, splits: typeof split[] = []) =>
    repricePeers(snapshots, { UHS: { ...quote, price } }, { UHS: splits }, window.session, ["UHS"]).peers.UHS.figures;
  it("rebuilds dilution and claims independently with unchanged statements and one split", () => {
    const frozen = JSON.stringify(snapshots);
    for (const price of [174.91, 349.82]) {
      const shares = 57_652_117 + 1_036_843 + 2_050_594 * (1 - 131.53 / price);
      const claims = 5_707_341_000 - 168_749_000 + 213_000 + (1_512_000 + 21_012_000 + 22_386_000) / 3 * price * shares / 1_461_754_000;
      const peer = priceAt(price);
      expect(peer.dilutedShares).toBeCloseTo(shares, 5);
      expect(peer.netDebtAndOtherClaims).toBeCloseTo(claims, 4);
      const adjusted = priceAt(price / 2, [split]);
      expect(adjusted.dilutedShares).toBeCloseTo(2 * shares, 5);
      expect(adjusted.netDebtAndOtherClaims).toBeCloseTo(claims, 4);
    }
    expect(JSON.stringify(snapshots)).toBe(frozen);
  });
  it("holds a ticker with a different company or a conflicting live SEC mapping",()=>{
    const mismatch={UHS:{...snapshots.UHS,identity:{...snapshots.UHS.identity,cik:"0000320193"}}};
    expect(()=>repricePeers(mismatch,{UHS:quote},actions,window.session,["UHS"])).toThrow(/SEC identity/);
    expect(()=>repricePeers(snapshots,{UHS:quote},actions,window.session,["UHS"],[])).toThrow(/SEC identity/);
    const row={ticker:"UHS",cik_str:Number(snapshots.UHS.identity.cik)};
    expect(()=>repricePeers(snapshots,{UHS:quote},actions,window.session,["UHS"],[row,row])).toThrow(/SEC identity/);
    expect(()=>repricePeers(mismatch,{UHS:quote},actions,window.session,["UHS"],[{...row,cik_str:320193}])).toThrow(/SEC identity/);
  });
  it("includes additions, excludes overlapping members and stale subjects, and preserves curated order", () => {
    const sets = { FIX: { tickers: ["UHS", "NEW", "AB"] }, OLD: { tickers: ["DEAD"] } };
    expect(requiredOutsidePeers(["FIX", "UHS"], sets)).toEqual(["AB", "NEW"]);
    expect(sets.FIX.tickers).toEqual(["UHS", "NEW", "AB"]);
    expect(requiredOutsidePeers(["HCA"], { HCA: { tickers: ["DEAD"] } })).not.toContain("DEAD");
  });
  it("never returns partial, stale or unmatched peer figures", () => {
    const price = { UHS: quote };
    expect(() => repricePeers(snapshots, price, actions, window.session, ["UHS", "NEW"])).toThrow(/NEW/);
    expect(() => repricePeers(snapshots, price, {}, window.session, ["UHS"])).toThrow(/actions/);
    expect(() => repricePeers(snapshots, price, actions, "2026-12-31", ["UHS"])).toThrow(/close/);
    expect(() => priceAt(0)).toThrow(/close/);
    expect(() => priceAt(10, [split, split])).toThrow(/actions/);
    expect(() => repricePeers(snapshots, price, actions, window.session, [])).toThrow(/stale/);
  });
  it("fetches the requested close and refuses to emit a batch when a later peer fails", async () => {
    const market = { history: vi.fn(async () => ({
      provider: "fixture", symbol: "UHS", currency: "USD", exchangeTimezone: "America/New_York", adjustment: MARKET_ADJUSTMENT,
      firstSession: window.session, splits: [], bars: [{ date: window.session, open: 200, high: 201, low: 199, close: 200, adjustedClose: 200 }],
    })) };
    const filings = { getFinancials: vi.fn(async () => snapshots.UHS) };
    const result = await collectPeers(["UHS"], window.session, window.previousSession, filings, market);
    expect(result.peers.UHS.quote?.price).toBe(200);
    expect(result.peers.UHS.figures).toEqual(priceAt(200));
    expect(filings.getFinancials).toHaveBeenCalledWith("UHS", window);
    await expect(collectPeers(["UHS", "NEW"], window.session, window.previousSession, filings, market)).rejects.toThrow(/NEW/);
  });
});
