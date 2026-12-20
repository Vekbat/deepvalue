// SYY carried from the December 8 release into the committed one (tests/helpers/carriedFixture.ts): the state round 2 of
// the review reproduced, where the committed register already carries an issuer. SYY's company file gives the committed
// release's close ($78.15 on Dec 11, when the review ran); it was last published at $82.57 on Dec 8, on a 5.01% Treasury
// yield (Dec 7). Every API, export, check and stamp must give the Dec 8 values, dated Dec 8, flagged; none may give this
// week's close or rate under SYY's name or ask for a reload. Whatever else the committed release carries stays carried. On a81ec276 each case here failed: the CI and receipt checks rejected the carried row, the company and
// peer APIs served $78.15, the workbook carried the 4.88% Dec 11 rate, the coverage export and Excel API dated $82.57
// Dec 11, the stamp asked for a reload, the row said only "Review" and the status capped its list.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { sha } from "@/data/contentDigest";
import type { CompanySnapshot } from "@/data/providers/demo";
import { resolveDataSources } from "@/data/sources";
import yields from "@/data/reference/yields.json";
import { CARRIED_LISTED, CarriedList, MarketManifest, MarketStatus } from "@/data/marketStatus";
import { carryReasonText, holdNote, type FilingHold, type FilingRegister } from "@/data/universe/filingHolds";
import type { CarriedStore } from "@/data/universe/carried";
import { buildWorkbook, SHEET } from "@/export/build";
import { findSheet, shown } from "@/export/model";
import { companySources } from "@/export/market";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toHistoricalFinancials } from "@/data/model";
import { loadCompany } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { marketStamp } from "@/components/ui/MarketDate";
import { MarketDetail } from "@/components/landing/MarketDetail";
import { CoverageTable } from "@/terminal/CoverageTable";
import { buildSnapshot } from "@/terminal/data";
import { resolveRequests } from "@/terminal/requests";
import { coverageWorkbook } from "@/terminal/coverageExport";
import { initial } from "@/terminal/filters";
import { GET as companyApi } from "@/app/api/company/[ticker]/route";
import { GET as peerApi } from "@/app/api/peer/[ticker]/route";
import { GET as carriedApi } from "@/app/api/carried/route";
import { GET as statusApi } from "@/app/api/market-status/route";
import { checkCarriedRow, checkCarriedStore } from "../../scripts/refresh/manifest";
import { operatingPeer, peerSnapshots } from "../../scripts/universe/peer-multiples";
import { parseArtifact } from "../../scripts/refresh/artifacts";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import { carriedSyy, DEC8, DEC8_COMPANY, DEC8_RATE, DEC8_ROW, RELEASE, SYY_IDENTITY } from "../helpers/carriedFixture";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/terminal",
  useSearchParams: () => new URLSearchParams(),
}));
// The saved register and store stand in for the committed ones; filled below, before anything reads them.
const FIXTURE = vi.hoisted(() => ({
  register: { schema: 1, asOf: "", issuers: [] as unknown[], releases: [] as unknown[] },
  store: { schema: 1, asOf: "", issuers: {} } as unknown as CarriedStore,
}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: FIXTURE.register }));
vi.mock("@/data/universe/carried", async (original) => {
  const actual = await original<typeof import("@/data/universe/carried")>();
  const { loadSnapshot } = await import("@/data/providers/demo");
  return {
    ...actual, loadCarried: async () => FIXTURE.store,
    carriedRow: (hold: FilingHold | null | undefined, store?: CarriedStore) => actual.carriedRow(hold, store ?? FIXTURE.store),
    carriedCompany: (hold: FilingHold | null | undefined, from?: CarriedStore) => actual.carriedCompany(hold, from ?? FIXTURE.store),
    carriedRiskFree: (hold: FilingHold | null | undefined, from?: CarriedStore) => actual.carriedRiskFree(hold, from ?? FIXTURE.store),
    carriedIssuer: (ticker: string, register?: FilingRegister, store?: CarriedStore) => actual.carriedIssuer(ticker, register, store ?? FIXTURE.store),
    publishedSnapshot: async (ticker: string) =>
      (await actual.carriedIssuer(ticker, undefined, FIXTURE.store))?.snapshot ?? loadSnapshot(ticker),
  };
});

const fixture = carriedSyy();
Object.assign(FIXTURE.register, fixture.register);
Object.assign(FIXTURE.store, fixture.store);
const register = FIXTURE.register as unknown as FilingRegister;
const syy = register.issuers.find(i => i.ticker === "SYY")!;
const NOTE = "Not updated this week: SEC now lists SYY under a different registrant (Sysco Holdings Corp, CIK 2134688); the model " +
  "waits for the successor's filings. Values are as of Dec 8, 2026.";
const dec8 = JSON.parse(DEC8_COMPANY) as CompanySnapshot;
const saved = JSON.parse(readFileSync("src/data/demo/SYY.json", "utf8")) as CompanySnapshot;
// The status route reads its own copy from disk. Give both consumers the same release fixture
// without running prebuild, mutating the checkout or priming the screen cache before installing SYY.
const screen = await buildSnapshot();
const manifest = MarketManifest.parse({
  schema: 1, id: "a".repeat(64), date: screen.date, key: screen.key, companies: screen.rows.length,
  outsidePeers: 0, reviewed: 0, local: screen.rows.length, treasury: screen.treasury,
  membership: screen.membership, betaWeek: screen.beta, pointInTime: screen.pointInTime,
});
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, readFile: (...args: Parameters<typeof fs.readFile>) =>
    String(args[0]).endsWith("/.generated/market.json") ? Promise.resolve(JSON.stringify(manifest)) : fs.readFile(...args) };
});
vi.stubEnv("NEXT_PUBLIC_MARKET_MANIFEST", JSON.stringify(manifest));
const require = createRequire(import.meta.url);
const { checkHeld, checkCarried } = require("../../scripts/check/journeySubjects.cjs") as {
  checkHeld: (register: FilingRegister, rows: unknown[], date: string, store?: unknown) => string[];
  checkCarried: (issuer: unknown, row: unknown, store: unknown) => { failures: string[]; quote?: { price: number; asOf: string } };
};
const api = (path: string) => new Request("http://localhost/api/" + path);
const params = (ticker: string) => ({ params: Promise.resolve({ ticker }) });

describe("SYY carried from the Dec 8 release into the committed one", async () => {
  // The fixture is the regression: the committed file is this week's close, the carried one Dec 8's, even if the price repeats.
  it("is the reproduction: a Dec 8 close of $82.57 against this week's close", () => {
    expect([dec8.quote?.price, dec8.quote?.asOf, saved.quote?.asOf]).toEqual([82.57, DEC8, RELEASE]);
    expect(saved.quote!.price).toBeGreaterThan(0);
    expect(RELEASE > DEC8).toBe(true);
    expect([DEC8_RATE.value, DEC8_RATE.asOf]).toEqual([0.0501, "2026-12-07"]);
    expect(holdNote(syy as FilingHold)).toBe(NOTE);
    expect(PendingFilings.parse(register).issuers.find(i => i.ticker === "SYY")?.carry?.reasons).toEqual([SYY_IDENTITY]);
  });

  const rows = screen.rows;
  const row = rows.find(r => r.ticker === "SYY")!;

  it("passes CI's and the receipt's checks of the published rows, which read SYY from its carry record", () => {
    expect(row).toEqual({ ...DEC8_ROW, state: "review", note: NOTE, carriedAsOf: DEC8 });
    expect(checkHeld(register, rows, RELEASE, fixture.store)).toEqual([]);
    const carried = checkCarried(syy, row, fixture.store);
    expect(carried.failures).toEqual([]);
    expect([carried.quote?.price, carried.quote?.asOf]).toEqual([row.price, DEC8]);
    expect(() => checkCarriedStore(PendingFilings.parse(register), fixture.store, RELEASE)).not.toThrow();
    expect(() => checkCarriedRow(row, PendingFilings.parse(register).issuers.find(i => i.ticker === "SYY")!, fixture.store as never, RELEASE)).not.toThrow();
    // Each check still catches a row or a stored file that is not the release's.
    expect(checkHeld(register, rows.map(r => r.ticker === "SYY" ? { ...r, price: row.price! + 0.01 } : r), RELEASE, fixture.store))
      .toContain("SYY: row is not the one its release published");
    expect(checkHeld(register, rows, RELEASE, { ...fixture.store, issuers: { SYY: { ...fixture.store.issuers.SYY, company: readFileSync("src/data/demo/SYY.json", "utf8") } } }))
      .toEqual(expect.arrayContaining(["SYY: carried company file is not the one its carry records", "SYY: carried quote is not its release's close"]));
    expect(checkHeld(register, rows.map(r => r.ticker === "SYY" ? { ...r, note: "Valuation withheld. Not updated this week." } : r), RELEASE, fixture.store))
      .toContain("SYY: note does not say why it is not updated and the date of its values");
  });

  it("serves the Dec 8 statements, close and flag from the company and peer APIs", async () => {
    const company = await (await companyApi(api("company/SYY"), params("SYY"))).json();
    expect([company.quote, company.financials]).toEqual([dec8.quote, dec8.financials]);
    expect(company.carried).toEqual({ asOf: DEC8, note: NOTE });
    const { peer } = await (await peerApi(api("peer/SYY"), params("SYY"))).json();
    expect([peer.price, peer.priceAsOf, peer.carriedAsOf, peer.carried]).toEqual([82.57, DEC8, DEC8, NOTE]);
    // The peer route and the saved peer figures (peer-multiples.ts) give the same carried SYY.
    const read = await peerSnapshots(register, fixture.store)("SYY.json");
    expect(read.snapshot).toEqual(dec8);
    expect(read.carried).toEqual({ carriedAsOf: DEC8, carried: NOTE });
    const { multiples: _multiples, sources: _generated, ...entry } = operatingPeer(read.snapshot, read.carried) as unknown as Record<string, unknown>;
    const { sources: _served, ...served } = peer;
    void _multiples; void _generated; void _served;
    expect(served).toEqual(entry);
    const other = screen.rows.find(r => r.state !== "closed" && !register.issuers.some(i => i.ticker === r.ticker))!.ticker;
    expect((await (await companyApi(api("company/" + other), params(other))).json()).carried).toBeUndefined();
  });

  it("lists a carried peer apart, at its own release's date, and keeps every company's own figures on the common date", () => {
    // Whatever the committed file carries, start from its own figures alone.
    const { carried: _committed, ...file } = JSON.parse(readFileSync("src/data/reference/peer-multiples.json", "utf8"));
    void _committed;
    const members = new Set<string>(JSON.parse(readFileSync("src/data/universe/manifest.json", "utf8")).entries.map((e: { ticker: string }) => e.ticker));
    const peer = { ...file.companies.SYY, price: 82.57, priceAsOf: DEC8, carriedAsOf: DEC8 };
    expect(() => parseArtifact("reference/peer-multiples", file, members)).not.toThrow();
    expect(() => parseArtifact("reference/peer-multiples", { ...file, carried: { SYY: peer } }, members)).not.toThrow();
    // SYY's own figures stay at this week's close: a81ec276's file put the carried figures there, where SYY's own model
    // read Dec 8 diluted shares beside this week's close and the reconciliation rejected the release.
    const own = (entry: object) => ({ ...file, companies: { ...file.companies, SYY: entry }, carried: { SYY: peer } });
    expect(() => parseArtifact("reference/peer-multiples", own(peer), members)).toThrow();
    expect(() => parseArtifact("reference/peer-multiples", own({ ...file.companies.SYY, priceAsOf: DEC8 }), members)).toThrow();
    // A carried entry is dated by its release, earlier than the common date, and names a company the file lists.
    for (const bad of [{ ...peer, carriedAsOf: undefined }, { ...peer, priceAsOf: file.priceDate, carriedAsOf: file.priceDate }, { ...peer, ticker: "SYYX" }])
      expect(() => parseArtifact("reference/peer-multiples", { ...file, carried: { SYY: bad } }, members)).toThrow();
    expect(() => parseArtifact("reference/peer-multiples", { ...file, carried: { ZZZZ: { ...peer, ticker: "ZZZZ" } } }, members)).toThrow();
    expect(() => parseArtifact("reference/peer-multiples", { ...file, carried: {} }, members)).toThrow();
  });

  it("keeps both the carry and the valuation review in Market detail and the workbook", () => {
    const reviewed = { ...row, valuation: { ...row.valuation!, review: "Review spending." } };
    const noop = () => {};
    const html = renderToStaticMarkup(createElement(MarketDetail, { row: reviewed, locked: false, picked: false,
      full: false, pinned: false, onCompare: noop, onPin: noop, onRelease: noop }));
    expect(html).toContain("Close Dec 8, 2026");
    expect(html).toContain("Not updated this week: SEC now lists SYY");
    expect(html).toContain("Review spending.");
    const file = coverageWorkbook({ data: screen, rows: [reviewed], columns: [], filter: initial, sort: "ticker", desc: false, register }, "https://example.test");
    const [header, first] = file.records as unknown[][];
    expect(first[header.indexOf("Review basis")]).toBe(NOTE + " Review spending.");
  });

  it("omits the close date as well as the close when the issuer has no price", async () => {
    const [table] = await resolveRequests({ ...screen, rows: [{ ...row, price: null, carriedAsOf: undefined }] },
      [{ group: row.group, table: "Trading_Comps" }]) as { value: unknown[][] }[];
    expect(table.value[1].at(-1)).toBeNull();
  });

  it("dates SYY by the Dec 8 release in the Excel API and the coverage export", async () => {
    const data = screen;
    const [price, table, revenue] = await resolveRequests(data, [
      { ticker: "SYY", metric: "PRICE", period: "CLOSE" },
      { group: "Food Distributors", table: "Trading_Comps" },
      { ticker: "SYY", metric: "REVENUE", period: "FY2026" },
    ]) as Record<string, unknown>[];
    expect(price).toMatchObject({ value: 82.57, periodEnd: DEC8, carriedAsOf: DEC8 });
    expect(String(price.source)).toContain(" · " + DEC8 + " · ");
    expect(String(price.source)).not.toContain(RELEASE);
    expect(String(price.basis)).toContain(NOTE);
    const value = table.value as unknown[][];
    expect(value[0].at(-1)).toBe("Close date");
    expect(value.find(r => r[0] === "SYY")).toEqual(["SYY", 82.57, DEC8_ROW.enterprise, DEC8_ROW.revenue, DEC8_ROW.ebitda, DEC8_ROW.evEbitda, DEC8_ROW.growth, "review", DEC8]);
    for (const [ticker, price, ...fields] of value.slice(1)) {
      const from = register.issuers.find(i => i.ticker === ticker)?.carry?.from;
      expect(fields.at(-1), String(ticker)).toBe(price == null ? null : from?.asOf ?? RELEASE);
    }
    expect(String(table.period)).toContain("SYY not updated, values as of " + DEC8);
    // Statement metrics read the carried company file, flagged.
    expect(String(revenue.basis)).toContain(NOTE);
    const file = coverageWorkbook({ data, rows: [row], columns: [], filter: initial, sort: "ticker", desc: false, register }, "https://example.test");
    const [header, first] = file.records as unknown[][];
    expect(first[header.indexOf("Close date")]).toBe(DEC8);
    expect(first[header.indexOf("Price (USD/share)")]).toBe(82.57);
    expect(file.notes).toContain("SYY · " + NOTE + " Its close, Treasury rate and model values are that release's.");
  });

  it("builds the workbook on the Dec 8 close and rate, with no reload instruction", async () => {
    const source = resolveDataSources({ DATA_MODE: "demo" });
    const loaded = await loadCompany("SYY", source);
    if (!loaded.ok || loaded.kind !== "operating") throw new Error("SYY did not open as an operating company");
    const data = loaded.data as WorkspaceData;
    expect([data.quote?.price, data.quote?.asOf]).toEqual([82.57, DEC8]);
    expect(data.reference.riskFreeRate).toBe(DEC8_RATE.value);
    expect(data.referenceNotes.find(n => n.label === "Risk-free rate")).toMatchObject({ value: 0.0501, asOf: "2026-12-07" });
    const { company, quote, defaults, peerSeed } = data;
    const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const subject = { ...peerFigures(financials, company.identity.name, "LTM", quote?.price ?? null), ticker: "SYY" };
    const comps = compsFor(subject, defaults, peerSeed ?? {});
    const precedents = precedentsFor(subject, defaults.deals, quote?.price ?? null, defaults.investmentsAsCash);
    const sources = { ...data.sources, marketID: manifest.id };
    const marketSources = companySources(sources, company, quote, comps.peers, DEC8);
    expect(marketSources.flat().join(" ")).not.toMatch(/reload/i);
    expect(marketSources[0]).toEqual(["Values as of", DEC8 + ": this company is not updated in the " + RELEASE +
      " release. Its statements, close and risk-free rate are those its " + DEC8 + " release published."]);
    // Without the carry the same page could not be matched to the release, and the workbook said to reload.
    expect(companySources(sources, company, quote, comps.peers).flat().join(" ")).toMatch(/reload/);
    const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue",
      generatedOn: RELEASE, savedData: true, marketSources });
    const notes = findSheet(book, SHEET.notes).cells;
    const at = [...notes.entries()].find(([address, cell]) => /^A\d+$/.test(address) && shown(cell) === "Risk-free rate")![0].slice(1);
    expect([shown(notes.get("B" + at)), shown(notes.get("C" + at))]).toEqual([0.0501, "2026-12-07"]);
    const words = [...notes.values()].map(c => String(shown(c) ?? "")).join(" ");
    expect(words).not.toMatch(/reload/i);
    if (yields.USD.value !== DEC8_RATE.value) expect(words).not.toContain(String(yields.USD.value));
    // No source line dates this company's values to the release it is carried into (a81ec276 wrote "Saved close" as the
    // release date and "US Treasury" as the release's Treasury date beside the Dec 8 close and the Dec 7 rate).
    const rows = new Map(marketSources);
    expect(rows.has("Saved close")).toBe(false);
    expect(rows.get("Release")).toBe(RELEASE + ", carrying this company's " + DEC8 + " values");
    expect(rows.get("Source dates")).toMatch(new RegExp("^Close " + DEC8 + " and risk-free rate .* from the " + DEC8 + " release"));
    expect(rows.get("Source dates")).toContain("US Treasury " + manifest.treasury + " and beta week from " + manifest.betaWeek + " are not used");
  });

  it("stamps the company page with its carried flag, never a reload", () => {
    const status = MarketStatus.parse({ ...manifest, expected: RELEASE, status: "current", revision: null });
    const own = { asOf: DEC8, flag: "Not updated this week" };
    expect(marketStamp({ date: DEC8, carried: own, status, pinned: manifest })).toMatchObject({ changed: false, label: "Not updated this week" });
    // Without the carry the earlier date reads as a stale page; a new release still asks for one.
    expect(marketStamp({ date: DEC8, status, pinned: manifest }).label).toBe("Reload for update");
    expect(marketStamp({ date: DEC8, carried: own, status: { ...status, id: "f".repeat(64) }, pinned: manifest }).label).toBe("Reload for update");
  });

  it("says in the Terminal row itself that SYY is not updated, and from when", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(createElement(CoverageTable, {
      rows: [row], compare: [], columns: [], sort: "ticker", desc: false, sortBy: noop, full: false, explain: noop,
      openModel: noop, mark: noop, inspect: noop, highlight: noop,
    }));
    expect(html).toContain('data-carried-flag="2026-12-08">Not updated</span>');
    expect(html).toContain('data-carried-asof="2026-12-08">as of Dec 8 &#x27;26</small>');
    expect(html).toContain("SYY saved close $82.57, as of Dec 8, 2026, not updated");
  });

  it("counts SYY in the status and lists every carried issuer with its reasons", async () => {
    const response = await statusApi();
    expect(response.status).toBe(200);
    const status = await response.json();
    // SYY, and every issuer the committed release carries itself (none on Dec 11; five, SYY among them, on Dec 18), each
    // dated by its own carry, in the register's order.
    const carried = register.issuers.filter(i => i.carry);
    expect(carried.filter(i => i.ticker === "SYY")).toEqual([syy]);
    const dated = carried.map(i => ({ ticker: i.ticker, asOf: i.carry!.from?.asOf ?? null, since: i.carry!.since }));
    expect(dated).toContainEqual({ ticker: "SYY", asOf: DEC8, since: RELEASE });
    expect(status.carried).toEqual({ count: carried.length, issuers: dated.slice(0, CARRIED_LISTED), list: "/api/carried" });
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThanOrEqual(2048);
    const list = CarriedList.parse(await (await carriedApi()).json());
    expect(list).toMatchObject({ asOf: RELEASE, count: carried.length });
    expect(list.issuers.map(i => i.ticker)).toEqual(carried.map(i => i.ticker));
    expect(list.issuers.find(i => i.ticker === "SYY")).toEqual({ ticker: "SYY", asOf: DEC8, since: RELEASE, flag: "Not updated this week",
      reasons: [carryReasonText(SYY_IDENTITY)] });
  });

  it("keeps the carried file's digest", () => {
    expect(sha(fixture.store.issuers.SYY.company)).toBe(syy.carry!.from!.snapshot);
  });
});
