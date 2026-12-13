// =============================================================================
// NUMBER FORMATTING
// One form for each kind of figure, used everywhere:
//   amounts        millions of the company's currency, thousands separators, negatives in parentheses
//   per share      two decimals
//   percentages    one decimal
//   multiples      one decimal and an "x"
// A figure that is not available is an em dash, never a zero.
// =============================================================================

export const MISSING = "—";
const MILLION = 1_000_000;

// ── Currency ────────────────────────────────────────────────────────────────
// Amounts are shown in the currency the company reports in: dollars for an SEC
// filer, and whatever an uploaded report is presented in. The workspace sets it
// as it renders a company; everything formatted while it renders reads it.

const SIGNS: Record<string, string> = {
  USD: "$",
  GBP: "£",
  EUR: "€",
  JPY: "¥",
  CNY: "CN¥",
  INR: "₹",
  KRW: "₩",
  CAD: "C$",
  AUD: "A$",
  NZD: "NZ$",
  HKD: "HK$",
  SGD: "S$",
  MXN: "MX$",
  BRL: "R$",
};

let currencySign = "$";
let currencyCode = "USD";

/** The sign for an ISO 4217 code: "£" for GBP, the code itself ("CHF") where there is no common sign. */
export function signFor(code: string | null | undefined): string {
  const upper = (code ?? "USD").trim().toUpperCase();
  return SIGNS[upper] ?? (/^[A-Z]{3}$/.test(upper) ? upper : "$");
}

/** Sets the currency amounts are shown in. Called as a company's workspace renders. */
export function setDisplayCurrency(code: string | null | undefined): void {
  currencySign = signFor(code);
  currencyCode = (code ?? "USD").trim().toUpperCase() || "USD";
}

/** The ISO code amounts are shown in: "USD", "GBP". */
export const displayCurrency = (): string => currencyCode;

/** The sign amounts are shown with: "$", "£", "€", or a code such as "CHF". */
export const money = (): string => currencySign;

/** The unit of a figure in millions, for labels: "$ millions", "£ millions", "CHF millions". */
export const moneyMillions = (): string => `${currencySign} millions`;

/** The unit line above a table of amounts: "$ in millions". */
export const moneyUnit = (): string => `${currencySign} in millions`;

/**
 * The unit line for a table of peers or deals, which are in US dollars (peers are
 * SEC filers; deals are entered, read from SEC filings, or samples, all in dollars),
 * when the company's own figures beside them are in its own currency.
 */
export function dollarsBeside(company: string): string {
  return currencySign === "$" ? "$ in millions" : `$ in millions; ${company}'s own figures in ${moneyMillions()}`;
}

/** An amount with its sign in front: "$12.30", "£12.30", "CHF 12.30". */
export function withSign(text: string): string {
  return /[A-Z]$/.test(currencySign) ? `${currencySign} ${text}` : `${currencySign}${text}`;
}

const isNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

function grouped(value: number, decimals: number): string {
  return Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Wraps a negative in parentheses. A value that rounds to zero is shown as zero, not as "(0)". */
const negative = (text: string, value: number, decimals: number): string =>
  value < 0 && Number(Math.abs(value).toFixed(decimals)) !== 0 ? `(${text})` : text;

/** An amount already in $ millions. */
export function millions(value: number | null | undefined, decimals = 0): string {
  if (!isNumber(value)) return MISSING;
  return negative(grouped(value, decimals), value, decimals);
}

/** An amount in whole dollars, shown in $ millions. */
export function dollarsAsMillions(value: number | null | undefined, decimals = 0): string {
  return isNumber(value) ? millions(value / MILLION, decimals) : MISSING;
}

/** A per-share amount, with its currency sign. */
export function perShare(value: number | null | undefined): string {
  if (!isNumber(value)) return MISSING;
  return negative(withSign(grouped(value, 2)), value, 2);
}

/** A ratio such as 0.123 shown as 12.3%. */
export function percent(value: number | null | undefined, decimals = 1): string {
  if (!isNumber(value)) return MISSING;
  return negative(`${grouped(value * 100, decimals)}%`, value * 100, decimals);
}

/** A change such as +9.4% or −3.1%, for a figure compared with another. */
export function signedPercent(value: number | null | undefined, decimals = 1): string {
  if (!isNumber(value)) return MISSING;
  const rounded = Number((value * 100).toFixed(decimals));
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
  return `${sign}${grouped(value * 100, decimals)}%`;
}

export function multiple(value: number | null | undefined, decimals = 1): string {
  if (!isNumber(value)) return MISSING;
  return negative(`${grouped(value, decimals)}x`, value, decimals);
}

/** A share count in millions. */
export function shares(value: number | null | undefined): string {
  return isNumber(value) ? grouped(value, 1) : MISSING;
}

export function plain(value: number | null | undefined, decimals = 0): string {
  return isNumber(value) ? negative(grouped(value, decimals), value, decimals) : MISSING;
}

const LONG_DATE = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Where the projection starts when that is not a fiscal year end: the end of
 * the last twelve months, if later than the last annual report. Null when the
 * projection starts at the fiscal year end.
 */
export function projectionStart(financials: {
  annual: { incomeStatements: readonly { date: string }[] };
  ltm: { incomeStatement: { date: string } | null };
}): string | null {
  const ltmEnd = financials.ltm.incomeStatement?.date ?? null;
  const yearEnd = financials.annual.incomeStatements.at(-1)?.date ?? null;
  return ltmEnd && (!yearEnd || ltmEnd.slice(0, 10) > yearEnd.slice(0, 10)) ? ltmEnd : null;
}

/**
 * The heading of projection year i (from 0). From a fiscal year end: FY2026E.
 * From the last twelve months: each year ends twelve months on, Sep 2027E.
 */
export function projectionYearLabel(i: number, lastFiscalYear: number, startsAt: string | null = null): string {
  if (startsAt && /^\d{4}-\d{2}/.test(startsAt)) {
    const year = Number(startsAt.slice(0, 4));
    const month = Number(startsAt.slice(5, 7));
    return `${MONTH_SHORT[month - 1]} ${year + i + 1}E`;
  }
  return `FY${lastFiscalYear + i + 1}E`;
}

/** A date as a reader sees it: "2026-12-07" is "Dec 7, 2026". Anything that is not an ISO date is shown as it is. */
export function longDate(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? LONG_DATE.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : iso;
}

/** Where the share price in use came from, as a sentence for an exhibit's source line. */
export function priceAttribution(quote: { source: string; asOf: string; manual?: boolean }): string {
  return quote.manual ? "Share price entered by hand." : `Market price from ${quote.source}, ${longDate(quote.asOf)}.`;
}

/** What to call the share price in a sentence: a market price, or the one the analyst typed. */
export const priceName = (quote: { manual?: boolean }): string => (quote.manual ? "share price entered" : "market price");

/** "usdPerShare" is a per-share amount in US dollars whatever the company reports in: a US peer's share price. */
export type FigureKind = "millions" | "perShare" | "usdPerShare" | "percent" | "multiple" | "shares" | "number";

export function formatFigure(value: number | null | undefined, kind: FigureKind, decimals?: number): string {
  switch (kind) {
    case "millions":
      return millions(value, decimals ?? 0);
    case "perShare":
      return perShare(value);
    case "usdPerShare":
      return isNumber(value) ? negative(`$${grouped(value, 2)}`, value, 2) : MISSING;
    case "percent":
      return percent(value, decimals ?? 1);
    case "multiple":
      return multiple(value, decimals ?? 1);
    case "shares":
      return shares(value);
    case "number":
      return plain(value, decimals ?? 0);
  }
}

const currencyCodes = new Set(Intl.supportedValuesOf("currency"));
const currencySigns = Object.values(SIGNS);

/**
 * Read the entire entry in the same notation as the tables. A comma is only a
 * thousands separator, never a decimal key. Rates and multiples take no grouping.
 */
export function parseFigure(text: string, kind: FigureKind): number | null {
  let digits = text.trim();
  const accounting = digits.startsWith("(") && digits.endsWith(")");
  const negative = accounting || /^[-−]/.test(digits);
  digits = accounting ? digits.slice(1, -1).trim() : digits.replace(/^[+−-]/, "").trimStart();

  if (kind === "percent") digits = digits.replace(/%$/, "").trimEnd();
  if (kind === "multiple") digits = digits.replace(/[xX×]$/, "").trimEnd();
  if (kind === "millions" || kind === "perShare" || kind === "usdPerShare") {
    const sign = currencySigns.find((prefix) => digits.startsWith(prefix));
    const code = digits.match(/^([A-Z]{3})(?=\s)/)?.[1];
    const prefix = sign ?? (code && currencyCodes.has(code) ? code : undefined);
    if (prefix) {
      if (kind === "usdPerShare" && prefix !== "$" && prefix !== "USD") return null;
      digits = digits.slice(prefix.length).trimStart();
    }
  }

  if (digits.includes(",")) {
    if (kind === "percent" || kind === "multiple" || !/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(digits)) return null;
    digits = digits.replaceAll(",", "");
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(digits)) return null;
  const magnitude = Number(digits);
  if (!Number.isFinite(magnitude)) return null;
  const value = negative ? -magnitude : magnitude;
  return kind === "percent" ? value / 100 : value;
}

/** An untouched rounded display must never replace the underlying value or detach it from shared inputs. */
export function parseFigureEdit(text: string, original: string, kind: FigureKind, value: number | null): number | "unchanged" | "invalid" {
  if (text.trim() === original) return "unchanged";
  const parsed = parseFigure(text, kind);
  if (parsed === null) return "invalid";
  return parsed === value ? "unchanged" : parsed;
}

/** The value as a person would type it into a cell of this kind. */
export function editableText(value: number, kind: FigureKind, decimals?: number): string {
  if (kind === "percent") return (value * 100).toFixed(decimals ?? 1);
  if (kind === "millions" || kind === "number") return value.toFixed(decimals ?? 0);
  if (kind === "perShare" || kind === "usdPerShare") return value.toFixed(2);
  return value.toFixed(decimals ?? 1);
}

/** SEC industry wording in plain words: "Services-General Medical & Surgical Hospitals, NEC" is "General medical and surgical hospitals". */
export function industryName(sicDescription: string): string {
  const cleaned = sicDescription
    .replace(/^(Services|Retail|Wholesale)-/i, "")
    .replace(/,?\s*(NEC|Etc\.?)$/i, "")
    .replace(/\bEquip\b/g, "Equipment")
    .replace(/\bCleang\b/g, "Cleaning")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*$/, "")
    .trim();
  const lower = cleaned.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}
