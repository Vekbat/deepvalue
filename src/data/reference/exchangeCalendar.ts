// NYSE regular equity sessions, including the Carter national day of mourning.
// https://www.nyse.com/trade/hours-calendars . Recheck notices before extending.
// A finite table makes an unreviewed year a hard error, including in replays.
export const CALENDAR = "XNYS-2019-2028.v1";
export const ZONE = "America/New_York";
const days = [
  "0101 0121 0218 0419 0527 0704 0902 1128 1225",
  "0101 0120 0217 0410 0525 0703 0907 1126 1225",
  "0101 0118 0215 0402 0531 0705 0906 1125 1224",
  "0117 0221 0415 0530 0620 0704 0905 1124 1226",
  "0102 0116 0220 0407 0529 0619 0704 0904 1123 1225",
  "0101 0115 0219 0329 0527 0619 0704 0902 1128 1225",
  "0101 0109 0120 0217 0418 0526 0619 0704 0901 1127 1225",
  "0101 0119 0216 0403 0525 0619 0703 0907 1126 1225",
  "0101 0118 0215 0326 0531 0618 0705 0906 1125 1224",
  "0117 0221 0414 0529 0619 0704 0904 1123 1225",
];
const early = ["0703 1129 1224", "1127 1224", "1126", "1125", "0703 1124", "0703 1129 1224",
  "0703 1128 1224", "1127 1224", "1126", "0703 1124"];
function calendar(iso: string) {
  const year = Number(iso.slice(0, 4)) - 2019;
  if (!days[year] || !/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0, 10) !== iso) throw Error("Unknown exchange date " + iso);
  return { year, key: iso.slice(5).replace("-", ""), weekday: new Date(iso).getUTCDay() };
}
export function shift(iso: string, n: number) {
  return new Date(Date.parse(iso) + 86400000 * n).toISOString().slice(0, 10);
}
export function isSession(iso: string) {
  const { year, key, weekday } = calendar(iso);
  return weekday > 0 && weekday < 6 && !days[year].split(" ").includes(key);
}
export function lastSession(iso: string) {
  while (!isSession(iso)) iso = shift(iso, -1);
  return iso;
}
export function sessions(from: string, to: string) {
  calendar(from);
  calendar(to);
  if (from > to) throw Error("Reversed exchange window");
  const result: string[] = [];
  for (let iso = from; iso <= to; iso = shift(iso, 1)) if (isSession(iso)) result.push(iso);
  return result;
}

const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
});
function local(at: Date) {
  const parts = Object.fromEntries(eastern.formatToParts(at).map(p => [p.type,p.value]));
  return { date: [parts.year,parts.month,parts.day].join("-"), hour: Number(parts.hour) };
}
// All scheduled times are unambiguous afternoon/evening hours in New York.
function instant(date: string, hour: number) {
  const noonUTC = Date.parse(date) + 12 * 3600000;
  return new Date(noonUTC + (hour - local(new Date(noonUTC)).hour) * 3600000).toISOString();
}
export function closeInstant(date: string) {
  if (!isSession(date)) throw Error("Exchange is closed");
  const { year, key } = calendar(date);
  return instant(date, early[year].split(" ").includes(key) ? 13 : 16);
}
export function target(friday: string) {
  if (calendar(friday).weekday !== 5) throw Error("Expected a Friday");
  const session = lastSession(friday);
  return { friday, session, close: closeInstant(session), cutoff: instant(friday, 18), timezone: ZONE, calendar: CALENDAR } as const;
}
// Derive from the original GitHub run creation time, never the current attempt.
export function scheduledTarget(created: Date) {
  const { date, hour } = local(created);
  const { weekday } = calendar(date);
  if (weekday === 5 && hour >= 18) return target(date);
  if (weekday === 6) return target(shift(date,-1));
  throw Error("Outside Friday/Saturday delivery window");
}
export function freshness(asOf: string, now: Date) {
  try {
    if (!isSession(asOf)) throw Error("Invalid close");
    const { date } = local(now);
    const friday = shift(date, -((calendar(date).weekday + 2) % 7));
    const due = now.toISOString() >= instant(shift(friday, 1), 12) ? friday : shift(friday, -7);
    const expected = target(due).session;
    return { expected, status: asOf < expected ? "overdue" : closeInstant(asOf) > now.toISOString() ? "unknown" : "current" };
  } catch {
    return { expected: null, status: "unknown" };
  }
}
