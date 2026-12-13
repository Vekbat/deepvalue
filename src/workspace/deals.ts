// =============================================================================
// DEALS
// Making, importing and exporting the precedent transactions an analyst
// enters. Amounts are in $ millions. Pure, except that a new deal's id is
// passed in rather than made here.
// =============================================================================

import { announcementSource } from "@/ai/modelName";
import { dealStatus, includedInPrecedents, type ConsiderationType, type Deal } from "@/engines/precedents/engine";
import { libraryIdFor, withLibraryOutcome } from "@/data/precedents/library";

/**
 * Illustrations, not transactions: six invented deals that show how the
 * precedents method works before any real deal is entered. They are marked as
 * samples wherever they appear, and are never loaded unless asked for.
 */
export const SAMPLE_DEALS: Deal[] = [
  { id: "sample-1", target: "Sample target A", acquirer: "Sample strategic buyer", announced: "2025-11-04", enterpriseValue: 4200, equityValue: 3600, revenue: 1900, ebitda: 380, premium: 0.31, consideration: "cash", sample: true },
  { id: "sample-2", target: "Sample target B", acquirer: "Sample sponsor", announced: "2025-06-17", enterpriseValue: 2650, equityValue: 2100, revenue: 1450, ebitda: 265, premium: 0.24, consideration: "cash", sample: true },
  { id: "sample-3", target: "Sample target C", acquirer: "Sample strategic buyer", announced: "2024-12-02", enterpriseValue: 9800, equityValue: 8300, revenue: 3700, ebitda: 720, premium: 0.42, consideration: "mixed", sample: true },
  { id: "sample-4", target: "Sample target D", acquirer: "Sample sponsor", announced: "2024-08-21", enterpriseValue: 1320, equityValue: 1010, revenue: 760, ebitda: 132, premium: 0.19, consideration: "cash", sample: true },
  { id: "sample-5", target: "Sample target E", acquirer: "Sample strategic buyer", announced: "2024-03-11", enterpriseValue: 6100, equityValue: 5400, revenue: 2500, ebitda: 470, premium: 0.36, consideration: "stock", sample: true },
  { id: "sample-6", target: "Sample target F", acquirer: "Sample sponsor", announced: "2023-10-09", enterpriseValue: 3050, equityValue: 2450, revenue: 1700, ebitda: 290, premium: 0.27, consideration: "cash", sample: true },
];

export const CONSIDERATION_LABEL: Record<ConsiderationType, string> = {
  cash: "Cash",
  stock: "Stock",
  mixed: "Cash and stock",
  unknown: "Not stated",
};

/** What a person types to describe a deal; figures as text, as they arrive from a form or a file. */
export interface DealEntry {
  target: string;
  acquirer: string;
  announced: string;
  enterpriseValue: string;
  revenue: string;
  ebitda: string;
  /** In percent: "30" for 30%. */
  premium: string;
  consideration: string;
  source: string;
}

const amount = (text: string): number | null => {
  const cleaned = text.trim().replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  const negative = /^\(.*\)$/.test(cleaned);
  const value = Number(cleaned.replace(/[()]/g, ""));
  return Number.isFinite(value) ? (negative ? -value : value) : Number.NaN;
};

const consideration = (text: string): ConsiderationType => {
  const value = text.trim().toLowerCase();
  if (value === "cash") return "cash";
  if (value === "stock" || value === "shares") return "stock";
  if (value === "mixed" || value === "cash and stock") return "mixed";
  return "unknown";
};

/**
 * Checks an entry and turns it into a deal. Returns the problems instead when
 * it cannot be one, each in words that say what to change.
 */
export function dealFromEntry(entry: DealEntry, id: string): { deal: Deal } | { problems: string[]; fields: (keyof DealEntry)[] } {
  const problems: string[] = [];
  const fields: (keyof DealEntry)[] = [];
  const problem = (field: keyof DealEntry | (keyof DealEntry)[], message: string): void => {
    problems.push(message);
    for (const entry of [field].flat()) if (!fields.includes(entry)) fields.push(entry);
  };
  const target = entry.target.trim();
  if (!target) problem("target", "Name the target.");

  const announced = entry.announced.trim();
  if (announced && !/^\d{4}-\d{2}-\d{2}$/.test(announced)) problem("announced", "Write the date as year-month-day, for example 2025-06-17.");

  const figures = {
    enterpriseValue: amount(entry.enterpriseValue),
    revenue: amount(entry.revenue),
    ebitda: amount(entry.ebitda),
    premium: amount(entry.premium.replace("%", "")),
  };
  const names: Record<keyof typeof figures, string> = { enterpriseValue: "Enterprise value", revenue: "Revenue", ebitda: "EBITDA", premium: "Premium" };
  for (const key of Object.keys(figures) as (keyof typeof figures)[]) {
    if (Number.isNaN(figures[key])) problem(key, `${names[key]} is not a number.`);
  }
  if (typeof figures.enterpriseValue === "number" && figures.enterpriseValue <= 0) problem("enterpriseValue", "Enterprise value must be above zero.");
  if (typeof figures.revenue === "number" && figures.revenue < 0) problem("revenue", "Revenue cannot be negative.");
  if (figures.enterpriseValue === null && figures.premium === null) problem(["enterpriseValue", "premium"], "Give an enterprise value or a premium; a deal with neither adds nothing.");
  if (problems.length > 0) return { problems, fields };

  return {
    deal: {
      id,
      target,
      acquirer: entry.acquirer.trim() || "Not stated",
      announced,
      enterpriseValue: figures.enterpriseValue,
      equityValue: null,
      revenue: figures.revenue,
      ebitda: figures.ebitda,
      premium: figures.premium === null ? null : figures.premium / 100,
      consideration: consideration(entry.consideration),
      ...(entry.source.trim() ? { source: entry.source.trim() } : {}),
    },
  };
}

// ── CSV ─────────────────────────────────────────────────────────────────────

export const CSV_COLUMNS = [
  "target", "acquirer", "announced", "enterprise_value_musd", "revenue_musd", "ebitda_musd", "premium_pct", "consideration", "source",
  "library_id", "status", "event_date", "completed_by", "outcome_source", "eligible",
] as const;

const quote = (text: string): string => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
const number = (value: number | null, scale = 1): string => (value === null ? "" : String(Number((value * scale).toFixed(6))));

/** The deals as a CSV file, one row each, amounts in $ millions and the premium in percent. */
/** Text a spreadsheet would read as a formula ("=HYPERLINK(…)", "+1", "@SUM"), from an imported or extracted deal. */
const FORMULA_START = /^[=+\-@\t\r]/;
/** Text kept as text when the file opens in a spreadsheet: a leading apostrophe, which the spreadsheet does not show. */
const inert = (text: string): string => (FORMULA_START.test(text) ? `'${text}` : text);

export function dealsToCsv(deals: Deal[]): string {
  const rows = deals.map(withLibraryOutcome).map((deal) =>
    [
      inert(deal.target), inert(deal.acquirer), deal.announced, number(deal.enterpriseValue), number(deal.revenue), number(deal.ebitda), number(deal.premium, 100), inert(deal.consideration), inert(deal.source ?? ""),
      deal.id.startsWith("lib-") ? deal.id : "", dealStatus(deal),
      deal.outcome?.reported ? "" : deal.outcome?.date ?? "",
      deal.outcome?.reported ? deal.outcome.date ?? "" : "",
      inert(deal.outcome?.source ?? ""), deal.sample ? "illustration" : includedInPrecedents(deal) ? "yes" : "no",
    ]
      .map(quote)
      .join(","),
  );
  return [CSV_COLUMNS.join(","), ...rows].join("\n") + "\n";
}

/** Splits CSV text into rows of fields, honouring quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const isBlank = (row: string[]): boolean => row.every((value) => value.trim() === "");

export interface ImportResult {
  deals: Deal[];
  /** Rows that could not be read, each with its line number and why. */
  rejected: { line: number; problems: string[] }[];
  /** Set when the file as a whole cannot be read. */
  error: string | null;
}

/**
 * Reads deals from CSV text. The first row must name the columns; they may be
 * in any order, and only `target` is required. `makeId` supplies an id for
 * each deal read.
 */
export function dealsFromCsv(text: string, makeId: (index: number) => string): ImportResult {
  // Spreadsheet programs put a byte-order mark at the start of a CSV file; it is not part of the first column name.
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  if (rows.every(isBlank)) return { deals: [], rejected: [], error: "The file is empty." };

  const header = rows[0]!.map((name) => name.trim().toLowerCase());
  const column = (name: (typeof CSV_COLUMNS)[number]): number => header.indexOf(name);
  if (column("target") < 0) {
    return { deals: [], rejected: [], error: `The first row must name the columns, and one must be "target". Expected columns: ${CSV_COLUMNS.join(", ")}.` };
  }

  const deals: Deal[] = [];
  const rejected: ImportResult["rejected"] = [];
  rows.slice(1).forEach((row, i) => {
    // An empty line is skipped, but still counts, so a problem is reported against the line it is on.
    if (isBlank(row)) return;
    // The apostrophe the export puts before formula-like text comes off again, so a file round-trips.
    const read = (name: (typeof CSV_COLUMNS)[number]): string => {
      const value = column(name) >= 0 ? (row[column(name)] ?? "") : "";
      return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
    };
    const result = dealFromEntry(
      {
        target: read("target"),
        acquirer: read("acquirer"),
        announced: read("announced"),
        enterpriseValue: read("enterprise_value_musd"),
        revenue: read("revenue_musd"),
        ebitda: read("ebitda_musd"),
        premium: read("premium_pct"),
        consideration: read("consideration"),
        source: announcementSource(read("source")),
      },
      makeId(i),
    );
    if ("problems" in result) {
      rejected.push({ line: i + 2, problems: result.problems });
      return;
    }
    const deal = result.deal;
    const libraryId = read("library_id").trim();
    // Also recognize older exports by exact announcement identity. Never
    // convert a terminated offer to an analyst entry through a CSV round trip.
    const match = libraryIdFor(deal);
    if (libraryId && libraryId !== match) {
      rejected.push({ line: i + 2, problems: ["Library ID does not match the target, buyer and announcement date."] });
    } else if (match) {
      if (deals.some((existing) => existing.id === match)) {
        rejected.push({ line: i + 2, problems: ["Duplicate library announcement."] });
      } else deals.push(withLibraryOutcome({ ...deal, id: match }));
    } else {
      const status = read("status").trim().toLowerCase();
      if (status === "sample") deal.sample = true;
      else if (status && status !== "analyst entry") {
        // A status supplied in an external CSV does not establish completion.
        deal.outcome = { status: status === "terminated" ? "Terminated" : status === "pending" ? "Pending" : "Unverified" };
      }
      deals.push(deal);
    }
  });
  return { deals, rejected, error: null };
}
