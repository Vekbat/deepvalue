/**
 * Adds a price, market value and 52-week range to each saved demo company, so
 * demo mode can show them with no key.
 *
 *   npm run demo:quotes
 *
 * Needs FMP_API_KEY in .env.local. Uses one FMP request per company.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DEMO_TICKERS } from "../src/data/demo/companies";
import type { CompanySnapshot } from "../src/data/providers/demo";
import { FmpMarketDataProvider } from "../src/data/providers/fmp";

const DEMO_DIR = fileURLToPath(new URL("../src/data/demo/", import.meta.url));

async function main(): Promise<void> {
  const key = process.env.FMP_API_KEY;
  if (!key) throw new Error("Set FMP_API_KEY in .env.local first.");
  const provider = new FmpMarketDataProvider(key);

  for (const ticker of DEMO_TICKERS) {
    const path = `${DEMO_DIR}${ticker}.json`;
    const snapshot = JSON.parse(await readFile(path, "utf8")) as CompanySnapshot;
    const quote = await provider.getQuote(ticker);
    if (!quote) {
      console.log(`${ticker.padEnd(6)} no quote returned; left as it was`);
      continue;
    }
    await writeFile(path, `${JSON.stringify({ ...snapshot, quote })}\n`);
    console.log(`${ticker.padEnd(6)} ${quote.price.toFixed(2).padStart(9)}  range ${quote.yearLow} to ${quote.yearHigh}  as of ${quote.asOf}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
