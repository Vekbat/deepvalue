import { parseCsv } from "@/data/documents/text";
import { z } from "zod";
export type Bar = {
  valuation?: { ev: number; ebitda: number; published: string; source: string };
  events?: string[];
  date: string;
  ticker: string;
  close: number | null;
  adjusted: number;
  volume: number | null;
};
const bar = z.object({
  date: z.iso.date(),
  ticker: z.string().regex(/^[A-Z][A-Z0-9.-]{0,11}$/),
  close: z.number().positive().nullable(),
  adjusted: z.number().positive(),
  volume: z.number().nonnegative().nullable(),
});
export function parsePrices(csv: string): Bar[] {
  if (csv.length > 5e6) throw Error("Limit price files to 5 MB.");
  const [header, ...lines] = parseCsv(csv.trim());
  const columns = header?.map((s) => s.trim().toLowerCase()).join(",");
  const extended = columns === "date,ticker,close,adjusted,volume,ev,ltm_ebitda,published,source,event";
  if ((!extended && columns !== "date,ticker,close,adjusted,volume") || !lines.length)
    throw Error("Expected date,ticker,close,adjusted,volume and at least one daily USD record.");
  const seen = new Set<string>();
  const number = (s: string) => (s === "" ? null : /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN);
  return lines
    .map((line, i) => {
      const [date, symbol, close, adjusted, volume, ev, ebitda, published, source, event] = line.map((s) => s.trim());
      const result = bar.safeParse({
        date,
        ticker: symbol?.toUpperCase(),
        close: number(close),
        adjusted: number(adjusted),
        volume: number(volume),
      });
      if (!result.success || line.length !== (extended ? 10 : 5))
        throw Error("Invalid daily USD record on row " + (i + 2));
      const id = result.data.ticker + date;
      if (seen.has(id)) throw Error("Duplicate observation on row " + (i + 2));
      seen.add(id);
      const row: Bar = result.data;
      if (extended && (ev || ebitda || published || source)) {
        const dollars = z
          .string()
          .regex(/^-?\d+(?:\.\d+)?$/)
          .transform(Number)
          .pipe(z.number());
        const parsed = z
          .object({ ev: dollars, ebitda: dollars, published: z.iso.date(), source: z.string().min(1).max(200) })
          .safeParse({ ev, ebitda, published, source });
        if (!parsed.success || published >= date)
          throw Error("Require EV, LTM EBITDA, source and a publication date before the trading day on row " + (i + 2));
        row.valuation = parsed.data;
      }
      if (event) {
        if (event.length > 120) throw Error("Event text exceeds 120 characters on row " + (i + 2));
        row.events = [date + " · " + event];
      }
      return row;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
export type Interval = "Daily" | "Weekly" | "Monthly";
export function aggregate(bars: Bar[], interval: Interval) {
  const grouped = new Map<string, Bar>();
  for (const b of bars) {
    const week = new Date(b.date);
    week.setUTCDate(week.getUTCDate() - ((week.getUTCDay() + 6) % 7));
    const id =
      b.ticker +
      ":" +
      (interval === "Daily" ? b.date : interval === "Weekly" ? week.toISOString().slice(0, 10) : b.date.slice(0, 7));
    const prior = grouped.get(id);
    grouped.set(id, {
      ...b,
      events: [...(prior?.events ?? []), ...(b.events ?? [])],
      volume: prior ? (prior.volume == null || b.volume == null ? null : prior.volume + b.volume) : b.volume,
    });
  }
  return [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Single issuer, ordered period closes. Require a complete trailing window.
// A non-meaningful denominator breaks the window, as does a missing row value.
export function multipleBands(series: Bar[]) {
  const window: number[] = [];
  return series.map((b) => {
    const v = b.valuation;
    const multiple = v && v.ev > 0 && v.ebitda > 0 ? v.ev / v.ebitda : null;
    if (multiple === null || !Number.isFinite(multiple)) {
      window.length = 0;
      return { multiple: null, low: null, mid: null, high: null, percentile: null };
    }
    window.push(multiple);
    if (window.length > 20) window.shift();
    if (window.length !== 20) return { multiple, low: null, mid: null, high: null, percentile: null };
    const sorted = [...window].sort((a, b) => a - b);
    const q = (p: number) => {
      const rank = p * 19,
        i = Math.floor(rank);
      return sorted[i] + (sorted[i + 1] - sorted[i]) * (rank - i);
    };
    const percentile = (100 * (sorted.indexOf(multiple) + sorted.lastIndexOf(multiple))) / 38;
    return { multiple, low: q(0.25), mid: q(0.5), high: q(0.75), percentile };
  });
}
