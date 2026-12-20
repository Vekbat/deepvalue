import { z } from "zod";
import { publishedSnapshot } from "@/data/universe/carried";
import { filingUrl, type SourcedValue } from "@/data/model";
import type { Snapshot } from "./data";
import { metricPeriodEnd, metrics } from "./catalog";
import { lists } from "./filters";
const snapshot = z.string().max(50).default("LATEST");
const ticker = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9.-]{0,11}$/);
const metric = z.string().toUpperCase().max(40);
const item = z.union([
  z.strictObject({ ticker, metric, period: z.string().toUpperCase().max(20), snapshot }),
  z.strictObject({ group: z.string().max(80), table: z.literal("Trading_Comps"), snapshot }),
  z.strictObject({ ticker, metric: z.literal("PRICE"), start: z.iso.date(), end: z.iso.date(), snapshot }),
]);
export const batch = z.strictObject({ requests: z.array(z.unknown()).min(1).max(100) });
/** The table's period, naming each carried issuer and the close its values are from. */
const carriedPeriod = (rows: Snapshot["rows"]) => rows.filter((r) => r.carriedAsOf).map((r) => "; " + r.ticker + " not updated, values as of " + r.carriedAsOf).join("");
export async function resolveRequests(data: Snapshot, requests: unknown[]) {
  // A carried issuer's statements are its last good release's, like its row (src/data/universe/carried.ts).
  const cache = new Map<string, ReturnType<typeof publishedSnapshot>>();
  return Promise.all(
    requests.map(async (raw) => {
      const result = item.safeParse(raw);
      if (!result.success) return { error: "Invalid metric request or unsupported point-in-time query" };
      const q = result.data;
      if (q.snapshot !== "LATEST" && q.snapshot !== data.key) return { error: "Snapshot unavailable" };
      if ("table" in q) {
        const key = Object.keys(lists).find((k) => k.toLowerCase() === q.group.toLowerCase());
        const rows = data.rows.filter((r) =>
          key ? lists[key].includes(r.ticker) : r.group?.toLowerCase() === q.group.toLowerCase(),
        );
        if (!rows.length) return { error: "Unknown peer group" };
        return {
          value: [
            [
              "Ticker",
              "Close USD",
              "EV USD",
              "Sales USD",
              "Adj EBITDA USD",
              "EV / EBITDA x",
              "FY growth fraction",
              "Review",
              "Close date",
            ],
            // A carried issuer's row is its last good release's, dated by that release's close, not this one's.
            ...rows.map((r) => [r.ticker, r.price, r.enterprise, r.revenue, r.ebitda, r.evEbitda, r.growth, r.state, r.price == null ? null : r.carriedAsOf ?? data.date]),
          ],
          period: "LTM · close " + data.date + carriedPeriod(rows),
          unit: "USD, x, fraction",
          source: "Saved coverage basket · SEC EDGAR and saved quotes · " + data.key,
        };
      }
      const row = data.rows.find((r) => r.ticker === q.ticker);
      if (!row || row.state === "closed") return { error: "No saved issuer" };
      if ("start" in q)
        return { error: q.start > q.end ? "Invalid date range" : "No licensed price series in this snapshot" };
      const base = {
        ticker: q.ticker,
        metric: q.metric,
        period: q.period,
        currency: "USD",
        scenario: "saved",
        snapshot: data.key,
        cik: row.cik,
        retrievedAt: row.retrievedAt,
      };
      const def = metrics.find((d) => d.id === q.metric);
      if (def && q.period === def.periods[0]) {
        const value = row[def.field];
        if (value == null) return { error: "Field unavailable for this issuer" };
        // A carried issuer's row is exactly its last good release's: its close and every value are dated by that release.
        const close = row.carriedAsOf ?? data.date;
        const periodEnd = metricPeriodEnd(row, def.field, close);
        return {
          ...base,
          value,
          unit: def.unit,
          periodEnd,
          basis: "Saved screen · " + row.kind + (row.carriedAsOf ? " · " + row.note : ""),
          source: [
            q.ticker,
            def.formula,
            "SEC EDGAR and saved quotes",
            periodEnd,
            close,
            "mixed dates",
            data.key,
          ].join(" · "),
          ...(row.carriedAsOf ? { carriedAsOf: row.carriedAsOf } : {}),
        };
      }
      const match = /^FY(\d{4})(Q[1-4])?$/.exec(q.period);
      if (
        !["REVENUE", "EBITDA", "EBITDA_MARGIN", "FCF"].includes(q.metric) ||
        (!match && !(q.period === "LTM" && q.metric === "FCF"))
      )
        return { error: "Unsupported metric or period" };
      if (!cache.has(q.ticker)) cache.set(q.ticker, publishedSnapshot(q.ticker));
      const { financials: c } = await cache.get(q.ticker)!;
      const set = match?.[2] ? c.quarterly : c.annual;
      const same = (i: { fiscalYear: number; period: string }) =>
        match && i.fiscalYear === +match[1] && i.period === (match[2] ?? "FY");
      const i = match ? set.incomeStatements.find(same) : c.ltm.incomeStatement;
      const cf = match ? set.cashFlowStatements.find(same) : c.ltm.cashFlowStatement;
      const refs: string[] = [];
      const read = (v?: SourcedValue | null) => {
        if (!v) return null;
        const s = v.source;
        if (s.kind === "reported") {
          const f = c.filings[s.filing];
          if (!f) return null;
          refs.push(s.tag + " · " + f.filed + " · " + filingUrl(f.cik ?? c.identity.cik, f.accession));
        } else refs.push(s.kind === "derived" ? s.formula : s.label);
        return v.value;
      };
      let value: number | null = null;
      if (q.metric === "FCF") {
        const ocf = read(cf?.operatingCashFlow),
          capex = read(cf?.capitalExpenditure);
        if (ocf != null && capex != null) value = ocf + capex;
        refs.push("OCF + signed capex");
      } else if (q.metric === "REVENUE") value = read(i?.revenue);
      else {
        value = read(i?.ebitda);
        if (i?.ebitda?.source.kind === "derived") {
          read(i.operatingIncome);
          read(i.depreciationAndAmortization);
        }
        if (q.metric === "EBITDA_MARGIN") {
          const sales = read(i?.revenue);
          value = value != null && sales != null && sales > 0 ? value / sales : null;
          refs.push("EBITDA / revenue");
        }
      }
      if (value == null || !Number.isFinite(value)) return { error: "No observation or denominator" };
      const end = q.metric === "FCF" ? cf?.date : i?.date;
      return {
        ...base,
        periodEnd: end,
        currency: c.currency,
        basis: "Unadjusted statements" + (row.carriedAsOf ? " · " + row.note : ""),
        unit: q.metric === "EBITDA_MARGIN" ? "fraction" : c.currency,
        value,
        source: [q.ticker, end, ...refs].join(" · "),
      };
    }),
  );
}
