/**
 * Checks every captured company against the accuracy gates and flags anything
 * a banker would question, then sets each company's coverage state.
 *
 *   npm run universe:report                  all captured companies
 *   npm run universe:report -- HCA KO        only these
 *   npm run universe:report -- --json PATH   also write the full findings to PATH
 *
 * A company is covered when every gate passes, covered-with-notes when one gate
 * fails for a reason written in the manifest's `note`, and otherwise stays
 * pending with its failures listed. Flags never change a state: they are the
 * list for a person (or an agent) to look into. Reads saved data only.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials, type CompanyFinancials, type SourcedValue } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { assembleWorkspace } from "../../src/workspace/load";
import { evaluate } from "../../src/workspace/model";
import { DEMO_DIR, readManifest, writeManifest, type GateResult, type ManifestEntry } from "./manifest";

const value = (sourced: SourcedValue | null | undefined): number | null => sourced?.value ?? null;
const close = (a: number, b: number, relative: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * relative;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });

/** The gates a covered company must pass. Price and peers are added once those phases have run. */
export function dataGates(company: CompanyFinancials): Record<string, GateResult> {
  const gates: Record<string, GateResult> = {};
  const { annual, quarterly, ltm, filings, warnings } = company;

  // History: three consecutive fiscal years and four consecutive quarters at least.
  const years = annual.incomeStatements.map((s) => s.fiscalYear);
  const consecutive = years.every((y, i) => i === 0 || y === years[i - 1]! + 1);
  const quarterDates = quarterly.incomeStatements.map((s) => s.date);
  const quartersInStep = quarterDates.every((d, i) => {
    if (i === 0) return true;
    const days = (Date.parse(d) - Date.parse(quarterDates[i - 1]!)) / 86_400_000;
    return days >= 77 && days <= 126;
  });
  gates.history =
    years.length >= 3 && consecutive && quarterDates.length >= 4 && quartersInStep
      ? pass
      : fail(`${years.length} fiscal years${consecutive ? "" : " (not consecutive)"}, ${quarterDates.length} quarters${quartersInStep ? "" : " (gaps)"}`);

  // Traceable: every reported number names a filing that exists; every derived one, its formula.
  const statements: object[] = [
    ...annual.incomeStatements, ...annual.balanceSheets, ...annual.cashFlowStatements,
    ...quarterly.incomeStatements, ...quarterly.balanceSheets, ...quarterly.cashFlowStatements,
    ...(ltm.incomeStatement ? [ltm.incomeStatement] : []), ...(ltm.balanceSheet ? [ltm.balanceSheet] : []), ...(ltm.cashFlowStatement ? [ltm.cashFlowStatement] : []),
  ];
  const untraced: string[] = [];
  for (const statement of statements) {
    for (const [line, entry] of Object.entries(statement)) {
      if (entry === null || typeof entry !== "object") continue;
      const sourced = entry as SourcedValue;
      if (!Number.isFinite(sourced.value)) untraced.push(`${line} not a number`);
      else if (sourced.source.kind === "reported" && !filings[sourced.source.filing]) untraced.push(`${line} names a missing filing`);
      else if (sourced.source.kind === "derived" && !(sourced.source.formula?.length > 5)) untraced.push(`${line} has no formula`);
    }
  }
  gates.traceable = untraced.length === 0 ? pass : fail(untraced.slice(0, 3).join("; "));

  // Balance: assets equal liabilities plus equity, temporary equity included, in every year the company
  // printed a balance sheet for; the mapping's own checks passed. A spin-off's or new listing's first
  // 10-K prints two balance sheets and three years of everything else, so a year with neither total
  // assets nor a liabilities total is not counted; at least two years must be.
  const presented = annual.balanceSheets.filter(
    (sheet) => value(sheet.totalAssets) !== null && (value(sheet.totalLiabilities) !== null || value(sheet.totalCurrentLiabilities) !== null),
  );
  const unbalanced = presented.filter((sheet) => {
    const assets = value(sheet.totalAssets)!;
    const liabilities = value(sheet.totalLiabilities);
    const equity = value(sheet.totalStockholdersEquity);
    if (liabilities === null || equity === null) return true;
    return !close(assets, liabilities + equity + (value(sheet.minorityInterest) ?? 0) + (value(sheet.temporaryEquity) ?? 0), 0.005);
  });
  const mappingFailures = warnings.filter((w) => w.code === "balance-sheet-does-not-balance" || w.code === "cash-flow-does-not-sum");
  const tooFew = presented.length < 2 ? [`${presented.length} balance sheets`] : [];
  gates.balance =
    unbalanced.length === 0 && mappingFailures.length === 0 && tooFew.length === 0
      ? pass
      : fail([...tooFew, ...unbalanced.map((s) => `FY${s.fiscalYear} does not balance`), ...mappingFailures.map((w) => `${w.period ?? ""} ${w.code}`)].join("; "));

  // Key lines in the latest year and the last twelve months.
  const latestIncome = annual.incomeStatements.at(-1);
  const latestBalance = annual.balanceSheets.at(-1);
  const missing: string[] = [];
  for (const [label, income] of [["FY", latestIncome], ["LTM", ltm.incomeStatement]] as const) {
    if (!income) { missing.push(`${label} income statement`); continue; }
    if (!(value(income.revenue)! > 0)) missing.push(`${label} revenue`);
    if (value(income.operatingIncome) === null) missing.push(`${label} operating income`);
    if (value(income.netIncome) === null) missing.push(`${label} net income`);
    if (!(value(income.weightedAverageSharesOutDiluted)! > 0)) missing.push(`${label} diluted shares`);
  }
  if (!latestBalance || value(latestBalance.cashAndCashEquivalents) === null) missing.push("cash");
  if (!latestBalance || value(latestBalance.totalDebt) === null) missing.push("total debt");
  if (warnings.some((w) => w.code === "long-term-debt-missing")) missing.push("long-term debt (only short-term found)");
  gates.keyLines = missing.length === 0 ? pass : fail(`missing: ${missing.join(", ")}`);

  // Shares in whole shares. The mapping tests each period's diluted count against net income ÷ EPS (or the
  // EPS numerator the company tags) and, failing that, against the shares on the cover page; a count off by
  // a thousand or a million, or agreeing with nothing, is reported as share-count-inconsistent.
  const badShares = warnings.filter((w) => w.code === "share-count-inconsistent").map((w) => w.period ?? "");
  gates.shares = badShares.length === 0 ? pass : fail(`diluted shares agree neither with net income ÷ EPS nor with the cover page: ${badShares.slice(0, 3).join(", ")}`);
  return gates;
}

/** What a banker would question, from the statements alone. */
export function dataFlags(company: CompanyFinancials): string[] {
  const flags: string[] = [];
  const latest = company.annual.incomeStatements.at(-1);
  const prior = company.annual.incomeStatements.at(-2);
  const cash = company.annual.cashFlowStatements.at(-1);
  const balance = company.annual.balanceSheets.at(-1);
  const revenue = value(latest?.revenue);
  const operating = value(latest?.operatingIncome);
  const da = value(cash?.depreciationAndAmortization) ?? value(latest?.depreciationAndAmortization);
  if (company.currency !== "USD") flags.push(`reports in ${company.currency}`);
  if (revenue && revenue > 0) {
    const ebitda = (operating ?? 0) + (da ?? 0);
    const margin = ebitda / revenue;
    if (margin < -0.2 || margin > 0.7) flags.push(`EBITDA margin ${pct(margin)}`);
    if (da === null) flags.push("no D&A found");
    const capex = value(cash?.capitalExpenditure);
    if (capex !== null && Math.abs(capex) / revenue > 0.35) flags.push(`capex ${pct(Math.abs(capex) / revenue)} of revenue`);
    const priorRevenue = value(prior?.revenue);
    if (priorRevenue && priorRevenue > 0) {
      const growth = revenue / priorRevenue - 1;
      if (growth > 1 || growth < -0.5) flags.push(`revenue growth ${pct(growth)}`);
    }
    const debt = value(balance?.totalDebt) ?? 0;
    const cashOnHand = (value(balance?.cashAndCashEquivalents) ?? 0) + (value(balance?.shortTermInvestments) ?? 0);
    if (ebitda > 0 && (debt - cashOnHand) / ebitda > 7) flags.push(`net debt ${((debt - cashOnHand) / ebitda).toFixed(1)}x EBITDA`);
    if (ebitda <= 0) flags.push("EBITDA not positive");
  }
  const pretax = value(latest?.incomeBeforeTax);
  const tax = value(latest?.incomeTaxExpense);
  if (pretax !== null && tax !== null && pretax > 0) {
    const rate = tax / pretax;
    if (rate < -0.05 || rate > 0.45) flags.push(`tax rate ${pct(rate)}`);
  }
  if (latest && Date.now() - Date.parse(latest.date) > 548 * 86_400_000) flags.push(`latest fiscal year ends ${latest.date}`);
  for (const w of company.warnings) {
    if (["quarters-do-not-sum", "ltm-mixes-bases", "share-count-rescaled", "operating-income-derived"].includes(w.code)) flags.push(`${w.code}${w.period ? ` (${w.period})` : ""}`);
  }
  return [...new Set(flags)];
}

/** Runs the default models: the DCF must compute, and the LBO solve or say why it cannot. */
async function modelChecks(snapshot: CompanySnapshot): Promise<{ gate: GateResult; flags: string[] }> {
  const flags: string[] = [];
  try {
    const data = await assembleWorkspace(snapshot.financials, snapshot.quote, {
      financials: "saved",
      prices: "saved",
      demoFinancials: true,
      demoPrices: true,
    });
    const financials = toHistoricalFinancials(snapshot.financials);
    const results = evaluate(financials, snapshot.quote, data.defaults);
    const dcf = results.dcf.base;
    if (!Number.isFinite(dcf.enterpriseValue) || !Number.isFinite(dcf.impliedSharePrice)) {
      return { gate: fail(`DCF does not compute: ${dcf.errors.join("; ") || "not a number"}`), flags };
    }
    const wacc = dcf.wacc.wacc;
    if (wacc < 0.05 || wacc > 0.14) flags.push(`WACC ${pct(wacc)}`);
    const tvShare = dcf.terminalValue.tvAsPctOfEV;
    if (tvShare > 0.95 || tvShare < 0) flags.push(`terminal value ${pct(tvShare)} of EV`);
    if (dcf.impliedSharePrice <= 0) flags.push(`DCF value per share ${dcf.impliedSharePrice.toFixed(2)}`);
    const price = snapshot.quote?.price;
    if (price && dcf.impliedSharePrice > 0) {
      const ratio = dcf.impliedSharePrice / price;
      if (ratio < 0.2 || ratio > 5) flags.push(`DCF ${ratio.toFixed(2)}x the share price`);
    }
    const lbo = results.lbo.base;
    if (!lbo.ok) flags.push(`LBO: ${lbo.error.slice(0, 80)}`);
    return { gate: pass, flags };
  } catch (error) {
    return { gate: fail(`model error: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`), flags };
  }
}

export interface Finding {
  ticker: string;
  name: string;
  group: string | null;
  failures: Record<string, string>;
  flags: string[];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonAt = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
  const named = new Set(args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json").map((a) => a.toUpperCase()));
  const manifest = await readManifest();
  const findings: Finding[] = [];
  const gateFailures = new Map<string, number>();
  const flagCounts = new Map<string, number>();

  for (const entry of manifest.entries as ManifestEntry[]) {
    if (entry.state === "not-covered" || !entry.capturedAt && !entry.featured) continue;
    if (named.size > 0 && !named.has(entry.ticker)) continue;
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${entry.ticker}.json`, "utf8")) as CompanySnapshot;
    const gates = dataGates(snapshot.financials);
    const flags = dataFlags(snapshot.financials);
    const model = await modelChecks(snapshot);
    gates.models = model.gate;
    flags.push(...model.flags);
    gates.price = snapshot.quote ? pass : fail("no saved price");
    entry.gates = gates;
    entry.flags = flags;

    const failures = Object.fromEntries(Object.entries(gates).filter(([, g]) => !g.pass).map(([k, g]) => [k, (g as { detail: string }).detail]));
    const failed = Object.keys(failures);
    // Price and peers are filled in by later phases; until then they do not hold a company back from review.
    const dataFailed = failed.filter((k) => k !== "price");
    if (dataFailed.length === 0) entry.state = failed.length === 0 ? "covered" : "pending";
    else if (dataFailed.length === 1 && entry.note) entry.state = "covered-with-notes";
    else entry.state = "pending";
    if (entry.featured && entry.state === "pending" && dataFailed.length === 0) entry.state = "covered";

    for (const k of failed) gateFailures.set(k, (gateFailures.get(k) ?? 0) + 1);
    for (const f of flags) {
      const kind = f.replace(/\(.*?\)/g, "").replace(/(?<![a-z])-?\d[\d.,]*%?x?/g, "#").replace(/\s+/g, " ").trim();
      flagCounts.set(kind, (flagCounts.get(kind) ?? 0) + 1);
    }
    if (failed.length || flags.length) findings.push({ ticker: entry.ticker, name: entry.name, group: entry.group, failures, flags });
  }

  await writeManifest(manifest);
  const checked = manifest.entries.filter((e) => e.gates).length;
  console.log(`${checked} companies checked; states: ${JSON.stringify(manifest.entries.reduce<Record<string, number>>((a, e) => ((a[e.state] = (a[e.state] ?? 0) + 1), a), {}))}`);
  console.log("\nGate failures:");
  for (const [k, n] of [...gateFailures].sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(10)} ${n}`);
  console.log("\nFlags:");
  for (const [k, n] of [...flagCounts].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
  console.log("\nCompanies failing a data gate:");
  for (const f of findings) {
    const data = Object.entries(f.failures).filter(([k]) => k !== "price");
    if (data.length) console.log(`  ${f.ticker.padEnd(6)} ${data.map(([k, d]) => `${k}: ${d}`).join(" | ")}`);
  }
  if (jsonAt) await writeFile(jsonAt, `${JSON.stringify(findings, null, 1)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exit(1);
  });
}
