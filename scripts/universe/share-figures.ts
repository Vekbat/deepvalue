/**
 * Writes src/components/landing/shareFigures.ts: the figures the share image draws, HCA Healthcare on the
 * saved data, as the models give them now. The weekly refresh runs it after the prices, so the image and
 * tests/landing/shareFigures.test.ts follow the new data instead of failing on it.
 *
 *   npx tsx --conditions=react-server scripts/universe/share-figures.ts
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "@/data/model";
import { loadSavedPeers, loadSnapshot } from "@/data/providers/demo";
import { loadWorkspace } from "@/workspace/load";
import { dcfRange, evaluate } from "@/workspace/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { filedPeerFigures, peerFigures } from "@/workspace/peers";
import { compsFor, type PeerData } from "@/workspace/relative";

const OUT = "src/components/landing/shareFigures.ts";
const TICKER = "HCA";

async function main(): Promise<void> {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(TICKER);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  if (!data.quote || data.quote.yearLow == null || data.quote.yearHigh == null) throw new Error(`${TICKER} has no saved price with a 52-week range.`);

  const results = evaluate(adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments), data.quote, data.defaults);
  const range = dcfRange(results.dcf.base);
  const sponsor = results.sponsorPrice.base;
  if (!range || sponsor.atDemandingReturn == null || sponsor.atMinimumReturn == null) throw new Error(`${TICKER}'s models give no DCF range or LBO price.`);

  const saved = await loadSavedPeers();
  const peerData: Record<string, PeerData> = {};
  for (const ticker of data.defaults.peers) {
    const outside = saved.peers[ticker];
    const snapshot = outside ? null : await loadSnapshot(ticker);
    const price = outside ? (outside.quote?.price ?? null) : (snapshot!.quote?.price ?? null);
    const figures = outside ? outside.figures : filedPeerFigures(toHistoricalFinancials(snapshot!.financials), ticker, "LTM", price);
    peerData[ticker] = { ...figures, price, priceSource: price === null ? null : "saved", priceAsOf: null };
  }
  const subject = peerFigures(adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments), TICKER, "LTM", data.quote.price);
  const comps = compsFor(subject, data.defaults, peerData).result.implied.find((entry) => entry.kind === "evEbitda");
  if (comps?.low.perShare == null || comps.high.perShare == null) throw new Error(`${TICKER}'s EV / EBITDA comparables give no range.`);

  const asOf = new Date(`${data.quote.asOf}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const bars = [
    { label: "52-week range", low: Math.round(data.quote.yearLow), high: Math.round(data.quote.yearHigh), context: true },
    { label: "Comparables, EV / EBITDA", low: Math.round(comps.low.perShare), high: Math.round(comps.high.perShare) },
    { label: "Discounted cash flow", low: Math.round(range.low), high: Math.round(range.high) },
    { label: "Leveraged buyout", low: Math.round(sponsor.atDemandingReturn), high: Math.round(sponsor.atMinimumReturn) },
  ];
  const line = (b: (typeof bars)[number]) =>
    `  { label: ${JSON.stringify(b.label)}, low: ${b.low}, high: ${b.high}${"context" in b && b.context ? ", context: true" : ""} },`;
  const text = `/**
 * The figures the share image draws: HCA Healthcare on the saved data (prices of ${asOf}).
 * The image renderer does not run the models, so they are written here, by
 * scripts/universe/share-figures.ts, and tests/landing/shareFigures.test.ts fails when the models no longer give them.
 */

/** Rounded to the dollar: the same bars the app draws. */
export const SHARE_BARS: { label: string; low: number; high: number; context?: boolean }[] = [
${bars.map(line).join("\n")}
];

/** The base-case DCF value per share, shown as the sample of a computed figure. */
export const SHARE_COMPUTED = ${Math.round(results.dcf.base.impliedSharePrice * 100) / 100};
`;
  await writeFile(OUT, text);
  console.log(`Share image figures written for ${TICKER} at prices of ${asOf}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
