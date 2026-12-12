import type { SourcedValue } from "@/data/model";
import type { Research } from "./data";

export const LINES = { revenue: "Revenue", ebitda: "EBITDA", ocf: "Operating cash flow", capex: "Capex" };
export type Line = keyof typeof LINES;
export type Period = Research["history"][number];

export function citation(d: Pick<Research, "docs" | "filings">, entry: SourcedValue | null, date: string) {
  if (!entry || !Number.isFinite(entry.value)) return null;
  const source = entry.source;
  if (source.kind === "derived") return source.formula.trim() ? { text: source.formula, url: null } : null;
  if (source.kind === "document")
    return source.quote.trim() ? { text: source.location + " · " + source.quote, url: null } : null;
  const doc = d.docs.find((doc) => doc.accession === d.filings[source.filing]?.accession);
  if (!doc || !source.tag || source.end !== date || !doc.url.startsWith("https://www.sec.gov/Archives/")) return null;
  return {
    text: [doc.form, doc.filed, source.taxonomy + ":" + source.tag, source.start, source.end, source.note]
      .filter(Boolean)
      .join(" · "),
    url: doc.url,
  };
}

export function observations(d: Research, periods: Period[]) {
  return periods.map((row) => {
    const inputs =
      row.ebitda?.source.kind === "derived"
        ? [
            { name: "Operating income", value: row.operatingIncome },
            { name: "D&A", value: row.da },
          ].map(({ name, value }) => {
            const ref = citation(d, value, row.date);
            return { name, ref, amount: ref && value ? value.value / 1e6 : null };
          })
        : [];
    const fields = (Object.keys(LINES) as Line[]).map((key) => {
      const ref = citation(d, row[key], row.date);
      return { key, ref, amount: ref && row[key] ? row[key].value / 1e6 : null };
    });
    const get = (key: Line) => fields.find((field) => field.key === key)!.amount;
    const revenue = get("revenue"),
      ebitda = get("ebitda"),
      ocf = get("ocf"),
      capex = get("capex");
    const margin = revenue !== null && revenue > 0 && ebitda !== null ? ebitda / revenue : null;
    const cashFlow = ocf !== null && capex !== null ? ocf + capex : null;
    const ocfSource = row.ocf?.source;
    const ocfBasis =
      ocfSource?.kind === "reported"
        ? ocfSource.tag
        : ocfSource?.kind === "derived"
          ? ocfSource.formula
          : ocfSource?.label;
    return {
      ticker: d.ticker,
      inputs,
      ocfBasis,
      period: row.period,
      fiscalYear: row.fiscalYear,
      currency: d.currency,
      date: row.date,
      revenue,
      ebitda,
      margin,
      cashFlow,
      fields,
    };
  });
}

type GrowthPeriod = Pick<Period, "date" | "period" | "fiscalYear"> & { revenue: number | null };
export function yearGrowth(current: GrowthPeriod, prior?: GrowthPeriod) {
  if (current.revenue === null || !prior?.revenue || prior.revenue <= 0) return null;
  if (current.fiscalYear !== prior.fiscalYear + 1 || current.period !== prior.period) return null;
  const days = (Date.parse(current.date) - Date.parse(prior.date)) / 86400000;
  // Allow 52/53-week calendars. Do not annualize a stub or bridge a missing year.
  return days >= 350 && days <= 380 ? current.revenue / prior.revenue - 1 : null;
}

export const PASSAGES = {
  Guidance: /\b(?:guidance|outlook|expects?|anticipates?|forecast|projects?|reaffirm|lowered|raised|revised)\b/i,
  Risk: /\b(?:risk[s]?|adverse(?:ly)?|material(?:ly)?|uncertaint(?:y|ies)|disruptions?|concentration|impairment|litigation)\b/i,
  Demand:
    /\b(?:semiconductors?|chips?|ai|artificial intelligence|data cent(?:er|re)s?|backlog|capacity|utili[sz]ation|demand|feedstock|pricing|mix|volume)\b/i,
  All: /./,
};

export function comparePassages(older: string, newer: string, topic: keyof typeof PASSAGES, query: string) {
  const lines = (text: string) =>
    text
      .split(/\r?\n|(?<=[.!?])\s+/)
      .map((quote, i) => ({
        quote,
        number: i + 1,
        key: quote.trim().toLowerCase().replace(/\s+/g, " "),
      }))
      .filter((line) => line.key && PASSAGES[topic].test(line.quote) && line.key.includes(query.trim().toLowerCase()));
  const before = lines(older),
    after = lines(newer);
  const oldKeys = new Set(before.map((line) => line.key)),
    newKeys = new Set(after.map((line) => line.key));
  return [
    ...after.map((line) => ({
      ...line,
      label: !older.trim() ? "Current" : oldKeys.has(line.key) ? "Both" : "Current only",
    })),
    ...before
      .filter((line) => !newKeys.has(line.key))
      .map((line) => ({ ...line, label: newer.trim() ? "Prior only" : "Prior" })),
  ];
}
