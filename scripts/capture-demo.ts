/**
 * Saves a snapshot of each demo company's financials from SEC EDGAR into
 * src/data/demo/, so the app can run with no keys and no network.
 *
 *   npm run demo:capture            all demo companies
 *   npm run demo:capture -- HCA KO  only these
 *
 * Needs SEC_CONTACT_EMAIL in .env.local. Prices are added by a separate step,
 * because they come from a different source.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DEMO_TICKERS } from "../src/data/demo/companies";
import type { CompanyFinancials } from "../src/data/model";
import { EdgarClient } from "../src/data/providers/edgar/client";
import { EdgarProvider } from "../src/data/providers/edgar/provider";

const DEMO_DIR = fileURLToPath(new URL("../src/data/demo/", import.meta.url));
const billions = (value: number | null | undefined): string =>
  value === null || value === undefined ? "    n/a" : (value / 1e9).toFixed(1).padStart(7);

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");

  const requested = process.argv.slice(2).map((arg) => arg.toUpperCase());
  const tickers = requested.length > 0 ? requested : [...DEMO_TICKERS];
  const provider = new EdgarProvider(new EdgarClient({ contactEmail }));
  await mkdir(DEMO_DIR, { recursive: true });

  console.log("ticker  FY    revenue  op.inc  net inc    debt   LTM rev  qtrs  warnings");
  const allWarnings: string[] = [];

  for (const ticker of tickers) {
    let financials: CompanyFinancials;
    try {
      financials = await provider.getFinancials(ticker);
    } catch (error) {
      console.log(`${ticker.padEnd(6)}  FAILED: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    // Keep the quote already saved for this company, if there is one.
    const path = `${DEMO_DIR}${ticker}.json`;
    let quote: unknown = null;
    try {
      quote = (JSON.parse(await readFile(path, "utf8")) as { quote?: unknown }).quote ?? null;
    } catch {
      // No snapshot yet.
    }
    await writeFile(path, `${JSON.stringify({ financials, quote })}\n`);

    const income = financials.annual.incomeStatements.at(-1);
    const balance = financials.annual.balanceSheets.at(-1);
    const real = financials.warnings.filter((warning) => warning.severity === "warning");
    console.log(
      [
        ticker.padEnd(6),
        String(income?.fiscalYear ?? "").padEnd(4),
        billions(income?.revenue?.value),
        billions(income?.operatingIncome?.value),
        billions(income?.netIncome?.value),
        billions(balance?.totalDebt?.value),
        billions(financials.ltm.incomeStatement?.revenue?.value),
        String(financials.quarterly.incomeStatements.length).padStart(4),
        String(real.length).padStart(4),
      ].join("  "),
    );
    for (const warning of financials.warnings) {
      allWarnings.push(`${ticker} [${warning.severity}] ${warning.period ?? ""} ${warning.message}`);
    }
  }

  console.log(`\n${allWarnings.length} data warnings:`);
  for (const line of allWarnings) console.log(`  ${line}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
