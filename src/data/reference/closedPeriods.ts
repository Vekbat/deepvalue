import { lastSession } from "./exchangeCalendar";

export function isIsoDay(date: unknown): date is string {
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date;
}

/** Use a Monday label for a week, including weeks whose first session is Tuesday. */
export function weekLabel(day: string): string {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

/** The exchange's final scheduled session for a weekly or monthly return interval. */
export function periodEndSession(label: string): string | null {
  let end: Date;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(label)) {
    end = new Date(`${label}-01`);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  } else if (isIsoDay(label)) {
    end = new Date(weekLabel(label));
    end.setUTCDate(end.getUTCDate() + 4);
  } else {
    return null;
  }
  try {
    const scheduled = lastSession(end.toISOString().slice(0, 10));
    return label.length === 7
      ? (scheduled.startsWith(label) ? scheduled : null)
      : (weekLabel(scheduled) === weekLabel(label) ? scheduled : null);
  } catch {
    return null;
  }
}

/**
 * A measured interval has a dated close on its final exchange session.
 * Older saves only have a vendor period label. Require a later as-of date for those
 * records because their label alone cannot confirm the last session's close.
 */
export function periodClosed(label: string, asOf: string | null | undefined, sessionEnd?: string): boolean {
  if (!isIsoDay(asOf)) return false;
  const end = periodEndSession(label);
  if (!end) return false;
  return sessionEnd === undefined ? end < asOf : sessionEnd === end && end <= asOf;
}
