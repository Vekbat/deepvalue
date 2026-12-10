import "server-only";
import { toHistoricalFinancials } from "@/data/model";
import { SAVED_MULTIPLES_PRICE_DATE, savedMultiples } from "@/data/reference/peerMultiples";
import { resolveDataSources } from "@/data/sources";
import { hasSnapshot, UNIVERSE, type UniverseEntry } from "@/data/universe";
import { displayName, lensNote, shortReason } from "@/data/universe/directory";
import { adjustedFinancials } from "@/workspace/adjustments";
import { loadWorkspace } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import type { ScreenRow } from "./screen";

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
/** Rounded for the page: the rows are sent to the browser, and a figure is never shown to more places than these. */
const round = (value: number | null, places: number): number | null => (value === null ? null : Number(value.toFixed(places)));
const ratio = (top: number | null | undefined, bottom: number | null | undefined): number | null =>
  finite(top) && finite(bottom) && bottom > 0 ? top / bottom : null;

/** A company that does not open: listed with why, and no figures. */
function closed(entry: UniverseEntry): ScreenRow {
  const reason = entry.state === "pending" ? "Data being prepared" : `Not covered${shortReason(entry) ? `: ${shortReason(entry)}` : ""}`;
  return {
    ticker: entry.ticker,
    name: displayName(entry.name),
    sector: entry.gicsSector?.trim() || "Sector not stated",
    group: entry.group,
    state: "closed",
    note: reason,
    price: null,
    marketCap: null,
    dcf: null,
    gap: null,
    evEbitda: null,
    priceEarnings: null,
    growth: null,
    margin: null,
  };
}

/**
 * Every company in the index as a row of the first page's table, valued on the saved snapshots alone: the table makes
 * no request to the SEC or a price feed. The DCF is each company's base case on its starting assumptions, the same
 * figure its own page opens on; a company valued on a different lens shows no DCF here, because its page does not lead
 * with one.
 */
async function build(): Promise<ScreenRow[]> {
  const saved = resolveDataSources({ DATA_MODE: "demo" });
  const rows: ScreenRow[] = [];
  for (const entry of UNIVERSE.entries) {
    if (!hasSnapshot(entry)) {
      rows.push(closed(entry));
      continue;
    }
    const loaded = await loadWorkspace(entry.ticker, saved);
    if (!loaded.ok) {
      rows.push(closed(entry));
      continue;
    }
    const { company, quote, defaults } = loaded.data;
    const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const lens = entry.state === "covered-different-lens";
    const base = results.dcf.base.impliedSharePrice;
    const dcf = !lens && finite(base) && base > 0 ? base : null;
    const price = quote && finite(quote.price) ? quote.price : null;
    const multiples = savedMultiples(entry.ticker);
    const years = company.annual.incomeStatements;
    const latest = years.at(-1)?.revenue?.value;
    const prior = years.at(-2)?.revenue?.value;
    rows.push({
      ticker: entry.ticker,
      name: displayName(entry.name),
      sector: entry.gicsSector?.trim() || "Sector not stated",
      group: entry.group,
      state: lens ? "lens" : entry.state === "covered-with-review" ? "review" : "open",
      note: lens ? lensNote(entry) : entry.state === "covered-with-review" ? "Default figures under review" : null,
      price,
      marketCap: price !== null && multiples && finite(multiples.dilutedShares) ? Math.round((price * multiples.dilutedShares) / 1e6) * 1e6 : null,
      dcf: round(dcf, 2),
      gap: round(dcf !== null && price !== null && price > 0 ? dcf / price - 1 : null, 4),
      evEbitda: multiples?.multiples.evEbitda ?? null,
      priceEarnings: multiples?.multiples.priceEarnings ?? null,
      growth: round(finite(latest) && finite(prior) && prior > 0 ? latest / prior - 1 : null, 4),
      margin: round(ratio(multiples?.ebitda, multiples?.revenue), 4),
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
