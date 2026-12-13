import "server-only";
import { companyKind } from "@/data/kinds";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { SAVED_MULTIPLES_PRICE_DATE, savedMultiples } from "@/data/reference/peerMultiples";
import { resolveDataSources } from "@/data/sources";
import { hasSnapshot, UNIVERSE, type UniverseEntry } from "@/data/universe";
import { displayName, lensNote, shortReason } from "@/data/universe/directory";
import { adjustedFinancials } from "@/workspace/adjustments";
import { loadCompany } from "@/workspace/load";
import { kindPeerFigures } from "@/data/reference/kindPeerFigures";
import { headlineOn } from "@/workspace/headlineBand";
import { peerFigures } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";
import { evaluate } from "@/workspace/model";
import type { ScreenRow } from "./screen";
import { latestSector, type SectorBlock } from "@/data/sector";
import { specFor } from "@/workspace/kinds";
import type { ValuationRange } from "@/engines/football/engine";

/** Keep the same labels for a peer headline and its matching per-share bar in every model. */
const methods: Record<string, string> = {
  "P/E": "Peer P/E",
  "EV/EBITDA": "Peer EV / EBITDA",
  "P/TBV": "Peer P/TBV",
  "P/FFO": "Peer P/FFO",
  "P/AFFO": "Peer P/AFFO",
  "Sum of the parts": "SOTP",
  "Partial sum": "Partial SOTP",
};

const rangeLabels: Record<string, string> = {
  priceEarnings: methods["P/E"],
  evToEbitda: methods["EV/EBITDA"],
  priceToTangibleBook: methods["P/TBV"],
  priceToFfo: methods["P/FFO"],
  priceToAffo: methods["P/AFFO"],
  sumOfParts: methods["Sum of the parts"],
  nav: "NAV",
  excessReturn: "Excess return",
  dividendDiscount: "Dividend discount",
  priceToFre: "Peer P/FRE",
  priceToNav: "Peer P/NAV",
  priceToBook: "Peer P/B",
  priceToBookExAoci: "Peer P/B ex-AOCI",
};

/** Only the workspace's actual central values. Market ranges, sample deals and indicative comparisons
 * never supply an additional method. The headline itself is carried separately, even if unavailable. */
function additionalMethods(ranges: ValuationRange[], headline: string): ScreenRow["methods"] {
  return ranges.flatMap(({ id, method, label, mid, basis, illustrative }) => {
    const name = rangeLabels[id] ?? label;
    if (name === headline || method === "market" || illustrative || !finite(mid)) return [];
    return [{ label: name, value: Number(mid.toFixed(2)), basis: `${label} · ${basis}` }];
  });
}

/** Common shares outstanding at the latest period a kind's lines give. */
function latestSharesOf(block: SectorBlock): number | null {
  const latest = latestSector(block as Parameters<typeof latestSector>[0]);
  const shares = (latest as { sharesOutstanding?: { value: number } | null } | null)?.sharesOutstanding?.value;
  return typeof shares === "number" ? shares : null;
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
/** Rounded for the page: the rows are sent to the browser, and a figure is never shown to more places than these. */
const round = (value: number | null, places: number): number | null => (value === null ? null : Number(value.toFixed(places)));
const ratio = (top: number | null | undefined, bottom: number | null | undefined): number | null =>
  finite(top) && finite(bottom) && bottom > 0 ? top / bottom : null;

export function offHigh(price: number | null, yearHigh: number | null | undefined): number | null {
  const relative = ratio(price, yearHigh);
  return relative === null ? null : relative - 1;
}

export function netDebtToEbitda(claims: number | null | undefined, ebitda: number | null | undefined): number | null {
  return ratio(claims, ebitda);
}

/**
 * An operating company's return on equity: net income over the last twelve months (the fiscal year's where there is no
 * twelve months' statement) over its latest common equity, shareholders' equity less preferred stock, the book its P/B
 * is measured on. Null where either is missing or equity is not positive.
 */
export function returnOnEquity(company: CompanyFinancials): number | null {
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const equity = sheet?.totalStockholdersEquity?.value;
  const common = finite(equity) ? equity - (sheet?.preferredStock?.value ?? 0) : null;
  return ratio(income?.netIncome?.value, common);
}

/** A company that does not open: listed with why, and no figures. */
function closed(entry: UniverseEntry): ScreenRow {
  const reason = entry.state === "pending" ? "Data being prepared" : `Not covered${shortReason(entry) ? `: ${shortReason(entry)}` : ""}`;
  return {
    ticker: entry.ticker,
    name: displayName(entry.name),
    sector: entry.gicsSector?.trim() || "Sector not stated",
    group: entry.group,
    kind: companyKind(entry),
    featured: entry.featured === true,
    state: "closed",
    note: reason,
    price: null,
    marketCap: null,
    offHigh: null,
    netDebtToEbitda: null,
    value: null,
    method: null,
    gap: null,
    evEbitda: null,
    priceEarnings: null,
    growth: null,
    margin: null,
    priceToBook: null,
    dividendYield: null,
    returnOnEquity: null,
  };
}

/**
 * Every company in the index as a row of the first page's table, valued on the saved snapshots alone: the table makes
 * no request to the SEC or a price feed. The value is each company's headline on its starting assumptions: for an
 * operating company the same DCF or comparable multiple its own page opens on; for a bank, insurer, REIT or sum-of-the-parts company its
 * kind's headline, with the method named. P/B and the dividend yield of an operating company are the saved ones
 * (peer-multiples.json); a kind's come from its spec's share figures.
 */
async function build(): Promise<ScreenRow[]> {
  const saved = resolveDataSources({ DATA_MODE: "demo" });
  const rows: ScreenRow[] = [];
  for (const entry of UNIVERSE.entries) {
    if (!hasSnapshot(entry)) {
      rows.push(closed(entry));
      continue;
    }
    const loaded = await loadCompany(entry.ticker, saved);
    if (!loaded.ok) {
      rows.push(closed(entry));
      continue;
    }
    // A bank, insurer, REIT or sum-of-the-parts company: its kind's headline value, by its own method. It has no
    // EV / EBITDA, revenue growth or EBITDA margin here: its kind is not valued on them.
    if (loaded.kind !== "operating") {
      const { company, quote, context, defaults } = loaded.data;
      const spec = specFor(loaded.kind);
      const results = spec.evaluate(company, quote, defaults.settings, context);
      const headline = spec.headline(results);
      const short = headline.short ?? headline.method;
      const method = methods[short] ?? short;
      const indicative = headline.method.includes("indicative");
      const value = headline.perShare;
      const price = quote && finite(quote.price) ? quote.price : null;
      const shares = company.sector ? latestSharesOf(company.sector) : null;
      const share = spec.shareFigures(company, results, quote);
      const pe = share.priceEarnings ?? kindPeerFigures([entry.ticker])[entry.ticker]?.figures.priceEarnings;
      rows.push({
        ticker: entry.ticker,
        name: displayName(entry.name),
        sector: entry.gicsSector?.trim() || "Sector not stated",
        group: entry.group,
        kind: loaded.kind,
        featured: entry.featured === true,
        state: entry.state === "covered-with-review" ? "review" : "open",
        note: entry.review ?? (indicative ? headline.method : entry.state === "covered-with-review" ? "Default figures under review" : null),
        price,
        offHigh: round(offHigh(price, quote?.yearHigh), 4),
        netDebtToEbitda: null,
        marketCap: price !== null && finite(shares) ? Math.round((price * shares) / 1e6) * 1e6 : null,
        value: round(finite(value) && value > 0 ? value : null, 2),
        method,
        methods: additionalMethods(spec.footballRows(results, context, quote), method),
        gap: round(finite(value) && value > 0 && price !== null && price > 0 ? value / price - 1 : null, 8),
        evEbitda: null,
        priceEarnings: finite(pe) ? pe : null,
        growth: null,
        margin: null,
        priceToBook: finite(share.priceToBook) ? round(share.priceToBook, 2) : null,
        dividendYield: finite(share.dividendYield) ? round(share.dividendYield, 4) : null,
        returnOnEquity: finite(share.returnOnEquity) ? round(share.returnOnEquity, 4) : null,
      });
      continue;
    }
    const { company, quote, defaults } = loaded.data;
    const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const withheld = loaded.data.lens?.withheld;
    const lens = entry.state === "covered-different-lens";
    const price = quote && finite(quote.price) ? quote.price : null;
    const subject = peerFigures(financials, entry.name, "LTM", price);
    const comps = compsFor(subject, defaults, loaded.data.peerSeed ?? {});
    const { headline } = headlineOn(loaded.data.lens, { financials, results, comps, subject, price, investmentsAsCash: defaults.investmentsAsCash });
    const value = finite(headline.value) && headline.value > 0 ? headline.value : null;
    const multiples = savedMultiples(entry.ticker);
    const years = company.annual.incomeStatements;
    const latest = years.at(-1)?.revenue?.value;
    const prior = years.at(-2)?.revenue?.value;
    rows.push({
      ticker: entry.ticker,
      name: displayName(entry.name),
      sector: entry.gicsSector?.trim() || "Sector not stated",
      group: entry.group,
      kind: "operating",
      featured: entry.featured === true,
      state: withheld || entry.review || entry.state === "covered-with-review" ? "review" : lens ? "lens" : "open",
      note: withheld ? "Valuation withheld. " + withheld : lens ? [lensNote(entry), entry.review].filter(Boolean).join(" ") : entry.state === "covered-with-review" ? "Default figures under review" : null,
      price,
      offHigh: round(offHigh(price, quote?.yearHigh), 4),
      netDebtToEbitda: round(netDebtToEbitda(multiples?.netDebtAndOtherClaims, multiples?.ebitda), 2),
      withheld: !!withheld,
      marketCap: price !== null && multiples && finite(multiples.dilutedShares) ? Math.round((price * multiples.dilutedShares) / 1e6) * 1e6 : null,
      value: round(value, 2),
      valuation: {
        dcf: !withheld && results.dcf.base.projectedFinancials.length ? round(headline.dcf, 2) : null,
        evEbitda: withheld ? null : round(comps.result.implied.find((r) => r.kind === "evEbitda")?.mid.perShare ?? null, 2),
        priceEarnings: withheld ? null : round(comps.result.implied.find((r) => r.kind === "priceEarnings")?.mid.perShare ?? null, 2),
        review: withheld ?? entry.review ?? null,
      },
      method: headline.lead === "comps" ? (headline.multiple === "priceEarnings" ? methods["P/E"] : methods["EV/EBITDA"]) : headline.lead === "dcf" ? "DCF" : null,
      gap: round(value !== null && price !== null && price > 0 ? value / price - 1 : null, 8),
      evEbitda: withheld ? null : multiples?.multiples.evEbitda ?? null,
      priceEarnings: withheld ? null : multiples?.multiples.priceEarnings ?? null,
      growth: round(finite(latest) && finite(prior) && prior > 0 ? latest / prior - 1 : null, 4),
      margin: withheld ? null : round(ratio(multiples?.ebitda, multiples?.revenue), 4),
      priceToBook: multiples?.multiples.priceToBook ?? null,
      dividendYield: multiples?.multiples.dividendYield ?? null,
      returnOnEquity: round(returnOnEquity(company), 4),
    });
  }
  return rows;
}

/** The day the saved prices are from, where every company shares one; null where they differ. */
export async function screenPriceDate(): Promise<string | null> {
  return SAVED_MULTIPLES_PRICE_DATE;
}

let screen: Promise<ScreenRow[]> | null = null;

/** Every company's row, valued once per server process (once per build where the page is static). */
export function screenRows(): Promise<ScreenRow[]> {
  screen ??= build().catch((error: unknown) => {
    screen = null;
    throw error;
  });
  return screen;
}
