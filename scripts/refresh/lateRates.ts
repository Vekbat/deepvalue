import assert from "node:assert/strict";
import { z } from "zod";
import { isSession, shift, type target } from "../../src/data/reference/exchangeCalendar";
import type { YieldTable } from "../../src/data/reference/yields";
import { RATE_POLICY } from "./rateCalendar";
import { RATE_MAX_AGE, RateObservation, SERIES } from "./sources";

export type Currency = keyof typeof SERIES;
export type Week = ReturnType<typeof target>;
type Yields = z.infer<typeof YieldTable>;
export const RATE_SERIES = { ...SERIES, CHF: "SNB r10 Swiss Confederation 10Y spot", CAD: "Statistics Canada v39055" };

/**
 * A non-USD observation can be late: its publisher has not issued the one due, or could not be reached. The newest one
 * issued, or the one already saved, is then kept with its own date and flagged. It is accepted up to 21 calendar days
 * before the session. The slowest feed is the RBA's weekly batch, whose observation is two days old when it appears.
 * Publishers skip at most the two consecutive Fridays around Christmas and New Year, which leaves that observation 15
 * days old on December 31. 21 days covers that with the publisher's return slipping a few days, and a third missed
 * week (22 days or more) stops the release, as a feed that has ended would.
 */
export const LATE_MAX_AGE = 21;

// Publisher holidays affecting Wednesday-Friday lags, independent of NYSE.
const closures = {
  // https://www.gov.uk/bank-holidays (England and Wales)
  GBP: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-03-26", "2027-03-29",
    "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28", "2028-04-14"],
  // https://www.ecb.europa.eu/ecb/contacts/working-hours/html/index.en.html (TARGET)
  EUR: ["2026-12-25", "2027-01-01", "2027-03-26", "2027-03-29", "2028-04-14", "2028-04-17"],
  // https://www.boj.or.jp/en/about/outline/holi.htm
  JPY: ["2026-12-31", "2027-01-01", "2027-02-11", "2027-04-29", "2027-05-03", "2027-05-04",
    "2027-05-05", "2027-08-11", "2027-09-23", "2027-11-03", "2027-12-31"],
};

function dueDay(c: keyof typeof closures, week: Week) {
  let remaining: number = RATE_POLICY[c].lag;
  for (let date = week.friday; date >= shift(week.session, -RATE_MAX_AGE[c]); date = shift(date, -1)) {
    if ([0, 6].includes(new Date(date).getUTCDay()) || closures[c].includes(date)) continue;
    if (remaining > 0) remaining--;
    else if (date <= week.session) return date;
  }
  throw Error(c + " release beyond age limit");
}

/** Fridays when the RBA's weekly batch comes out by the Thursday, so its last observation can be a day earlier. */
const holidayBatch = (week: Week) => ["2026-12-25", "2027-01-01", "2027-03-26", "2028-04-14"].includes(week.friday);

/** The observation dates that are on time this week. One before `from` is late. One after `to` is never used. */
export function dueWindow(c: Currency, week: Week): { from: string; to: string } {
  const only = (day: string) => ({ from: day, to: day });
  if (c === "GBP" || c === "EUR" || c === "JPY") return only(dueDay(c, week));
  if (c === "CAD") return { from: shift(week.friday, -4), to: week.session };
  if (c === "AUD") return { from: shift(week.friday, holidayBatch(week) ? -3 : -2), to: shift(week.friday, -2) };
  // SIX closes on Christmas Eve and New Year's Eve. SNB reports no r10 then.
  if (c === "CHF" && /-12-(24|31)$/.test(week.session)) return only(shift(week.session, -1));
  return only(week.session);
}

/** `due`: the earliest date that would have been on time. `from`: whose observation is used. `feed`: whether it was read. */
export const LateRate = z.strictObject({ due: z.iso.date(), from: z.enum(["publisher", "saved"]), feed: z.enum(["read", "unavailable"]) });
const observed = RateObservation.extend({ url: z.string(), batch: z.iso.date().nullable(), late: LateRate.optional(),
  // A saved rate kept from an earlier release has no retrieval or digest of its own this week.
  retrieved: RateObservation.shape.retrieved.nullable(), digest: RateObservation.shape.digest.nullable() });
export type ObservedRate = z.infer<typeof observed>;
export const RateEvidence = z.object({ friday: z.iso.date(), session: z.iso.date(), mode: z.literal("reconstructed"),
  pointInTime: z.literal(false), observations: z.array(observed).length(Object.keys(SERIES).length) });
export const decimal = (percent: number) => Number((percent / 100).toPrecision(14));

/**
 * The week's rates as the candidate saves them, against the evidence, main's saved rates (`saved`) and the publishers'
 * due dates worked out here, never the collector's own account of what was late. Every currency is dated at the
 * observation it uses, and one before its due date must carry the flag and one on time must not.
 */
export function verifyRates(raw: unknown, week: Week, saved: Yields, candidate: Yields): ObservedRate[] {
  const evidence = RateEvidence.parse(raw);
  assert(evidence.friday === week.friday && evidence.session === week.session, "Rates belong to another week");
  for (const c of Object.keys(SERIES) as Currency[]) {
    const rows = evidence.observations.filter(r => r.currency === c);
    assert.equal(rows.length, 1, c + " missing or repeated rate");
    const [row] = rows, rate: Yields["USD"] & { late?: { due: string } } = candidate[c], before = saved[c];
    const { from, to } = dueWindow(c, week), kept = row.late?.from === "saved";
    assert(row.series === RATE_SERIES[c] && row.unit === "percent" && row.date === rate.asOf && row.date <= to &&
      ![0, 6].includes(new Date(row.date).getUTCDay()), c + " rate differs from its observation");
    assert.equal(rate.value, kept ? before.value : decimal(row.value), c + " rate differs from its observation");
    assert(kept || (row.retrieved && row.digest), c + " observation has no source");
    assert.deepEqual(row.late?.due, row.date < from ? from : undefined, c + (row.late ? " is flagged late wrongly" : " is late without a flag"));
    assert.deepEqual(rate.late, row.late && { due: row.late.due }, c + " late flag differs from the evidence");
    if (!row.late) continue;
    assert(c !== "USD", "USD cannot be late");
    assert(row.date >= shift(week.session, -LATE_MAX_AGE), c + " late rate is beyond " + LATE_MAX_AGE + " days");
    assert(row.date >= before.asOf, c + " late rate is older than the one published");
    assert(!kept || row.date === before.asOf, c + " kept rate differs from the one published");
    assert(kept || row.late.feed === "read", c + " late rate comes from a feed that was not read");
  }
  assert(isSession(candidate.USD.asOf), "USD rate is not from a session");
  return evidence.observations;
}
