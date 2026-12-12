/**
 * Restore the November 17 earnings release at the December 8 close, without
 * reaching into the December 9 10-Q. Applies only to this saved July vintage.
 * https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/0001045810-26-000088-index.htm
 * https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import type { SourcedValue } from "../../src/data/model";
import { DEMO_DIR } from "./manifest";

const end = "2026-10-25";
const million = 1e6;
const derived = (amount: number, formula: string): SourcedValue => ({
  value: amount, source: { kind: "derived", formula },
});

export function interim(s: CompanySnapshot): CompanySnapshot {
  const f = s.financials;
  const fy = f.annual.incomeStatements.at(-1);
  if (f.identity.ticker !== "NVDA" || f.currency !== "USD" || s.quote?.asOf !== "2026-12-08" ||
      f.ltm.incomeStatement?.date !== "2026-07-26" || fy?.date !== "2026-01-25" ||
      fy.revenue?.value !== 215938e6 || f.filings.some(x => x.filed > "2026-12-08")) {
    throw new Error("This roll-forward requires the original July NVDA snapshot and the December 8 close.");
  }
  const filing = f.filings.push({ form: "8-K", filed: "2026-11-17", accession: "0001045810-26-000088" }) - 1;
  function reported(label: string, amount: number, instant = false, scale = million): SourcedValue {
    return { value: amount * scale, source: { kind: "reported", taxonomy: "filing", tag: label, filing, end,
      ...(!instant && { start: "2026-07-27" }), note: "Exhibit 99.1, unaudited condensed consolidated financial statements" } };
  }
  // Omitted lines on the condensed statements remain unavailable.
  function empty<T extends object>(template: T): T {
    const cleared = Object.fromEntries(Object.keys(template).map(k => [k, null]));
    return { ...cleared, date: end, fiscalYear: 2027, period: "Q3" } as unknown as T;
  }
  const q = f.quarterly;
  const income = empty(q.incomeStatements.at(-1)!);
  const cash = empty(q.cashFlowStatements.at(-1)!);
  const bs = empty(q.balanceSheets.at(-1)!);
  income.revenue = reported("Revenue", 115844);
  income.costOfRevenue = reported("Cost of revenue", 29168);
  income.grossProfit = reported("Gross profit", 86676);
  income.researchAndDevelopmentExpenses = reported("Research and development", 7454);
  income.sellingGeneralAndAdministrativeExpenses = reported("Sales, general and administrative", 1702);
  income.operatingExpenses = reported("Total operating expenses", 9156);
  income.operatingIncome = reported("Operating income", 77520);
  income.incomeBeforeTax = reported("Income before income tax", 79017);
  income.incomeTaxExpense = reported("Income tax expense", 13730);
  income.netIncome = cash.netIncome = reported("Net income", 65287);
  income.weightedAverageSharesOut = reported("Weighted average shares, basic", 24106);
  income.weightedAverageSharesOutDiluted = reported("Weighted average shares, diluted", 24186);
  income.eps = reported("Net income per share, basic", 2.71, false, 1);
  income.epsDiluted = reported("Net income per share, diluted", 2.70, false, 1);
  income.depreciationAndAmortization = cash.depreciationAndAmortization = reported("Depreciation and amortization", 1254);
  income.ebitda = derived(77520e6 + 1254e6, "Operating income + depreciation and amortization");
  cash.stockBasedCompensation = reported("Stock-based compensation expense", 2088);
  cash.operatingCashFlow = reported("Net cash provided by operating activities", 48253);
  cash.capitalExpenditure = reported("Purchases related to property and equipment and intangible assets", -4422);
  cash.acquisitionsNet = reported("Acquisitions, net of cash acquired and other", -2718);
  cash.investingCashFlow = reported("Net cash used in investing activities", -10739);
  cash.debtRepayment = reported("Repayment of debt", -1000);
  cash.commonStockRepurchased = reported("Payments related to repurchases of common stock", -22122);
  cash.dividendsPaid = reported("Dividends paid", -6026);
  cash.financingCashFlow = reported("Net cash used in financing activities", -30868);
  cash.netChangeInCash = reported("Change in cash and cash equivalents", 6646);
  cash.freeCashFlow = derived(48253e6 - 4422e6, "Operating cash flow less purchases of property, equipment and intangibles");
  const balance = (name: string, value: number) => reported(name, value, true);
  bs.cashAndCashEquivalents = balance("Cash and cash equivalents", 29089);
  bs.shortTermInvestments = derived((24423+44219)*million, "8-K Exhibit 99.1, marketable debt ($24,423m) plus marketable equity ($44,219m)");
  bs.accountsReceivable = balance("Accounts receivable, net", 81033);
  bs.inventory = balance("Inventories", 39724);
  bs.otherCurrentAssets = balance("Prepaid expenses and other current assets", 3506);
  bs.totalCurrentAssets = balance("Total current assets", 221994);
  bs.propertyPlantEquipmentNet = balance("Property and equipment, net", 19227);
  bs.goodwill = balance("Goodwill", 26451);
  bs.intangibleAssets = balance("Intangible assets, net", 4056);
  bs.nonMarketableSecurities = balance("Non-marketable securities", 65528);
  bs.otherNonCurrentAssets = derived((6383+11383+17166)*million, "Operating lease assets + deferred tax assets + other assets, 8-K Exhibit 99.1");
  bs.totalAssets = balance("Total assets", 372188);
  bs.totalNonCurrentAssets = derived(372188e6-221994e6, "Total assets less current assets");
  bs.accountsPayable = balance("Accounts payable", 21074);
  bs.otherCurrentLiabilities = balance("Accrued and other current liabilities", 33287);
  bs.shortTermDebt = balance("Short-term debt", 0);
  bs.totalCurrentLiabilities = balance("Total current liabilities", 54361);
  bs.longTermDebt = balance("Long-term debt", 32371);
  bs.otherNonCurrentLiabilities = derived((5777+13013)*million, "Long-term operating lease liabilities plus other long-term liabilities");
  bs.totalLiabilities = balance("Total liabilities", 105522);
  bs.totalNonCurrentLiabilities = derived(105522e6-54361e6, "Total liabilities less current liabilities");
  bs.totalStockholdersEquity = balance("Shareholders’ equity", 266666);
  bs.totalDebt = derived(32371e6, "Short-term plus long-term debt");
  bs.netDebt = derived(32371e6-29089e6, "Total debt less cash and cash equivalents");
  q.incomeStatements.push(income);
  q.cashFlowStatements.push(cash);
  q.balanceSheets.push(bs);
  for (const series of [q.incomeStatements, q.cashFlowStatements, q.balanceSheets]) {
    if (series.length !== 9) throw Error("Expected eight historical quarters before appending Q3.");
    series.shift();
  }
  // Start with flows computed from the four non-overlapping 13-week quarters.
  function rolling<T extends { date: string; period: string }>(arr: T[]): T {
    const periods = arr.slice(-4);
    if (periods.map(x => x.date).join() !== "2026-01-25,2026-04-26,2026-07-26,2026-10-25") throw Error("Quarter mismatch");
    const r = empty(periods.at(-1)!);
    r.period = "LTM";
    for (const k of Object.keys(r)) {
      if (["date","period","fiscalYear","eps","epsDiluted","weightedAverageSharesOut","weightedAverageSharesOutDiluted"].includes(k)) continue;
      const amounts = periods.map(p => (p[k as keyof T] as SourcedValue | null)?.value);
      if (amounts.every(n => typeof n === "number")) Object.assign(r, { [k]: derived(amounts.reduce((a,b) => a+b,0), "Sum of the four fiscal quarters through October 25, 2026 including Q3 FY27 from 8-K 0001045810-26-000088, Exhibit 99.1") });
    }
    return r;
  }
  // Prefer the published nine-month columns when separately rounded quarters differ.
  const trailing = rolling(q.incomeStatements);
  function roll(annual: SourcedValue | null | undefined, current: number, prior: number, line: string) {
    if (!annual) throw Error("Missing annual " + line);
    return derived(annual.value + (current-prior)*million, `FY26 ${line} (${annual.value/million}m) + 9M FY27 (${current}m) − 9M FY26 (${prior}m), 8-K 0001045810-26-000088 Exhibit 99.1. Published YTD takes precedence over individually rounded quarters.`);
  }
  trailing.revenue = roll(fy.revenue,293681,147811,"revenue");
  trailing.costOfRevenue = roll(fy.costOfRevenue,73705,45441,"cost of revenue");
  trailing.grossProfit = roll(fy.grossProfit,219976,102370,"gross profit");
  trailing.researchAndDevelopmentExpenses = roll(fy.researchAndDevelopmentExpenses,20829,12985,"R&D");
  trailing.sellingGeneralAndAdministrativeExpenses = roll(fy.sellingGeneralAndAdministrativeExpenses,4356,3297,"SG&A");
  trailing.operatingExpenses = roll(fy.operatingExpenses,25185,16282,"operating expenses");
  trailing.operatingIncome = roll(fy.operatingIncome,194791,86088,"operating income");
  trailing.incomeBeforeTax = roll(fy.incomeBeforeTax,220427,91052,"pretax income");
  trailing.incomeTaxExpense = roll(fy.incomeTaxExpense,37130,13945,"tax");
  trailing.netIncome = roll(fy.netIncome,183297,77107,"net income");
  trailing.depreciationAndAmortization = roll(fy.depreciationAndAmortization,3378,2031,"D&A");
  trailing.ebitda = derived(trailing.operatingIncome.value + trailing.depreciationAndAmortization.value, "LTM operating profit + D&A");
  // Each 9M average covers exactly 39 weeks of a 52-week fiscal year.
  trailing.weightedAverageSharesOut = derived((24359 + .75*(24194-24378))*million, "FY26 weighted shares + 39/52 × change in nine-month basic shares per Exhibit 99.1");
  trailing.weightedAverageSharesOutDiluted = derived((24514 + .75*(24287-24542))*million, "FY26 weighted shares + 39/52 × change in nine-month diluted shares per Exhibit 99.1. Approximate count, no new spot disclosure.");
  const flows = rolling(q.cashFlowStatements);
  const annualCash = f.annual.cashFlowStatements.at(-1)!;
  flows.operatingCashFlow = roll(annualCash.operatingCashFlow,122675,66530,"cash from operations");
  flows.investingCashFlow = roll(annualCash.investingCashFlow,-45864,-21367,"investing cash flow");
  flows.financingCashFlow = roll(annualCash.financingCashFlow,-58327,-42266,"financing cash flow");
  flows.netChangeInCash = roll(annualCash.netChangeInCash,18484,2897,"change in cash");
  flows.netIncome = trailing.netIncome;
  flows.depreciationAndAmortization = trailing.depreciationAndAmortization;
  flows.stockBasedCompensation = roll(annualCash.stockBasedCompensation,6042,4753,"stock compensation");
  flows.capitalExpenditure = roll(annualCash.capitalExpenditure,-8856,-4758,"investment in equipment and intangibles");
  flows.freeCashFlow = derived(flows.operatingCashFlow.value + flows.capitalExpenditure.value,"LTM operating cash less purchases of property, equipment and intangibles");
  if (trailing.revenue?.value !== 361808e6 || flows.operatingCashFlow?.value !== 158863e6 || flows.capitalExpenditure?.value !== -10140e6) throw Error("Annual plus YTD less prior YTD cross-check failed");
  f.source.latestFiledPeriod = end;
  f.ltm = { incomeStatement: trailing, balanceSheet: { ...bs, period: "LTM" }, cashFlowStatement: flows };
  f.warnings.push({ code: "interim-earnings", severity: "info", message: "Q3 FY27 comes from the November 17 earnings release. EPS share averages proxy for unavailable spot dilution. Condensed statements omit some detail, including interest. Review non-marketable investments separately from liquidity." });
  return s;
}

async function main() {
  const path = DEMO_DIR + "NVDA.json";
  const snapshot = interim(JSON.parse(await readFile(path, "utf8")));
  await writeFile(path, JSON.stringify(snapshot) + "\n");
}
if (fileURLToPath(import.meta.url) === process.argv[1]) void main();
