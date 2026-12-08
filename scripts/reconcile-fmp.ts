/**
 * Cross-checks the SEC-derived statements against Financial Modeling Prep for
 * the same fiscal years, and lists every difference above 0.5%.
 *
 *   npm run data:reconcile              the default five companies
 *   npm run data:reconcile -- HCA KO    only these
 *
 * Needs FMP_API_KEY in .env.local. Uses three FMP requests per company.
 * Nothing from FMP is saved; this only prints a comparison.
 */
import { loadSnapshot } from "../src/data/providers/demo";
import type { SourcedValue } from "../src/data/model";

const BASE = "https://financialmodelingprep.com/stable";
const DEFAULT_TICKERS = ["AAPL", "HCA", "WMT", "KO", "CAT", "MSFT"];
const TOLERANCE = 0.005;

type Row = Record<string, unknown> & { date?: string };

async function fmp(path: string, key: string): Promise<Row[]> {
  const response = await fetch(`${BASE}${path}&apikey=${encodeURIComponent(key)}`);
  if (!response.ok) throw new Error(`FMP returned HTTP ${response.status} for ${path.split("?")[0]}`);
  const body = (await response.json()) as unknown;
  if (!Array.isArray(body)) throw new Error(`FMP returned an unexpected response for ${path.split("?")[0]}`);
  return body as Row[];
}

const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const billions = (value: number | null): string => (value === null ? "n/a" : (value / 1e9).toFixed(3));

async function main(): Promise<void> {
  const key = process.env.FMP_API_KEY;
  if (!key) throw new Error("Set FMP_API_KEY in .env.local first.");
  const requested = process.argv.slice(2).map((arg) => arg.toUpperCase());
  const tickers = requested.length > 0 ? requested : DEFAULT_TICKERS;

  let compared = 0;
  const differences: string[] = [];

  for (const ticker of tickers) {
    const { financials } = await loadSnapshot(ticker);
    const [income, balance, cashFlow] = await Promise.all([
      fmp(`/income-statement?symbol=${ticker}&limit=6&period=annual`, key),
      fmp(`/balance-sheet-statement?symbol=${ticker}&limit=6&period=annual`, key),
      fmp(`/cash-flow-statement?symbol=${ticker}&limit=6&period=annual`, key),
    ]);
    const rowFor = (rows: Row[], date: string): Row | undefined =>
      rows.find((row) => typeof row.date === "string" && daysApart(row.date, date) <= 7);

    financials.annual.incomeStatements.forEach((statement, i) => {
      const sheet = financials.annual.balanceSheets[i]!;
      const flows = financials.annual.cashFlowStatements[i]!;
      const fmpIncome = rowFor(income, statement.date);
      const fmpBalance = rowFor(balance, statement.date);
      const fmpCashFlow = rowFor(cashFlow, statement.date);

      const checks: [string, SourcedValue | null, number | null][] = [
        ["Revenue", statement.revenue, number(fmpIncome?.revenue)],
        ["Operating income", statement.operatingIncome, number(fmpIncome?.operatingIncome)],
        ["Net income", statement.netIncome, number(fmpIncome?.netIncome)],
        ["Total debt", sheet.totalDebt, number(fmpBalance?.totalDebt)],
        ["Cash", sheet.cashAndCashEquivalents, number(fmpBalance?.cashAndCashEquivalents)],
        ["Capex", flows.capitalExpenditure, number(fmpCashFlow?.capitalExpenditure)],
      ];

      for (const [label, ours, theirs] of checks) {
        if (ours === null || theirs === null) {
          differences.push(`${ticker} FY${statement.fiscalYear} ${label}: SEC ${billions(ours?.value ?? null)}, FMP ${billions(theirs)} (one side missing)`);
          continue;
        }
        compared += 1;
        const gap = Math.abs(ours.value - theirs) / Math.max(Math.abs(ours.value), Math.abs(theirs), 1);
        if (gap > TOLERANCE) {
          const how = ours.source.kind === "reported" ? ours.source.tag : ours.source.kind === "derived" ? `derived: ${ours.source.formula}` : ours.source.location;
          differences.push(
            `${ticker} FY${statement.fiscalYear} ${label}: SEC ${billions(ours.value)} vs FMP ${billions(theirs)} (${(gap * 100).toFixed(1)}%) [${how}]`,
          );
        }
      }
    });
  }

  console.log(`Compared ${compared} figures across ${tickers.join(", ")}.`);
  console.log(`${differences.length} differ by more than ${TOLERANCE * 100}% or are missing on one side:\n`);
  for (const line of differences) console.log(`  ${line}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
