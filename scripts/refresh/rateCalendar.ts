import { z } from "zod";
import { digest, economicHash } from "../../src/data/contentDigest";
import { shift, target } from "../../src/data/reference/exchangeCalendar";
import { YieldTable, yields } from "../../src/data/reference/yields";
import { RATE_MAX_AGE, RateObservation, SERIES, selectRate } from "./sources";

type Currency = keyof typeof SERIES;
type Mode = "rehearsal" | "frozen";
const currencies = Object.keys(SERIES) as Currency[];

// Release days are expectations, never proof of when a particular vintage
// appeared. Do not turn a publisher's indicative update time into a timestamp.
export const RATE_POLICY = {
  USD: { zone: "America/New_York", rule: "daily", lag: 0,
    url: "https://home.treasury.gov/policy-issues/treasury-borrowing/interest-rate-statistics/treasury-yield-curve-methodology" },
  // IUDMNPY is a database series. Its XML LAST_UPDATED dates for December
  // 1–9, 2026 show two working days, distinct from the next-day curve files.
  GBP: { zone: "Europe/London", rule: "daily", lag: 2, url: "https://www.bankofengland.co.uk/boeapps/database/Help.asp" },
  // ECB YC technical notes use the previous business day's closing prices.
  // The December 11 noon release of SR_10Y carries a December 10 TIME_PERIOD.
  EUR: { zone: "Europe/Berlin", rule: "daily", lag: 1, url: yields.EUR.url },
  JPY: { zone: "Asia/Tokyo", rule: "daily", lag: 1,
    url: "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/qa.htm" },
  // The Bank publishes in the morning. Its benchmark is a closing yield,
  // so we require the previous business day's close.
  CAD: { zone: "America/Toronto", rule: "daily", lag: 1, url: "https://www.bankofcanada.ca/rates/" },
  AUD: { zone: "Australia/Sydney", rule: "friday", lag: 2,
    url: "https://www.rba.gov.au/schedules-events/frequency-statistical-releases.html" },
  // The quote schema documents CloseDate but gives no release guarantee.
  // Require independent vendor confirmation of each due close.
  CHF: { zone: "Europe/Zurich", rule: "confirmed-close", lag: 0,
    url: "https://docs.tradingeconomics.com/markets/snapshot/" },
} as const;

const time = z.iso.datetime({ offset: true });
const day = z.discriminatedUnion("status", [
  z.strictObject({ date: z.iso.date(), status: z.literal("open") }),
  z.strictObject({ date: z.iso.date(), status: z.literal("confirmed-close") }),
  z.strictObject({ date: z.iso.date(), status: z.literal("closed"), reason: z.string().trim().min(1).max(160) }),
]);
// A captured schedule must account for every weekday, including closures.
// The digest identifies the restricted publisher evidence, separate from the
// yield data. No implied NYSE holidays or inferences from missing feed rows.
const schedule = z.strictObject({
  series: z.string(), method: z.string(), rule: z.string(), lag: z.number().int(),
  url: z.url({ protocol: /^https$/ }), retrieved: time, digest: z.string().regex(/^[a-f0-9]{64}$/),
  days: z.array(day).min(1).max(8),
});
const calendar = z.strictObject({
  schema: z.literal(1), fixture: z.boolean(), friday: z.iso.date(),
  schedules: z.record(z.enum(currencies), schedule),
});
export type RateCalendar = z.infer<typeof calendar>;
type Week = ReturnType<typeof target>;

function weekdays(week: Week, currency: Currency) {
  const dates: string[] = [];
  for (let d = shift(week.session, -RATE_MAX_AGE[currency]); d <= week.friday; d = shift(d, 1)) {
    const weekday = new Date(d).getUTCDay();
    if (weekday > 0 && weekday < 6) dates.push(d);
  }
  return dates;
}

function method(currency: Currency, date: string) {
  // Keep the approved basis independent of labels in generated yields.json.
  return {
    USD: date < "2021-12-06" ? "Treasury quasi-cubic Hermite spline" : "Treasury monotone convex",
    GBP: "10-year gilt nominal par",
    EUR: "Euro area AAA 10-year spot",
    JPY: "10-year JGB constant maturity semiannual compound",
    CAD: "10-year benchmark mid-market closing yield",
    AUD: "F2 daily 10-year government bond yield",
    CHF: "Swiss 10-year government bond yield close",
  }[currency];
}

function fixtureDigest(currency: Currency) {
  return digest(["rehearsal", "rate calendar", currency, "2026-12-18"]);
}

// Preserve the fixed synthetic drill's original dates and evidence URLs.
const fixturePolicy = {
  ...RATE_POLICY,
  GBP: { ...RATE_POLICY.GBP, lag: 1, url: yields.GBP.url },
  EUR: { ...RATE_POLICY.EUR, lag: 0 },
} as const;

// Only for the offline December drill. This assumes an uninterrupted week
// and simulated vendor confirmation. No market facts or release times.
export function rateCalendarFixture(): RateCalendar {
  const week = target("2026-12-18");
  const schedules = {} as RateCalendar["schedules"];
  for (const currency of currencies) {
    const { rule, lag, url } = fixturePolicy[currency];
    schedules[currency] = {
      series: SERIES[currency], method: method(currency, week.session), rule, lag,
      url, retrieved: week.cutoff, digest: fixtureDigest(currency),
      days: weekdays(week, currency).map(date => ({ date, status: currency === "CHF" ? "confirmed-close" : "open" })),
    };
  }
  return { schema: 1, fixture: true, friday: week.friday, schedules };
}

function release(week: Week, currency: Currency, s: z.infer<typeof schedule>, fixture = false) {
  const policy = fixture ? fixturePolicy[currency] : RATE_POLICY[currency];
  const source = new URL(s.url);
  const host = new URL(policy.url).hostname;
  if (source.username || source.password || source.port ||
      (source.hostname !== host && source.hostname !== new URL(yields[currency].url).hostname) ||
      Date.parse(s.retrieved) > Date.parse(week.cutoff))
    throw Error(currency + " invalid calendar source or vintage");
  const dates = weekdays(week, currency);
  if (s.days.length !== dates.length || s.days.some((d, i) => d.date !== dates[i] ||
      (d.status !== "closed" && d.status !== (currency === "CHF" ? "confirmed-close" : "open"))))
    throw Error(currency + " incomplete or uncertain publisher calendar");

  const open = s.days.filter(d => d.status !== "closed").map(d => d.date);
  // F2 is a weekly Friday batch. When that batch is cancelled or rescheduled
  // a different schedule must be reviewed, never presume a Thursday release.
  if (policy.rule === "friday" && open.at(-1) !== week.friday)
    throw Error(currency + " unconfirmed Friday batch");
  // A publisher may release on a US holiday. Cap observation dates, not
  // release dates, at the US session. Look back in publisher business days.
  let index = open.length - 1 - policy.lag;
  while (index >= 0 && open[index] > week.session) index--;
  if (index < 0) throw Error(currency + " release calendar outside lag policy");
  const due = open[index];
  if (s.series !== SERIES[currency] || s.method !== method(currency, due) ||
      s.rule !== policy.rule || s.lag !== policy.lag)
    throw Error(currency + " unapproved series, methodology or release lag");
  return { due, releaseDay: policy.rule === "friday" ? week.friday : open[index + policy.lag] };
}

// A single provider can check its collection request before any rate feed is read.
export function publisherRelease(friday: string, currency: Currency, input: unknown) {
  const s = schedule.parse(input);
  if (s.digest === fixtureDigest(currency)) throw Error("Synthetic rate calendar is rehearsal only");
  return release(target(friday), currency, s);
}

function releases(week: Week, input: unknown, mode: Mode) {
  const c = calendar.parse(input);
  if (c.friday !== week.friday) throw Error("Mismatched rate calendar week");
  if ((c.fixture || currencies.some(k => c.schedules[k].digest === fixtureDigest(k))) &&
      (mode !== "rehearsal" || c.friday !== "2026-12-18"))
    throw Error("Synthetic rate calendar is rehearsal only");
  const due = {} as Record<Currency, string>;
  const releaseDay = {} as Record<Currency, string>;
  for (const k of currencies) {
    const expected = release(week, k, c.schedules[k], c.fixture);
    due[k] = expected.due;
    releaseDay[k] = expected.releaseDay;
  }
  return { due, releaseDay, calendarDigest: economicHash(JSON.stringify(c)) };
}

export function rateDue(friday: string, input: unknown, mode: Mode = "frozen") {
  return releases(target(friday), input, mode).due;
}

export function validateRates(friday: string, collected: string, input: unknown, rows: unknown, mode: Mode = "frozen") {
  const week = target(friday);
  const end = Date.parse(time.parse(collected));
  if (end < Date.parse(week.cutoff)) throw Error("Incomplete Friday rate collection window");
  const expected = releases(week, input, mode);
  const observations = z.array(RateObservation).max(100_000).parse(rows);
  const lagging: Currency[] = [], publicationUnconfirmed: Currency[] = [];
  const rates: Record<string, unknown> = {};
  const evidence = {} as Record<Currency, z.infer<typeof RateObservation>>;
  for (const k of currencies) {
    const result = selectRate(observations.filter(r => r.currency === k), k, week, expected.due[k]);
    const row = result.evidence;
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: RATE_POLICY[k].zone,
      year: "numeric", month: "2-digit", day: "2-digit" });
    if (Date.parse(row.retrieved) > end || local.format(Date.parse(row.published ?? row.retrieved)) < expected.releaseDay[k])
      throw Error(k + " invalid rate vintage");
    if (result.lagging) lagging.push(k);
    if (!row.published) publicationUnconfirmed.push(k);
    rates[k] = result.rate;
    evidence[k] = row;
  }
  return { ...expected, rates: YieldTable.parse(rates), lagging, publicationUnconfirmed, evidence };
}
