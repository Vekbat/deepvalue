import { expect, it } from "vitest";
import { target } from "@/data/reference/exchangeCalendar";
import { digest } from "@/data/contentDigest";
import { RATE_POLICY, publisherRelease, rateCalendarFixture, rateDue, validateRates, type RateCalendar } from "../../scripts/refresh/rateCalendar";
import { SERIES, selectRate, treasury } from "../../scripts/refresh/sources";

const friday = "2026-12-18";
const { cutoff } = target(friday);
const collected = "2026-12-18T23:45:00Z";
const expected = {
  USD: friday, GBP: "2026-12-17", EUR: friday, JPY: "2026-12-17",
  CAD: "2026-12-17", AUD: "2026-12-16", CHF: friday,
};
const currencies = Object.keys(expected) as (keyof typeof SERIES)[];
const rows = [
  ...treasury("Date,10 Yr\n12/18/2026,5.02\n12/17/2026,5.01", cutoff),
  ...currencies.filter(k => k !== "USD").map(currency => ({
    currency, series: SERIES[currency], unit: "decimal", date: expected[currency],
    value: currency === "CHF" ? -0.001 : 0.025, published: null, retrieved: cutoff, digest: digest(["fixture", currency]),
  })),
];
const validate = (data: unknown = rows, calendar: unknown = rateCalendarFixture()) =>
  validateRates(friday, collected, calendar, data, "rehearsal");

it("uses independently scheduled observations, preserves basis and discloses uncertain publication times", () => {
  expect(rateDue(friday, rateCalendarFixture(), "rehearsal")).toEqual(expected);
  const result = validate();
  expect(result.lagging).toEqual(["GBP", "JPY", "CAD", "AUD"]);
  expect(result.publicationUnconfirmed).toEqual(currencies);
  expect(result.rates.USD.value).toBeCloseTo(0.0502, 14);
  expect(result.rates.CHF.value).toBe(-0.001);
  for (const k of currencies) {
    expect(result.rates[k].asOf).toBe(expected[k]);
    expect(result.evidence[k].series).toBe(SERIES[k]);
    expect(result.releaseDay[k]).toBe(friday);
  }
  expect(validate([...rows].reverse())).toEqual(result);
});

it("never promotes synthetic schedules, including a relabeled rehearsal", () => {
  const c = rateCalendarFixture();
  expect(() => rateDue(friday, c)).toThrow(/rehearsal/);
  expect(() => validateRates(friday, collected, { ...c, fixture: false }, rows)).toThrow(/rehearsal/);
  expect(() => rateDue("2026-12-11", c, "rehearsal")).toThrow(/week/);
});

it.each(currencies)("holds when the %s feed omits its latest due day even if an older row exists", currency => {
  const old = rows.map(r => r.currency === currency && r.date === expected[currency] ? { ...r, date: "2026-12-15" } : r);
  expect(() => validate(old)).toThrow(currency);
});

it("blocks ambiguous, stale, impossible or late vintages and never substitutes another series", () => {
  for (const invalid of [
    { published: null, retrieved: collected },
    { published: "2026-12-18T18:00:01-05:00", retrieved: collected },
    { published: cutoff, retrieved: "2026-12-18T23:46:00Z" },
    { published: cutoff, retrieved: "2026-12-18T22:00:00Z" },
    { published: "2026-12-17T22:00:00Z" },
    { series: SERIES.EUR }, { date: "2026-12-??" }, { unit: "bps" },
  ]) expect(() => validate([{ ...rows[0], ...invalid }, ...rows.slice(1)])).toThrow();
  expect(() => validate([...rows, rows[0]])).toThrow(/USD/);
  expect(() => validateRates(friday, target(friday).close, rateCalendarFixture(), rows, "rehearsal")).toThrow(/window/);
  const known = validate([{ ...rows[0], published: cutoff, retrieved: collected }, ...rows.slice(1)]);
  expect(known.publicationUnconfirmed).not.toContain("USD");
  // A subsequently published correction cannot displace the vintage at cutoff.
  expect(validate([...rows, { ...rows[0], published: collected, retrieved: collected, value: 5.3 }])).toEqual(validate());
});

it("checks publication against the publisher's local release date, not the US calendar date", () => {
  const jpy = (published: string) => rows.map(r => r.currency === "JPY" ? { ...r, published } : r);
  // Both instants are US Thursday. The first is Thursday in Tokyo too.
  expect(() => validate(jpy("2026-12-17T14:00:00Z"))).toThrow(/JPY/);
  expect(validate(jpy("2026-12-17T20:00:00-05:00")).rates.JPY.asOf).toBe("2026-12-17");
});

it("rejects unknown or incomplete calendar metadata before inspecting values", () => {
  const c = rateCalendarFixture(), schedules = c.schedules, gbp = schedules.GBP;
  for (const bad of [
    { ...gbp, lag: 0 }, { ...gbp, rule: "other" }, { ...gbp, method: "OIS" }, { ...gbp, series: SERIES.USD },
    { ...gbp, retrieved: collected }, { ...gbp, url: schedules.USD.url }, { ...gbp, digest: "" },
    { ...gbp, days: gbp.days.slice(0, -1) }, { ...gbp, days: [...gbp.days.slice(0, -1), gbp.days[0]] },
    { ...gbp, days: [{ date: friday, status: "uncertain" }] }, { ...gbp, due: friday }, undefined,
  ]) expect(() => rateDue(friday, { ...c, schedules: { ...schedules, GBP: bad } }, "rehearsal")).toThrow();
  expect(() => rateDue(friday, { ...c, schedules: { ...schedules, SEK: gbp } }, "rehearsal")).toThrow();
  c.schedules.CHF.days = gbp.days;
  expect(() => validate(rows, c)).toThrow(/CHF/);
});

// Schedules below are test inputs, never collected market data. Include all
// eligible weekdays across the calendar year boundary, independently of NYSE.
type Schedule = RateCalendar["schedules"]["CAD"];

it.each([
  ["GBP", 2, "2026-12-09"],
  ["EUR", 1, "2026-12-10"],
] as const)("matches the December 11 %s release and still requires an eligible vintage", (currency, lag, due) => {
  // IUDMNPY XML LAST_UPDATED and the ECB's series-specific last update both
  // identify Friday releases. These test inputs contain no live yield values.
  const session = "2026-12-11", week = target(session);
  const s: Schedule = {
    ...rateCalendarFixture().schedules[currency], url: RATE_POLICY[currency].url, lag,
    retrieved: week.cutoff, digest: digest(["release schedule test", currency]),
    days: ["04", "07", "08", "09", "10", "11"].map(d => ({ date: "2026-12-" + d, status: "open" })),
  };
  expect(publisherRelease(session, currency, s)).toEqual({ due, releaseDay: session });
  expect(() => publisherRelease(session, currency, { ...s, lag: lag - 1 })).toThrow(/release lag/);
  expect(() => publisherRelease(session, currency, { ...s, retrieved: "2026-12-11T23:00:01Z" })).toThrow(/vintage/);
  const late = { ...rows.find(r => r.currency === currency), date: due, retrieved: "2026-12-11T23:00:01Z" };
  expect(() => selectRate([late], currency, week, due)).toThrow(/ineligible/);
});

const yearEnd = "2027-01-01";
function rollover(currency: "CAD" | "EUR" | "AUD"): Schedule {
  // Boxing Day observations also checked against bank-holidays-2026.html.
  const url = {
    CAD: "https://www.bankofcanada.ca/press/upcoming-events/bank-of-canada-holiday-schedule/",
    EUR: "https://www.ecb.europa.eu/ecb/contacts/working-hours/html/index.en.html",
    AUD: "https://www.rba.gov.au/schedules-events/bank-holidays-2027.html",
  }[currency];
  return {
    ...rateCalendarFixture().schedules[currency], lag: RATE_POLICY[currency].lag, url, digest: digest(["holiday schedule test", url]),
    days: [
      { date: "2026-12-24", status: "open" },
      { date: "2026-12-25", status: "closed", reason: "Christmas Day" },
      currency !== "EUR" ? { date: "2026-12-28", status: "closed", reason: "Boxing Day observed" }
        : { date: "2026-12-28", status: "open" },
      { date: "2026-12-29", status: "open" }, { date: "2026-12-30", status: "open" },
      { date: "2026-12-31", status: "open" }, { date: yearEnd, status: "closed", reason: "New Year's Day" },
    ],
  };
}

it("replays a holiday Friday in the prior year with distinct publisher release lags", () => {
  const week = target(yearEnd);
  expect(week.session).toBe("2026-12-31");
  const cad = publisherRelease(yearEnd, "CAD", rollover("CAD"));
  expect(cad).toEqual({ due: "2026-12-30", releaseDay: "2026-12-31" });
  expect(publisherRelease(yearEnd, "EUR", rollover("EUR"))).toEqual({ due: "2026-12-30", releaseDay: "2026-12-31" });
  const data = ["2026-12-29", cad.due, "2027-01-04"].map(date => ({
    ...rows.find(r => r.currency === "CAD"), date,
    retrieved: date > yearEnd ? "2027-01-05T18:00:00Z" : week.cutoff,
  }));
  expect(selectRate(data, "CAD", week, cad.due).rate.asOf).toBe("2026-12-30");
});

it("requires explicit Friday batch evidence on an RBA holiday", () => {
  expect(() => publisherRelease(yearEnd, "AUD", rollover("AUD"))).toThrow(/batch/);
});

it("recognizes the historical Treasury methodology break and rejects a mislabeled vintage", () => {
  const usd = {
    ...rateCalendarFixture().schedules.USD, digest: digest("historical test"),
    retrieved: "2021-12-03T23:00:00Z",
    days: ["2021-11-29", "2021-11-30", "2021-12-01", "2021-12-02", "2021-12-03"].map(date => ({ date, status: "open" })),
  };
  expect(() => publisherRelease("2021-12-03", "USD", usd)).toThrow(/methodology/);
  expect(publisherRelease("2021-12-03", "USD", { ...usd, method: "Treasury quasi-cubic Hermite spline" }).due)
    .toBe("2021-12-03");
});

it("uses the documented TARGET Labour Day closure while US equities trade", () => {
  const session = "2026-05-01";
  expect(target(session).session).toBe(session);
  const eur = {
    ...rollover("EUR"), retrieved: target(session).cutoff,
    days: [
      ...["24", "27", "28", "29", "30"].map(d => ({ date: "2026-04-" + d, status: "open" })),
      { date: session, status: "closed", reason: "TARGET Labour Day" },
    ],
  };
  expect(publisherRelease(session, "EUR", eur)).toEqual({ due: "2026-04-29", releaseDay: "2026-04-30" });
});

it("pins schedule evidence but excludes incidental calendar capture times from its fingerprint", () => {
  const c = rateCalendarFixture();
  const initial = validate().calendarDigest;
  c.schedules.GBP.retrieved = target(friday).close;
  expect(validate(rows, c).calendarDigest).toBe(initial);
  c.schedules.GBP.digest = digest("revised calendar evidence");
  expect(validate(rows, c).calendarDigest).not.toBe(initial);
});
