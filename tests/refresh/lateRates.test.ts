import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { target } from "@/data/reference/exchangeCalendar";
import { type YieldTable, yields } from "@/data/reference/yields";
import { datedSource } from "@/data/reference/local";
import type { z } from "zod";
import { type Currency, dueWindow, LATE_MAX_AGE, RATE_SERIES, verifyRates } from "../../scripts/refresh/lateRates";
import { liveRates, recheckRates } from "../../scripts/refresh/liveRates";

type Yields = z.infer<typeof YieldTable>;
// The rates as the December 18 release saved them. No request leaves these tests.
const december18 = vi.hoisted(() => {
  const rate = (value: number, asOf: string) => ({ value, asOf, source: "Publisher, 10-year", url: "https://example.invalid/", bond: "ten-year yield" });
  return { USD: { value: 0.0498, asOf: "2026-12-18", source: "US Treasury, 10-year", url: "https://example.invalid/" }, GBP: rate(0.049287, "2026-12-16"), EUR: rate(0.0321, "2026-12-17"), JPY: rate(0.02701, "2026-12-17"),
    CAD: rate(0.0358, "2026-12-16"), AUD: rate(0.04668, "2026-12-16"), CHF: rate(0.00525, "2026-12-18") };
});
vi.mock("@/data/reference/yields.json", () => ({ default: december18 }));

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const spaced = (day: string, by = " ") => [day.slice(8), months[Number(day.slice(5, 7)) - 1], day.slice(0, 4)].join(by);
const csv = (body: string) => new Response(body, { headers: { "content-type": "text/csv" } });
type Points = [string, number | string][];

const boe = (rows: Points) => csv(["DATE,IUDMNPY", ...rows.map(([d, v]) => spaced(d) + "," + v)].join("\n") + "\n");
const ecbColumns = ("KEY,FREQ,REF_AREA,CURRENCY,PROVIDER_FM,INSTRUMENT_FM,PROVIDER_FM_ID,DATA_TYPE_FM,TIME_PERIOD,OBS_VALUE,OBS_STATUS," +
  "OBS_CONF,OBS_PRE_BREAK,OBS_COM,TIME_FORMAT,BREAKS,COLLECTION,COMPILING_ORG,DISS_ORG,DOM_SER_IDS,FM_CONTRACT_TIME,FM_COUPON_RATE," +
  "FM_IDENTIFIER,FM_LOT_SIZE,FM_MATURITY,FM_OUTS_AMOUNT,FM_PUT_CALL,FM_STRIKE_PRICE,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,COMPILATION," +
  "COVERAGE,DECIMALS,SOURCE_AGENCY,SOURCE_PUB,TITLE,TITLE_COMPL,UNIT,UNIT_MULT").split(",");
const ecbSeries = "YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y";
const ecb = (rows: Points) => csv([ecbColumns.join(","), ...rows.map(([d, v]) => {
  const cells: Record<string, string> = { KEY: ecbSeries, FREQ: "B", REF_AREA: "U2", CURRENCY: "EUR", PROVIDER_FM: "4F",
    INSTRUMENT_FM: "G_N_A", PROVIDER_FM_ID: "SV_C_YM", DATA_TYPE_FM: "SR_10Y", TIME_PERIOD: d, OBS_VALUE: String(v), OBS_STATUS: "A", OBS_CONF: "F",
    TIME_FORMAT: "P1D", COLLECTION: "E", DECIMALS: "6", TITLE: "Curve", UNIT: "PCPA", UNIT_MULT: "0" };
  return ecbColumns.map(c => cells[c] ?? "").join(",");
})].join("\n") + "\n");
const mof = (rows: Points) => csv([(({ 11: "December 2026", 0: "January 2027" }) as Record<number, string>)[new Date(rows[0][0]).getUTCMonth()],
].map(title => "Interest Rate (" + title + ")" + ",".repeat(15) + "(Unit : %)").concat("Date,1Y,2Y,3Y,4Y,5Y,6Y,7Y,8Y,9Y,10Y,15Y,20Y,25Y,30Y,40Y",
  rows.map(([d, v]) => [d.replaceAll("-", "/"), ...Array(9).fill("1.2"), v, ...Array(5).fill("-")].join(","))).join("\r\n") + "\r\n");
const f2 = (batch: string, rows: Points, unit = "Per cent per annum", id = "FCMYGBAG10D") => csv([
  "\uFEFFF2 CAPITAL MARKET YIELDS – GOVERNMENT BONDS", "Title,A,B,C,Australian Government 10 year bond,Indexed",
  'Description,"A","B","C","Yields on Australian government bonds, interpolated, 10 years maturity","Indexed 10 years"',
  "Frequency,Daily,Daily,Daily,Daily,Daily", "Type,Original,Original,Original,Original,Original", "Units,A,B,C," + unit + ",E", "", "",
  "Source,RBA,RBA,RBA,RBA,RBA", "Publication date," + Array(5).fill(spaced(batch, "-")).join(","),
  "Series ID,FCMYGBAG2D,FCMYGBAG3D,FCMYGBAG5D," + id + ",FCMYGBAGID", ...rows.map(([d, v]) => [spaced(d, "-"), 1, 2, 3, v, 1].join(",")), ""].join("\r\n"));
const statcan = (rows: [string, number, string][]) => Response.json([{ status: "SUCCESS", object: { responseStatusCode: 0, productId: 10100139, vectorId: 39055,
  vectorDataPoint: rows.map(([refPer, value, day]) => ({ refPer, value, releaseTime: day + "T08:30", scalarFactorCode: 0, statusCode: 0, securityLevelCode: 0, frequencyCode: 1 })) } }]);
const snb = (rows: [string, number][]) => Response.json({ r10: rows.map(([d, v]) => [Date.parse(d), v]) });
const treasury = (rows: [string, number][]) => new Response(["Date,10 Yr", ...rows.map(([d, v]) => [d.slice(5, 7), d.slice(8), d.slice(0, 4)].join("/") + "," + v)].join("\n"));

type Feeds = Record<Currency, () => Response | Promise<Response>>;
const down = (status = 403) => () => new Response(null, { status });
/** Every publisher on time for the week, except what a case replaces. */
const weeks = {
  "2026-12-25": { USD: () => treasury([["2026-12-24", 4.55]]), GBP: () => boe([["2026-12-16", 4.9287], ["2026-12-17", 5], ["2026-12-22", 4.8]]),
    EUR: () => ecb([["2026-12-23", 3.1]]), JPY: () => mof([["2026-12-23", 2.6], ["2026-12-24", 2.65]]),
    CAD: () => statcan([["2026-12-22", 3.5, "2026-12-24"]]), CHF: () => snb([["2026-12-23", 0.4]]),
    AUD: () => f2("2026-12-24", [["2026-12-16", 4.668], ["2026-12-22", 4.7]]) },
  "2027-01-01": { USD: () => treasury([["2026-12-31", 4.5]]), GBP: () => boe([["2026-12-17", 5], ["2026-12-29", 4.7]]),
    EUR: () => ecb([["2026-12-30", 3]]), JPY: () => mof([["2026-12-29", 2.6]]), CAD: () => statcan([["2026-12-29", 3.4, "2026-12-31"]]),
    CHF: () => snb([["2026-12-30", 0.3]]), AUD: () => f2("2026-12-31", [["2026-12-16", 4.668], ["2026-12-29", 4.6]]) },
} satisfies Record<string, Feeds>;
type Friday = keyof typeof weeks;
function feed(friday: Friday, changed: Partial<Feeds> = {}): typeof fetch {
  const feeds: Feeds = { ...weeks[friday], ...changed };
  const host: Record<string, Currency> = { "home.treasury.gov": "USD", "www.bankofengland.co.uk": "GBP", "data-api.ecb.europa.eu": "EUR",
    "www.mof.go.jp": "JPY", "www150.statcan.gc.ca": "CAD", "www.snb.ch": "CHF", "www.rba.gov.au": "AUD" };
  return async input => feeds[host[new URL(String(input)).hostname]]();
}
/** Collects and has the proposal verifier's own check confirm the result against the saved release. */
async function release(friday: Friday, changed?: Partial<Feeds>) {
  const { rates, evidence } = await liveRates(friday, feed(friday, changed));
  // As the verifier reads it: from the evidence file.
  const raw = JSON.parse(JSON.stringify(evidence));
  verifyRates(raw, target(friday), yields, rates);
  return { rates, raw, row: (c: Currency) => evidence.observations.find(r => r.currency === c)! };
}
const saved = structuredClone(yields);
function publish(rates: Yields) { Object.assign(yields, structuredClone(rates)); }
const at = (instant: string) => vi.setSystemTime(new Date(instant));

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); at("2026-12-26T12:00:00Z"); publish(saved); });
afterEach(() => vi.useRealTimers());
// What the publishers had on the Saturday after Christmas 2026.
const gilts = () => boe([["2026-12-16", 4.9287], ["2026-12-17", 5]]);
const batch18 = () => f2("2026-12-18", [["2026-12-15", 4.7], ["2026-12-16", 4.668]]);

describe("a non-USD rate its publisher has not issued", () => {
  it("knows each publisher's due day in both holiday weeks", () => {
    const due = (friday: string) => Object.fromEntries((Object.keys(RATE_SERIES) as Currency[]).map(c => [c, dueWindow(c, target(friday))]));
    expect(due("2026-12-25")).toMatchObject({ USD: { from: "2026-12-24" }, GBP: { from: "2026-12-22" }, EUR: { from: "2026-12-23" }, CHF: { from: "2026-12-23" },
      AUD: { from: "2026-12-22", to: "2026-12-23" } });
    expect(due("2027-01-01")).toMatchObject({ USD: { from: "2026-12-31" }, GBP: { from: "2026-12-29" }, CHF: { from: "2026-12-30" }, AUD: { from: "2026-12-29", to: "2026-12-30" } });
  });

  it("leaves a week when everything is on time without a flag", async () => {
    for (const friday of Object.keys(weeks) as Friday[]) {
      at(friday === "2026-12-25" ? "2026-12-26T12:00:00Z" : "2027-01-02T12:00:00Z");
      const { rates, raw } = await release(friday);
      expect(JSON.stringify([rates, raw])).not.toContain('"late"');
    }
  });

  it("publishes the December 25 week on the Bank of England's December 17 gilt and the saved Australian yield", async () => {
    const { rates, row } = await release("2026-12-25", { GBP: gilts, AUD: batch18 });
    expect(rates.GBP).toMatchObject({ value: 0.05, asOf: "2026-12-17", late: { due: "2026-12-22" } });
    expect(row("GBP").late).toEqual({ due: "2026-12-22", from: "publisher", feed: "read" });
    expect(rates.AUD).toMatchObject({ value: 0.04668, asOf: "2026-12-16", late: { due: "2026-12-22" } });
    expect(row("AUD")).toMatchObject({ batch: "2026-12-18", late: { feed: "read" } });
    expect(rates.USD).toEqual({ ...saved.USD, value: 0.0455, asOf: "2026-12-24" });
    expect(rates.EUR.late).toBeUndefined();
  });

  it("publishes the January 1 week on the same late observations, and clears the flag once they arrive", async () => {
    at("2027-01-02T12:00:00Z");
    const { rates } = await release("2027-01-01", { GBP: gilts, AUD: batch18 });
    expect(rates.GBP).toMatchObject({ asOf: "2026-12-17", late: { due: "2026-12-29" } });
    expect(rates.AUD).toMatchObject({ asOf: "2026-12-16", late: { due: "2026-12-29" } });
    publish(rates);
    const next = await release("2027-01-01");
    expect(next.rates.GBP).toMatchObject({ value: 0.047, asOf: "2026-12-29" });
    expect(next.rates.GBP.late).toBeUndefined();
    expect(next.rates.AUD.late).toBeUndefined();
  });

  it("keeps the saved rate when a publisher refuses, is down or lists nothing", async () => {
    for (const GBP of [down(403), down(401), () => boe([])]) {
      const { rates, row } = await release("2026-12-25", { GBP });
      expect(rates.GBP).toMatchObject({ value: 0.049287, asOf: "2026-12-16", late: { due: "2026-12-22" } });
      expect(row("GBP")).toMatchObject({ retrieved: null, digest: null, value: 4.9287, late: { from: "saved" } });
    }
    vi.useRealTimers();
    vi.useFakeTimers({ now: Date.parse("2026-12-26T12:00:00Z") });
    const result = release("2026-12-25", { AUD: down(503) });
    await vi.runAllTimersAsync();
    expect((await result).row("AUD").late).toEqual({ due: "2026-12-22", from: "saved", feed: "unavailable" });
  });

  it("never takes rows from an Australian batch issued after the cutoff", async () => {
    at("2026-12-31T12:00:00Z");
    const { rates, row } = await release("2026-12-25", { AUD: () => f2("2026-12-30", [["2026-12-16", 4.668], ["2026-12-22", 9]]) });
    expect(rates.AUD).toMatchObject({ value: 0.04668, asOf: "2026-12-16" });
    expect(row("AUD").late?.from).toBe("saved");
  });

  it("never goes back past the saved observation", async () => {
    const { rates } = await release("2026-12-25", { GBP: () => boe([["2026-12-15", 4.1]]) });
    expect(rates.GBP).toMatchObject({ value: 0.049287, asOf: "2026-12-16" });
  });

  it("stops past the age limit", async () => {
    const day = (age: number) => new Date(Date.parse("2026-12-24") - age * 86400000).toISOString().slice(0, 10);
    // 21 days before Thursday is a Thursday. The next trading day back is over the limit.
    publish({ ...saved, GBP: { ...saved.GBP, asOf: day(LATE_MAX_AGE) } });
    expect((await release("2026-12-25", { GBP: down() })).rates.GBP.asOf).toBe(day(LATE_MAX_AGE));
    publish({ ...saved, GBP: { ...saved.GBP, asOf: day(LATE_MAX_AGE + 1) } });
    await expect(release("2026-12-25", { GBP: down() })).rejects.toThrow("GBP newest observation " + day(22) + " is over 21 days");
  });
});

describe("what still stops", () => {
  it.each<[string, Partial<Feeds>, RegExp]>([
    ["another series", { GBP: () => csv("DATE,IUDLNPY\n17 Dec 2026,5\n") }, /GBP invalid CSV/],
    ["another format", { GBP: () => new Response("<html>", { headers: { "content-type": "text/html" } }) }, /GBP/],
    ["a moved address", { GBP: down(404) }, /GBP/],
    ["a repeated date", { GBP: () => boe([["2026-12-17", 5], ["2026-12-17", 5.1]]) }, /GBP invalid observation date/],
    ["a value that is not a number", { GBP: () => boe([["2026-12-17", "NaN"]]) }, /GBP invalid percent/],
    ["another unit", { AUD: () => f2("2026-12-18", [["2026-12-16", 4.6]], "Basis points") }, /AUD F2 series/],
    ["another Australian series", { AUD: () => f2("2026-12-18", [["2026-12-16", 4.6]], undefined, "FCMYGBAG15D") }, /AUD F2 series/],
    ["an impossible yield", { AUD: () => f2("2026-12-18", [["2026-12-16", 466.8]]) }, /AUD invalid percent/],
    ["a Swiss date that repeats", { CHF: () => snb([["2026-12-22", 0.4], ["2026-12-22", 0.4]]) }, /CHF invalid or ambiguous/],
    ["a Swiss date after the due one that repeats", { CHF: () => snb([["2026-12-23", 0.4], ["2026-12-24", 0.5], ["2026-12-24", 0.6]]) }, /CHF invalid or ambiguous/],
    // Each is older than the saved rate or not yet due, so it would never be used. It still says the feed is wrong.
    ["an impossible gilt before the saved one", { GBP: () => boe([["2026-12-15", 466.8]]) }, /GBP invalid or ambiguous/],
    ["an impossible gilt after the due one", { GBP: () => boe([["2026-12-17", 5], ["2026-12-23", 999]]) }, /GBP invalid or ambiguous/],
    ["an impossible euro yield", { EUR: () => ecb([["2026-12-16", 466.8]]) }, /EUR invalid or ambiguous/],
    ["an impossible Swiss yield", { CHF: () => snb([["2026-12-17", 466.8]]) }, /CHF invalid or ambiguous/],
    ["an impossible Canadian yield", { CAD: () => statcan([["2026-12-15", 466.8, "2026-12-16"], ["2026-12-22", 3.5, "2026-12-24"]]) }, /CAD invalid or ambiguous/],
    ["an impossible Canadian yield released after the cutoff", { CAD: () => statcan([["2026-12-16", 3.58, "2026-12-18"], ["2026-12-22", 466.8, "2026-12-26"]]) }, /CAD invalid or ambiguous/],
    ["a Canadian date repeated after the cutoff", { CAD: () => statcan([["2026-12-22", 3.5, "2026-12-24"], ["2026-12-22", 3.9, "2026-12-26"]]) }, /CAD invalid or ambiguous/],
    ["an impossible Treasury yield beside a good one", { USD: () => treasury([["2026-12-23", 466.8], ["2026-12-24", 4.55]]) }, /USD invalid or ambiguous/],
    ["a future Treasury date beside a good one", { USD: () => treasury([["2026-12-24", 4.55], ["2026-12-28", 4.6]]) }, /USD/],
    ["another Canadian vector", { CAD: () => Response.json([{ status: "SUCCESS", object: {} }]) }, /CAD invalid/],
    ["a late US Treasury rate", { USD: () => treasury([["2026-12-23", 4.6]]) }, /USD/],
    ["an unreachable US Treasury", { USD: down() }, /./],
  ])("stops for %s", async (_name, changed, message) => {
    await expect(release("2026-12-25", changed)).rejects.toThrow(message);
  });

  it("names every failing publisher at once", async () => {
    await expect(release("2026-12-25", { USD: () => treasury([["2026-12-23", 4.6]]), GBP: down(404), AUD: () => f2("2026-12-18", [["2026-12-16", 999]]) }))
      .rejects.toThrow(/^3 inputs failed: .*USD.*; .*GBP.*; .*AUD invalid percent/);
  });
});

describe("a published week, read again", () => {
  it("passes on December 29 after the late publishers catch up, and keeps the published rates", async () => {
    const { rates } = await release("2026-12-25", { GBP: gilts, AUD: batch18 });
    publish(rates);
    const same = await recheckRates("2026-12-25", feed("2026-12-25", { GBP: gilts, AUD: batch18 }));
    expect(same).toContain("GBP 2026-12-17 0.05");
    at("2026-12-29T15:00:00Z");
    const caught = await recheckRates("2026-12-25", feed("2026-12-25", { AUD: () => f2("2026-12-29", [["2026-12-16", 4.668], ["2026-12-22", 4.7]]) }));
    expect(caught).toContain("GBP 2026-12-17 0.05, published late. The publisher has since issued 2026-12-22");
    expect(caught).toContain("AUD 2026-12-16 0.04668, published late. The publisher has since issued 2026-12-22");
    expect((await recheckRates("2026-12-25", feed("2026-12-25", { GBP: down(), AUD: batch18 })))[1]).toMatch(/^GBP 2026-12-17 not re-read/);
  });

  it("accepts a later Australian batch over one published on time, but never a missing Treasury rate", async () => {
    publish((await release("2026-12-25")).rates);
    at("2026-12-29T15:00:00Z");
    const later = () => f2("2026-12-29", [["2026-12-16", 4.668], ["2026-12-22", 4.7], ["2026-12-23", 4.75]]);
    expect(await recheckRates("2026-12-25", feed("2026-12-25", { AUD: later }))).toContain("AUD 2026-12-22 0.047. The publisher has since issued 2026-12-23");
    await expect(recheckRates("2026-12-25", feed("2026-12-25", { AUD: () => f2("2026-12-24", [["2026-12-22", 4.7], ["2026-12-23", 4.75]]) })))
      .rejects.toThrow("AUD observation changed");
    await expect(recheckRates("2026-12-25", feed("2026-12-25", { USD: () => treasury([["2026-12-28", 4.6]]) }))).rejects.toThrow("USD observation changed");
  });

  it("still fails when a published value changed or an on-time rate was overtaken", async () => {
    publish((await release("2026-12-25", { GBP: gilts, AUD: batch18 })).rates);
    await expect(recheckRates("2026-12-25", feed("2026-12-25", { GBP: () => boe([["2026-12-17", 5.1]]), AUD: batch18 }))).rejects.toThrow("GBP yield changed");
    await expect(recheckRates("2026-12-25", feed("2026-12-25", { AUD: batch18, CAD: () => statcan([["2026-12-22", 3.5, "2026-12-24"], ["2026-12-23", 3.6, "2026-12-24"]]) })))
      .rejects.toThrow("CAD observation changed");
  });
});

describe("the proposal verifier", () => {
  it("refuses a missing or false flag, a relabelled date and a value that is not the evidence's", async () => {
    const { rates, raw } = await release("2026-12-25", { GBP: gilts, AUD: batch18 });
    const refuse = (change: (r: Yields, e: typeof raw) => void, message: RegExp, main = yields) => {
      const [r, e] = structuredClone([rates, raw]) as [Yields, typeof raw];
      change(r, e);
      expect(() => verifyRates(e, target("2026-12-25"), main, r)).toThrow(message);
    };
    const row = (e: typeof raw, c: string) => e.observations.find((o: { currency: string }) => o.currency === c);
    refuse((r, e) => { delete r.GBP.late; delete row(e, "GBP").late; }, /GBP is late without a flag/);
    refuse(r => { delete r.GBP.late; }, /GBP late flag differs/);
    refuse(r => { r.GBP.asOf = "2026-12-22"; }, /GBP rate differs/);
    refuse((r, e) => { r.GBP.asOf = row(e, "GBP").date = "2026-12-22"; }, /GBP is flagged late wrongly/);
    refuse(r => { r.GBP.value = 0.051; }, /GBP rate differs/);
    refuse((r, e) => { r.EUR.late = { due: "2026-12-23" }; row(e, "EUR").late = { due: "2026-12-23", from: "publisher", feed: "read" }; }, /EUR is flagged late wrongly/);
    refuse((r, e) => { r.USD.asOf = row(e, "USD").date = "2026-12-23"; row(e, "USD").late = { due: "2026-12-24", from: "publisher", feed: "read" }; }, /USD/);
    refuse((_r, e) => { row(e, "GBP").late.feed = "unavailable"; }, /GBP late rate comes from a feed that was not read/);
    refuse((_r, e) => { row(e, "GBP").series = "IUDLNPY"; }, /./);
    refuse((_r, e) => { e.observations.push(row(e, "GBP")); }, /./);
    refuse(() => {}, /GBP late rate is older/, { ...yields, GBP: { ...yields.GBP, asOf: "2026-12-18" } });
    refuse((_r, e) => { e.friday = "2026-12-18"; }, /another week/);
  });
});

it("says a late rate is late, beside its own date, wherever its source is shown", () => {
  expect(datedSource({ ...saved.GBP, late: { due: "2026-12-22" } })).toEqual({ ...saved.GBP,
    source: "Publisher, 10-year (late: the figure for 2026-12-22 was not available at this release)" });
  expect(datedSource(saved.GBP)).toEqual(saved.GBP);
});
