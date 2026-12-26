import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { minorityClaim } from "@/workspace/capital";
import type { HistoricalFinancials } from "@/engines/shared/financials";
import { target } from "@/data/reference/exchangeCalendar";
import { LISTED_MINORITIES } from "@/data/reference/listedMinorities";
import { liveMinorities } from "../../scripts/refresh/liveInputs";
import { keptInputs } from "../../scripts/refresh/liveStage";
import { collectInputs } from "../../scripts/refresh/liveMarket";
import { buildMinorities, LISTED_SUBSIDIARIES, REVIEWED_OWNERSHIP, validateMinorities, verifyShareCounts } from "../../scripts/refresh/minorities";
import { minorityFixture } from "../../scripts/refresh/minoritiesFixture";
import { priorListings } from "../../scripts/refresh/filings";
import { type Currency, dueWindow, RATE_SERIES } from "../../scripts/refresh/lateRates";
import { pendingChanges } from "../../scripts/refresh/membership";
import { verifyInputs } from "../../scripts/refresh/verifyProposal";
import type { Manifest } from "../../scripts/universe/manifest";
import { together } from "../../scripts/refresh/together";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));
const session = "2026-12-24", previous = "2026-12-18";
const published = structuredClone(LISTED_MINORITIES);
/** A release as the saved file would hold it on December 18, whatever week the repository's own file is from. */
function december18() {
  const evidence = minorityFixture(previous);
  evidence.provider = "Yahoo Finance";
  for (const row of evidence.observations) row.ownership = { ...REVIEWED_OWNERSHIP[row.parent as keyof typeof REVIEWED_OWNERSHIP] };
  return buildMinorities(evidence, previous);
}
const saved = december18();
type Count = [string, number];
/** Yahoo's replies on Christmas Eve: every quote present, and each subsidiary's counts as saved unless replaced. */
function yahoo(changed: Record<string, Count[]> = {}, broken: string[] = []): typeof fetch {
  const zones = { USD: "America/New_York", AUD: "Australia/Sydney", HKD: "Asia/Hong_Kong" }, open = { USD: "T14:30Z", AUD: "T23:00Z", HKD: "T01:30Z" };
  return async input => {
    const url = new URL(String(input)), symbol = decodeURIComponent(url.pathname.split("/").at(-1)!);
    if (broken.includes(symbol)) return Response.json({ chart: { error: null, result: [] } });
    const chart = (currency: string, zone: string, every: string, stamp: number, price: number) => Response.json({ chart: { error: null, result: [{
      meta: { symbol, currency, exchangeTimezoneName: zone, dataGranularity: every }, timestamp: [stamp], indicators: { quote: [{ close: [price] }] } }] } });
    if (symbol.endsWith("=X")) return chart("USD", "Europe/London", "5m", Date.parse(session + "T21:00Z") / 1000, symbol === "HKDUSD=X" ? 0.1276 : 0.6581);
    const stake = LISTED_SUBSIDIARIES.find(s => s.symbol === symbol)!, row = saved.parents[stake.parent];
    if (url.pathname.includes("timeseries")) {
      const rows = (changed[symbol] ?? [[row.sharesAsOf, row.shares]]).map(([asOfDate, raw]) => ({ asOfDate, reportedValue: { raw } }));
      return Response.json({ timeseries: { error: null, result: ["annualOrdinarySharesNumber", "quarterlyOrdinarySharesNumber"].map(type =>
        ({ meta: { symbol: [symbol], type: [type] }, [type]: rows })) } });
    }
    const day = stake.currency === "AUD" ? "2026-12-23" : session;
    return chart(stake.currency, zones[stake.currency], "1d", Date.parse(day + open[stake.currency]) / 1000, row.price);
  };
}
async function collect(...feed: Parameters<typeof yahoo>) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-26T12:00:00Z") });
  vi.stubGlobal("fetch", yahoo(...feed));
  vi.stubEnv("SHARE_RUN_ID", "");
  Object.assign(LISTED_MINORITIES, saved);
  return buildMinorities(await liveMinorities(session, previous), session);
}
const mpc = saved.parents.MPC;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); Object.assign(LISTED_MINORITIES, published); });

describe("a subsidiary share count with no capture from before the close", () => {
  it.each<[string, Count[], Count]>([
    ["a later count", [[mpc.sharesAsOf, mpc.shares], ["2026-12-15", mpc.shares + 5]], ["2026-12-15", mpc.shares + 5]],
    ["a revised count", [[mpc.sharesAsOf, mpc.shares - 7]], [mpc.sharesAsOf, mpc.shares - 7]],
    ["a series that dropped the saved count", [["2026-06-30", 900]], ["2026-06-30", 900]],
  ])("keeps the last evidenced count, flagged, for %s", async (_name, counts, [asOf, count]) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = await collect({ MPLX: counts }), row = file.parents.MPC;
    expect(row).toMatchObject({ shares: mpc.shares, sharesAsOf: mpc.sharesAsOf, sharesPublished: mpc.sharesPublished, sharesHeld: { asOf, count } });
    expect(row.minorityValueUsd).toBe(Math.round((1 - row.parentShare) * mpc.shares * row.price));
    expect(Object.entries(file.parents).filter(([, r]) => r.sharesHeld).map(([t]) => t)).toEqual(["MPC"]);
    validateMinorities(file, session);
    verifyShareCounts(file, saved, target("2026-12-25"));
    expect(keptInputs({ asOf: session }, file)).toEqual([`MPC: kept MPLX's ${mpc.sharesAsOf} share count of ${mpc.shares}. The source now lists ${count} as of ${asOf}, with no capture from before the close.`]);
  });

  it("says so in the company's own note, and nothing where the count is current", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const note = () => minorityClaim({ ...JSON.parse(readFileSync("src/data/demo/MPC.json", "utf8")).financials, symbol: "MPC" } as HistoricalFinancials, null).basis;
    const flagged = await collect({ MPLX: [[mpc.sharesAsOf, mpc.shares], ["2026-12-15", 1_020_000_000]] });
    Object.assign(LISTED_MINORITIES, flagged);
    expect(note()).toContain(`(as of ${mpc.sharesAsOf}, the last count we could confirm: the source now lists 1,020 million as of 2026-12-15)`);
    const plain = await collect();
    Object.assign(LISTED_MINORITIES, plain);
    expect(note()).toContain(`million shares (as of ${mpc.sharesAsOf}):`);
  });

  it("still stops for a malformed series, and names every failing input", async () => {
    await expect(collect({ MPLX: [["2026-12-15", 0]] })).rejects.toThrow();
    await expect(collect({ MPLX: [[mpc.sharesAsOf, 5], [mpc.sharesAsOf, 6]] })).rejects.toThrow(/MPLX ambiguous/);
    await expect(collect({}, ["1928.HK", "AUDUSD=X"])).rejects.toThrow(/^2 inputs failed/);
  });

  it("has the verifier refuse a new count without this week's capture, or a flag that hides one", async () => {
    const file = await collect(), week = target("2026-12-25");
    verifyShareCounts(file, saved, week);
    const next = (change: object) => ({ ...file, parents: { ...file.parents, MPC: { ...file.parents.MPC, sharesPublished: undefined, shares: mpc.shares + 5, sharesAsOf: "2026-12-15", ...change } } });
    verifyShareCounts(next({ sharesObservedBy: "2026-12-24T12:00:00Z", sharesObservationRun: "123" }), saved, week);
    for (const change of [{}, { sharesObservedBy: "2026-12-24T18:30:00Z" }, { sharesObservedBy: "2026-12-17T12:00:00Z" },
      { sharesObservedBy: "2026-12-24T12:00:00Z", sharesHeld: { asOf: "2026-12-15", count: 1 } }])
      expect(() => verifyShareCounts(next(change), saved, week)).toThrow(/no capture from this week/);
    expect(() => verifyShareCounts(next({ shares: mpc.shares, sharesAsOf: mpc.sharesAsOf, sharesPublished: "2026-12-24T12:00:00Z" }), saved, week)).toThrow(/evidence changed/);
    expect(() => validateMinorities(next({ shares: mpc.shares, sharesAsOf: mpc.sharesAsOf, sharesPublished: mpc.sharesPublished,
      sharesHeld: { asOf: mpc.sharesAsOf, count: mpc.shares } }), session)).toThrow(/flagged without a difference/);
  });
});

describe("the proposal verifier's inputs", () => {
  const read = (path: string) => JSON.parse(readFileSync("src/data/" + path + ".json", "utf8"));
  it("compares the candidate's own files with main's, and refuses an app index that says something else", async () => {
    const manifest: Manifest = { ...read("universe/manifest"), asOf: previous };
    delete manifest.indexChange;
    const yields = read("reference/yields"), week = target("2026-12-25"), file = await collect();
    for (const c of Object.keys(RATE_SERIES)) delete yields[c].late;
    const main = { manifest, yields, minorities: saved };
    const rates = { friday: "2026-12-25", session, mode: "reconstructed", pointInTime: false, observations: (Object.keys(RATE_SERIES) as Currency[]).map(currency => ({
      currency, series: RATE_SERIES[currency], date: dueWindow(currency, week).from, value: 4, unit: "percent", published: null, retrieved: "2026-12-26T12:00:00.000Z",
      digest: "f".repeat(64), url: "https://example.invalid", batch: null })) };
    // Every change recorded by December 24 that the saved list does not have yet.
    const reviewed = pendingChanges(session, priorListings(manifest)).map(({ announced, effective, source, added, removed }) => {
      const plain = (l: { ticker: string; name: string }) => ({ ticker: l.ticker, name: l.name });
      return { announced, effective, source, added: added.map(plain), removed: removed.map(plain) };
    });
    const list: Manifest = reviewed.length ? { ...manifest, indexChange: { checked: session, source: "Table", reviewed, unreviewed: { added: [], removed: [], reclassified: [] } } }
      : { ...manifest, asOf: session };
    const candidate = { manifest: list, index: list, minorities: file,
      yields: Object.fromEntries(Object.entries(yields).map(([c, r]) => [c, { ...(r as object), value: 0.04, asOf: dueWindow(c as Currency, week).from }])) };
    const membership = { asOf: list.asOf, source: list.source, indexChange: list.indexChange ?? null };
    const verify = (change: object = {}) => verifyInputs({ week, rates, membership, main, candidate, ...change });
    verify();
    expect(() => verify({ membership: { ...membership, asOf: "2026-12-23" } })).toThrow(/Membership evidence/);
    expect(() => verify({ candidate: { ...candidate, index: { ...list, asOf: "2026-12-23" } } })).toThrow(/app's index/);
    expect(() => verify({ candidate: { ...candidate, yields: { ...candidate.yields, EUR: { ...yields.EUR, value: 0.04, asOf: "2026-12-22" } } } })).toThrow(/EUR/);
    expect(() => verify({ rates: { ...rates, observations: rates.observations.slice(1) } })).toThrow();
    const main18 = { ...file, parents: { ...file.parents, MPC: { ...file.parents.MPC, shares: 1, sharesAsOf: "2026-12-15" } } };
    expect(() => verify({ candidate: { ...candidate, minorities: main18 } })).toThrow(/MPC new share count/);
  });
});

describe("collection", () => {
  const no = (message: string) => async () => { throw Error(message); };
  it("reports every failing input together and runs them all", async () => {
    const read = vi.fn(async () => "members");
    await expect(collectInputs({ rates: no("GBP late"), members: read, subsidiaries: no("MPLX metadata") })).rejects.toThrow("2 inputs failed: GBP late; MPLX metadata");
    expect(read).toHaveBeenCalled();
    await expect(together([no("only this")])).rejects.toThrow(/^only this$/);
    expect(await together([async () => 1, async () => 2])).toEqual([1, 2]);
  });
});

describe("the Thursday share capture", () => {
  const capture = readFileSync(".github/workflows/share-observations.yml", "utf8"), release = readFileSync(".github/workflows/refresh.yml", "utf8");
  const times = [...capture.matchAll(/cron: "(\d+) (\d+) \* \* 4"\n\s+timezone: "America\/New_York"/g)].map(([, m, h]) => Number(h) + Number(m) / 60);
  it("runs more than once, early enough that a five-hour delay still beats a 13:00 close", () => {
    expect(times).toHaveLength(3);
    expect(capture.match(/cron:/g)).toHaveLength(3);
    expect(times.filter(t => t + 5 < 13).length).toBeGreaterThanOrEqual(2);
  });
  it("takes the last completed run of that Thursday, in whatever order GitHub lists them", () => {
    const filter = /jq -r --arg day "\$thursday" '([^']+)'/.exec(release)![1];
    const run = (id: number, created_at: string, more = {}) => ({ id, created_at, event: "schedule", head_branch: "main", conclusion: "success",
      head_repository: { full_name: "Vekbat/deepvalue" }, path: ".github/workflows/share-observations.yml", ...more });
    const pick = (...workflow_runs: object[]) => execFileSync("jq", ["-r", "--arg", "day", "2026-12-24", filter],
      { input: JSON.stringify({ workflow_runs }), encoding: "utf8" }).trim();
    const early = run(1, "2026-12-24T09:15:00Z"), late = run(2, "2026-12-24T14:40:00Z");
    expect(pick(early, late, run(9, "2026-12-17T16:15:00Z"))).toBe("2");
    expect(pick(late, early)).toBe("2");
    // One that started after the close fails, and is never taken over an earlier one.
    expect(pick(run(3, "2026-12-24T21:17:00Z", { conclusion: "failure" }), early)).toBe("1");
    expect(pick(run(4, "2026-12-24T14:00:00Z", { head_repository: { full_name: "someone/fork" } }), run(5, "2026-12-24T14:00:00Z", { event: "workflow_dispatch" }))).toBe("");
    expect(pick()).toBe("");
    expect(release).toContain("status=success&per_page=20");
  });
});
