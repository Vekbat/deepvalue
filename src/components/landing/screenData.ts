import "server-only";
import { filingHold, publishedRow } from "@/data/universe/filingHolds";
import { carriedRow } from "@/data/universe/carried";
import { screenModelPrice } from "@/terminal/modelPrice";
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
import { operatingBookAndYield, peerFigures, tradingMetrics } from "@/workspace/peers";
import { tradingMultiples } from "@/engines/comps/engine";
import { reitScreenFigures } from "@/workspace/kinds/reit";
import { compsFor } from "@/workspace/relative";
import { evaluate } from "@/workspace/model";
import type { ScreenRow } from "./screen";
import { latestSector, type SectorBlock } from "@/data/sector";
import { specFor } from "@/workspace/kinds";

const capitalised = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** Common shares outstanding at the latest period a kind's lines give. */
function latestSharesOf(block: SectorBlock): number | null {
  const latest = latestSector(block as Parameters<typeof latestSector>[0]);
  const shares = (latest as { sharesOutstanding?: { value: number } | null } | null)?.sharesOutstanding?.value;
  return typeof shares === "number" ? shares : null;
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const ratio = (top: number | null | undefined, bottom: number | null | undefined): number | null =>
  finite(top) && finite(bottom) && bottom > 0 ? top / bottom : null;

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
    state: "closed",
    note: reason,
    price: null,
    marketCap: null,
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
 * kind's headline, with the method named. Preserve precision for filtering, sorting, API requests and exports.
 * Only the presentation layer rounds. Operating P/B and dividend yield follow the saved peer generator's basis.
 */
async function build(): Promise<ScreenRow[]> {
  const saved = resolveDataSources({ DATA_MODE: "demo" });
  const rows: ScreenRow[] = [];
  for (const entry of UNIVERSE.entries) {
    if (!hasSnapshot(entry)) {
      rows.push(closed(entry));
      continue;
    }
    // The model on its own inputs. A filing hold is applied to the published rows (screenRows), never to the model.
    const loaded = await loadCompany(entry.ticker, saved, { holds: false });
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
      const value = screenModelPrice(headline.perShare);
      const price = quote && finite(quote.price) ? quote.price : null;
      const shares = company.sector ? latestSharesOf(company.sector) : null;
      const share = spec.shareFigures(company, results, quote);
      // A missing REIT P/E cannot fall back to the REIT model's P/FFO or to peer data.
      const reit = loaded.kind === "reit" ? reitScreenFigures(company, results) : null;
      const pe = reit ? reit.priceEarnings : share.priceEarnings ?? kindPeerFigures([entry.ticker])[entry.ticker]?.figures.priceEarnings;
      rows.push({
        ticker: entry.ticker,
        name: displayName(entry.name),
        sector: entry.gicsSector?.trim() || "Sector not stated",
        group: entry.group,
        kind: loaded.kind,
        state: entry.state === "covered-with-review" ? "review" : "open",
        note: entry.state === "covered-with-review" ? "Default figures under review" : null,
        price,
        marketCap: price !== null && finite(shares) ? price * shares : null,
        value: finite(value) && value > 0 ? value : null,
        // A spec's method may be written to run on in a sentence ("excess return on tangible book"); here it stands alone.
        method: capitalised(headline.short ?? headline.method),
        gap: finite(value) && value > 0 && price !== null && price > 0 ? value / price - 1 : null,
        evEbitda: null,
        priceEarnings: finite(pe) ? pe : null,
        ...(reit && { priceToFfo: reit.priceToFfo, ffoPeriodEnd: reit.ffoPeriodEnd }),
        growth: null,
        margin: null,
        priceToBook: finite(share.priceToBook) ? share.priceToBook : null,
        dividendYield: finite(share.dividendYield) ? share.dividendYield : null,
        returnOnEquity: finite(share.returnOnEquity) ? share.returnOnEquity : null,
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
    const dcf = screenModelPrice(headline.dcf);
    const selected = headline.lead === "dcf" ? dcf : headline.value;
    const value = finite(selected) && selected > 0 ? selected : null;
    const multiples = savedMultiples(entry.ticker);
    const metrics = multiples ? tradingMetrics(multiples, price) : null;
    const trading = metrics && !withheld && !multiples?.exclusion ? tradingMultiples(metrics) : null;
    const years = company.annual.incomeStatements;
    const latest = years.at(-1)?.revenue?.value;
    const prior = years.at(-2)?.revenue?.value;
    rows.push({
      ticker: entry.ticker,
      name: displayName(entry.name),
      sector: entry.gicsSector?.trim() || "Sector not stated",
      group: entry.group,
      kind: "operating",
      state: withheld || entry.review || entry.state === "covered-with-review" ? "review" : lens ? "lens" : "open",
      note: withheld ? "Valuation withheld. " + withheld : lens ? [lensNote(entry), entry.review].filter(Boolean).join(" ") : entry.state === "covered-with-review" ? "Default figures under review" : null,
      price,
      marketCap: metrics?.marketValue ?? null,
      value,
      valuation: {
        dcf: !withheld && results.dcf.base.projectedFinancials.length ? dcf : null,
        evEbitda: withheld ? null : comps.result.implied.find((r) => r.kind === "evEbitda")?.mid.perShare ?? null,
        priceEarnings: withheld ? null : comps.result.implied.find((r) => r.kind === "priceEarnings")?.mid.perShare ?? null,
        review: withheld ?? entry.review ?? null,
      },
      method: headline.lead === "comps" ? (headline.multiple === "priceEarnings" ? "Peer P/E" : "Peer EV / EBITDA") : headline.lead === "dcf" ? "DCF" : null,
      gap: value !== null && price !== null && price > 0 ? value / price - 1 : null,
      evEbitda: trading?.evEbitda ?? null,
      priceEarnings: trading?.priceEarnings ?? null,
      growth: finite(latest) && finite(prior) && prior > 0 ? (latest - prior) / prior : null,
      margin: trading ? ratio(multiples?.ebitda, multiples?.revenue) : null,
      ...operatingBookAndYield(company, price),
      returnOnEquity: returnOnEquity(company),
    });
  }
  return rows;
}

/** The day the saved prices are from, where every company shares one; null where they differ. */
export async function screenPriceDate(): Promise<string | null> {
  return SAVED_MULTIPLES_PRICE_DATE;
}

let screen: Promise<ScreenRow[]> | null = null;

/**
 * Every company's row as its model values it, before any filing hold, valued once per server process. Only the
 * refresh's offline reconciliation and attribution read these: a withheld issuer's model values are never published.
 */
export function modelRows(): Promise<ScreenRow[]> {
  screen ??= build().catch((error: unknown) => {
    screen = null;
    throw error;
  });
  return screen;
}

/**
 * Every company's published row (once per build where the page is static). An issuer with an unresolved SEC filing
 * shows no current valuation: its row carries the cited hold note with the values last published
 * (src/data/universe/filingHolds.ts). A carried issuer shows exactly the row its last good release published, flagged
 * and dated (src/data/universe/carried.ts).
 */
let published: Promise<ScreenRow[]> | null = null;
export function screenRows(): Promise<ScreenRow[]> {
  published ??= modelRows().then((rows) => Promise.all(rows.map(async (row) => {
    const hold = filingHold(row.ticker);
    return (await carriedRow<ScreenRow>(hold)) ?? publishedRow(row, hold);
  }))).catch((error: unknown) => {
    published = null;
    throw error;
  });
  return published;
}
