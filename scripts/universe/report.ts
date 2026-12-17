/**
 * Checks every captured company against the accuracy gates and flags anything
 * a banker would question, then sets each company's coverage state.
 *
 *   npm run universe:report                  all captured companies
 *   npm run universe:report -- HCA KO        only these
 *   npm run universe:report -- --json PATH   also write the full findings to PATH
 *   npm run universe:report -- --values PATH also write each company's state and default value to PATH
 *   npm run universe:report -- --no-write    change nothing saved (with --values: what the saved data gives now)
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
import { adjustedFinancials } from "../../src/workspace/adjustments";
import { assembleWorkspace } from "../../src/workspace/load";
import { evaluate, type DcfSettings } from "../../src/workspace/model";
import { claimsAhead, peerFigures } from "../../src/workspace/peers";
import { basisIssue } from "../../src/data/universe/eligibility";
import { advisoryOnly, dcfGapDriver, differentLens, ltmBasisChecks, startingValueChecks } from "../../src/data/universe/checks";
import { dataGates, inputChecks, outputChecks, reviewReason, type CheckFailure } from "./gates";
import { DEMO_DIR, readManifest, writeManifest, type GateResult, type ManifestEntry } from "./manifest";
import { kindDataGates } from "./kindGates";
import { kindModel, sectorKindOf } from "./kindModel";
import { extremeReason, headlineOf, knifeEdge, knifeEdgeReason, type Headline, type KnifeEdge } from "./stability";
import { recordedTerminalLead, terminalRule, type CompanyLens } from "../../src/workspace/lens";
import type { CompanyValue } from "./refreshLib";

export { dataGates, inputChecks, outputChecks };

const value = (sourced: SourcedValue | null | undefined): number | null => sourced?.value ?? null;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const pass: GateResult = { pass: true };
const fail = (detail: string): GateResult => ({ pass: false, detail });

/** What a banker would question, from the statements alone. */
export function dataFlags(company: CompanyFinancials, asOf?: string): string[] {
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
    const ebitda = operating !== null && da !== null ? operating + da : null;
    const margin = ebitda === null ? null : ebitda / revenue;
    if (margin !== null && (margin < -0.2 || margin > 0.7)) flags.push(`EBITDA margin ${pct(margin)}`);
    if (da === null) flags.push("no D&A found");
    const capex = value(cash?.capitalExpenditure);
    if (capex !== null && Math.abs(capex) / revenue > 0.35) flags.push(`capex ${pct(Math.abs(capex) / revenue)} of revenue`);
    const priorRevenue = value(prior?.revenue);
    if (priorRevenue && priorRevenue > 0) {
      const growth = revenue / priorRevenue - 1;
      if (growth > 1 || growth < -0.5) flags.push(`revenue growth ${pct(growth)}`);
    }
    const debt = value(balance?.totalDebt);
    const cashBalance = value(balance?.cashAndCashEquivalents);
    const investments = value(balance?.shortTermInvestments);
    const cashOnHand = cashBalance !== null && investments !== null ? cashBalance + investments : null;
    if (ebitda !== null && ebitda > 0 && debt !== null && cashOnHand !== null && (debt - cashOnHand) / ebitda > 7) flags.push(`net debt ${((debt - cashOnHand) / ebitda).toFixed(1)}x EBITDA`);
    if (ebitda !== null && ebitda <= 0) flags.push("EBITDA not positive");
  }
  const pretax = value(latest?.incomeBeforeTax);
  const tax = value(latest?.incomeTaxExpense);
  if (pretax !== null && tax !== null && pretax > 0) {
    const rate = tax / pretax;
    if (rate < -0.05 || rate > 0.45) flags.push(`tax rate ${pct(rate)}`);
  }
  if (latest && asOf && Date.parse(asOf) - Date.parse(latest.date) > 548 * 86_400_000) flags.push(`latest fiscal year ends ${latest.date}`);
  for (const w of company.warnings) {
    if (["quarters-do-not-sum", "ltm-mixes-bases", "share-count-rescaled", "operating-income-derived"].includes(w.code)) flags.push(`${w.code}${w.period ? ` (${w.period})` : ""}`);
  }
  return [...new Set(flags)];
}

/** How far the equity bridge's deductions may exceed net debt and the claims on the balance sheet before it is flagged. */
export const BRIDGE_TOLERANCE = 0.25;

/**
 * The equity bridge check: what the DCF takes off enterprise value to reach equity value, against net debt plus
 * the minorities' book value, preferred stock, the pension deficit and lease liabilities, all in $ millions. A
 * bridge that takes off more than a quarter beyond those has a claim valued out of all proportion (minorities at
 * a P/E of hundreds, Live Nation's 92bn against 6bn). Null when it passes.
 */
export function bridgeFlag(enterpriseValue: number, equityValue: number, settings: DcfSettings, investmentsAsCash: boolean, minorityBook: number): string | null {
  if (!Number.isFinite(enterpriseValue) || !Number.isFinite(equityValue)) return null;
  const deductions = enterpriseValue - equityValue;
  const netDebt = settings.netDebt - (investmentsAsCash ? settings.otherAdjustments : 0);
  const expected = netDebt + Math.max(minorityBook, 0) + settings.preferredEquity + Math.max(settings.pensionDeficit, 0) + Math.max(settings.leaseLiabilities, 0);
  if (deductions - expected <= BRIDGE_TOLERANCE * Math.abs(expected)) return null;
  const m = (x: number): string => `${Math.round(x).toLocaleString("en-US")}m`;
  return `equity bridge deducts ${m(deductions)} against ${m(expected)} of net debt, minority book, preferred, pension and leases`;
}

/** Runs the default models: the DCF must compute, and the LBO solve or say why it cannot. Then the output checks. */
async function modelChecks(
  snapshot: CompanySnapshot,
): Promise<{ gate: GateResult; flags: string[]; output: CheckFailure[]; statements: CheckFailure[]; value?: number; dcfGap?: string | null; terminalShare?: number | null }> {
  const flags: string[] = [];
  try {
    const data = await assembleWorkspace(snapshot.financials, snapshot.quote, {
      financials: "saved",
      prices: "saved",
      demoFinancials: true,
      demoPrices: true,
    });
    // The app evaluates on adjusted EBITDA (one-offs out), so the checks do too.
    const filed = toHistoricalFinancials(snapshot.financials);
    const financials = adjustedFinancials(filed, data.defaults.ebitdaAdjustments);
    const results = evaluate(financials, snapshot.quote, data.defaults);
    const dcf = results.dcf.base;
    if (!Number.isFinite(dcf.enterpriseValue) || !Number.isFinite(dcf.impliedSharePrice)) {
      return { gate: fail(`DCF does not compute: ${dcf.errors.join("; ") || "not a number"}`), flags, output: [], statements: [] };
    }
    const wacc = dcf.wacc.wacc;
    if (wacc < 0.05 || wacc > 0.14) flags.push(`WACC ${pct(wacc)}`);
    const tvShare = dcf.terminalValue.tvAsPctOfEV;
    if (tvShare > 0.95 || tvShare < 0) flags.push(`terminal value ${pct(tvShare)} of EV`);
    if (dcf.impliedSharePrice <= 0) flags.push(`DCF value per share ${dcf.impliedSharePrice.toFixed(2)}`);
    const sheet = filed.ltm.balanceSheet ?? filed.annual.balanceSheets.at(-1);
    const bridge = bridgeFlag(dcf.enterpriseValue, dcf.equityValue, data.defaults.dcf, data.defaults.investmentsAsCash, (sheet?.minorityInterest ?? 0) / 1e6);
    if (bridge) flags.push(bridge);
    const price = snapshot.quote?.price;
    if (price && dcf.impliedSharePrice > 0) {
      const ratio = dcf.impliedSharePrice / price;
      if (ratio < 0.2 || ratio > 5) flags.push(`DCF ${ratio.toFixed(2)}x the share price`);
    }
    const lbo = results.lbo.base;
    if (!lbo.ok) flags.push(`LBO: ${lbo.error.slice(0, 80)}`);
    // The market's EV ÷ EBITDA as the Overview states it: price × diluted shares plus every claim ahead of the equity.
    const subject = peerFigures(financials, snapshot.financials.identity.name, "LTM", price ?? null);
    const claims = claimsAhead(subject, data.defaults.investmentsAsCash);
    const evToEbitda =
      price && subject.dilutedShares && claims !== null && subject.ebitda !== null && subject.ebitda > 0
        ? (price * subject.dilutedShares + claims) / subject.ebitda
        : null;
    const acquisitionSinceYearEnd = snapshot.financials.warnings.some((w) => w.code === "acquisition-since-year-end");
    const output = outputChecks({ results, quote: snapshot.quote, evToEbitda, acquisitionSinceYearEnd });
    // The DCF's largest driver, for a headline it leads outside half to twice the price.
    const dcfGap = dcfGapDriver({ results, quote: snapshot.quote, evToEbitda, acquisitionSinceYearEnd })?.text ?? null;
    // A starting value the history could not set with confidence (an upside one-off in the starting margin).
    const statements = startingValueChecks(data.fieldNotes);
    return { gate: pass, flags, output, statements, value: dcf.impliedSharePrice, dcfGap, terminalShare: Number.isFinite(tvShare) ? tvShare : null };
  } catch (error) {
    return { gate: fail(`model error: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`), flags, output: [], statements: [] };
  }
}

/** The checks that read the statements rather than the models. */
const INPUT_CODES = new Set<string>(["ltmBasis", "lineAboveRevenue", "lineJump", "minorityShare", "operatingIncome", "capexAndDa", "capexBelowDepreciation", "marginSpike"]);

export interface Finding {
  ticker: string;
  name: string;
  group: string | null;
  failures: Record<string, string>;
  flags: string[];
  /** The input and output checks failed, each with its reason: the company is covered-with-review. */
  review?: CheckFailure[];
  /** Why the company is valued on a different lens, for a covered-different-lens company. */
  lens?: string;
  /** The headline the page leads with, for an open operating company. */
  headline?: Headline & { price: number | null };
  /** The stability check's largest move over 15%, when there is one. */
  knifeEdge?: KnifeEdge;
  /** The headline outside a third to three times the price: its driver, in one line. */
  extreme?: string;
}

/**
 * The lens as this run has just set the company's state: the app reads the last report's, which may differ. A review
 * that is the stability or extremes check's alone leaves the lead method as it is.
 */
const lensFor =
  (entry: ManifestEntry) =>
  (base: CompanyLens | undefined): CompanyLens | undefined => {
    if (!base) return base;
    const kindKnown = base.utility || base.managedCare || Boolean(base.captiveFinance);
    return {
      ...base,
      review: entry.review ?? null,
      reviewKeepsLead: entry.reviewKeepsLead === true,
      differentLens: entry.state === "covered-different-lens" && !kindKnown ? (entry.lens ?? entry.reason ?? entry.note ?? null) : null,
      terminalComps: entry.terminalComps === true,
    };
  };

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonAt = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
  const valuesAt = args.includes("--values") ? args[args.indexOf("--values") + 1] : null;
  const noWrite = args.includes("--no-write");
  const named = new Set(args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json" && args[i - 1] !== "--values").map((a) => a.toUpperCase()));
  const values: Record<string, CompanyValue> = {};
  const failedData = (gates: Record<string, GateResult>): string[] => Object.entries(gates).filter(([k, g]) => !g.pass && k !== "price").map(([k]) => k);
  const manifest = await readManifest();
  const findings: Finding[] = [];
  const gateFailures = new Map<string, number>();
  const flagCounts = new Map<string, number>();

  for (const entry of manifest.entries as ManifestEntry[]) {
    if (entry.state === "not-covered" || !entry.capturedAt && !entry.featured) continue;
    if (named.size > 0 && !named.has(entry.ticker)) continue;
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${entry.ticker}.json`, "utf8")) as CompanySnapshot;
    // With --no-write, the state recorded is the one saved: the report's verdict on it is not kept.
    const savedState = entry.state;
    // A bank, insurer, REIT or sum-of-the-parts company: its kind's gates and its kind's model (workspace/kinds).
    const sectorKind = sectorKindOf(snapshot);
    if (sectorKind) {
      const gates = kindDataGates(sectorKind, snapshot.financials);
      const flags: string[] = [];
      let checks: { code: string; reason: string }[] = [];
      let headline: { perShare: number | null; method: string } = { perShare: null, method: sectorKind };
      try {
        const model = await kindModel(sectorKind, snapshot);
        headline = model.headline;
        const partial = sectorKind === "parts" && model.headline.short === "Partial sum" && model.headline.perShare === null;
        gates.models = partial || (model.headline.perShare !== null && Number.isFinite(model.headline.perShare)) ? pass : fail(`${model.headline.method} gives no value per share`);
        checks = model.checks.filter((check) => !check.ok).map((check) => ({ code: check.id, reason: check.message }));
        if (partial) checks.unshift({ code: "partial", reason: "Material segments are excluded. The subtotal cannot be compared with the full share price." });
      } catch (error) {
        gates.models = fail(`model error: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`);
      }
      gates.price = snapshot.quote ? pass : fail("no saved price");
      entry.gates = gates;
      entry.flags = flags;
      const failures = Object.fromEntries(Object.entries(gates).filter(([, g]) => !g.pass).map(([k, g]) => [k, (g as { detail: string }).detail]));
      const dataFailed = Object.keys(failures).filter((k) => k !== "price");
      entry.state = dataFailed.length === 0 ? (Object.keys(failures).length === 0 ? "covered" : "pending") : dataFailed.length === 1 && entry.note ? "covered-with-notes" : "pending";
      delete entry.review;
      delete entry.lens;
      delete entry.terminalComps;
      if ((entry.state === "covered" || entry.state === "covered-with-notes") && checks.length > 0) {
        entry.state = "covered-with-review";
        entry.review = reviewReason(checks)!;
      }
      values[entry.ticker] = { state: noWrite ? savedState : entry.state, value: headline.perShare, method: headline.method, price: snapshot.quote?.price ?? null, failedGates: failedData(gates) };
      for (const k of Object.keys(failures)) gateFailures.set(k, (gateFailures.get(k) ?? 0) + 1);
      if (Object.keys(failures).length || checks.length) findings.push({ ticker: entry.ticker, name: entry.name, group: entry.group, failures, flags, ...(checks.length ? { review: checks as CheckFailure[] } : {}) });
      continue;
    }
    const gates = dataGates(snapshot.financials);
    const flags = dataFlags(snapshot.financials, snapshot.quote?.asOf);
    const model = await modelChecks(snapshot);
    // The terminal-value rule's lead at this release, from the one the last release recorded (lens.ts, terminalRule):
    // above 90% the comparables lead, below 88% the DCF, and in between the recorded lead stands. It reads the model's
    // own terminal share, as the refresh's comparison of model methods does, so a withheld company's is kept current. A
    // DCF that gives no finite terminal share drops it. What is recorded is settled with the headline below.
    const priorTerminalComps = entry.terminalComps === true;
    if (terminalRule(model.terminalShare ?? null, priorTerminalComps)) entry.terminalComps = true;
    else delete entry.terminalComps;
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
    // The statements' own checks, then the default answer's. An open company that fails one stays open, under
    // review, with the reason in one line naming the driver. A regulated utility, a managed care insurer or a captive
    // finance industrial is on a different lens for good: its state says so whatever its DCF does, and a fault in its
    // statements is still stated.
    const hold = basisIssue(snapshot.financials, snapshot.quote?.asOf);
    const basis = hold ? [{ code: "ltmBasis" as const, reason: hold }] : ltmBasisChecks(snapshot.financials);
    const checks = [...basis, ...inputChecks(snapshot.financials), ...model.statements, ...model.output];
    const lens = entry.lensOverride ?? differentLens(entry);
    const open = entry.state === "covered" || entry.state === "covered-with-notes";
    const statementFaults = checks.filter((c) => INPUT_CODES.has(c.code) && c.code !== "capexAndDa");
    delete entry.review;
    delete entry.lens;
    delete entry.reviewKeepsLead;
    if (open && lens) {
      entry.state = "covered-different-lens";
      entry.lens = lens;
      const review = reviewReason(statementFaults);
      if (review) entry.review = review;
    } else if (open && checks.length > 0) {
      entry.state = "covered-with-review";
      entry.review = reviewReason(checks)!;
      if (advisoryOnly(checks)) entry.reviewKeepsLead = true;
    }

    // The headline the page leads with: how far a classification threshold or the charges added back move it (a
    // knife-edge), and its distance from the price (stability.ts). Either puts an open company under review with the
    // figure named; the lead method stays the one the figures give. A company on a different lens keeps its lens, and
    // both are listed in the findings.
    let headline: Finding["headline"];
    let edge: KnifeEdge | null = null;
    let extreme: string | null = null;
    if (entry.state.startsWith("covered") && model.gate.pass) {
      let lensNow = lensFor(entry);
      let base = await headlineOf(snapshot, lensNow);
      // The release records the lead it publishes (recordedTerminalLead). Where the rule had the comparables lead but
      // their value is not meaningful and the DCF or nothing leads, it records the DCF, and reads the headline again on
      // that record: the page and the Terminal read the record, so all three give the same headline.
      if (entry.terminalComps && !recordedTerminalLead(model.terminalShare ?? null, priorTerminalComps, base.lead)) {
        delete entry.terminalComps;
        lensNow = lensFor(entry);
        base = await headlineOf(snapshot, lensNow);
      }
      headline = { ...base, price: snapshot.quote?.price ?? null };
      edge = await knifeEdge(snapshot, base, lensNow);
      const dcfReason = model.output.find((check) => check.code === "dcfToPrice")?.reason ?? null;
      extreme = extremeReason(base, snapshot.quote?.price ?? null, dcfReason, model.dcfGap ?? null);
      // The comparables' value not meaningful is said in the review line, with what leads instead.
      const notMeaningful = base.notMeaningful && !entry.review?.includes(base.notMeaningful) ? [base.notMeaningful] : [];
      const reasons = [...notMeaningful, ...(edge ? [knifeEdgeReason(edge)] : []), ...(extreme && !entry.review?.includes(extreme) ? [extreme] : [])];
      if (reasons.length > 0 && (entry.state === "covered" || entry.state === "covered-with-notes")) {
        entry.state = "covered-with-review";
        entry.review = reasons.join(" ");
        entry.reviewKeepsLead = true;
      } else if (reasons.length > 0 && entry.state === "covered-different-lens") {
        entry.review = [entry.review, ...reasons].filter(Boolean).join(" ");
        entry.reviewKeepsLead = true;
      } else if (reasons.length > 0 && entry.state === "covered-with-review") {
        entry.review = `${entry.review} ${reasons.join(" ")}`;
      }
    }

    // A company with no published headline this release (not covered, or no model) records no lead.
    if (!headline) delete entry.terminalComps;
    values[entry.ticker] = { state: noWrite ? savedState : entry.state, value: headline ? headline.value : (model.value ?? null), method: headline ? String(headline.lead) : "DCF", price: snapshot.quote?.price ?? null, failedGates: failedData(gates) };
    for (const k of failed) gateFailures.set(k, (gateFailures.get(k) ?? 0) + 1);
    for (const f of flags) {
      const kind = f.replace(/\(.*?\)/g, "").replace(/(?<![a-z])-?\d[\d.,]*%?x?/g, "#").replace(/\s+/g, " ").trim();
      flagCounts.set(kind, (flagCounts.get(kind) ?? 0) + 1);
    }
    if (failed.length || flags.length || checks.length || entry.lens || edge || extreme || headline) {
      findings.push({
        ticker: entry.ticker,
        name: entry.name,
        group: entry.group,
        failures,
        flags,
        ...(checks.length ? { review: checks } : {}),
        ...(entry.lens ? { lens: entry.lens } : {}),
        ...(headline ? { headline } : {}),
        ...(edge ? { knifeEdge: edge } : {}),
        ...(extreme ? { extreme } : {}),
      });
    }
  }

  if (!noWrite) await writeManifest(manifest);
  if (valuesAt) await writeFile(valuesAt, `${JSON.stringify(values, null, 1)}\n`);
  const checked = manifest.entries.filter((e) => e.gates).length;
  console.log(`${checked} companies checked; states: ${JSON.stringify(manifest.entries.reduce<Record<string, number>>((a, e) => ((a[e.state] = (a[e.state] ?? 0) + 1), a), {}))}`);
  console.log("\nGate failures:");
  for (const [k, n] of [...gateFailures].sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(10)} ${n}`);
  console.log("\nFlags:");
  for (const [k, n] of [...flagCounts].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
  const reviewed = findings.filter((f) => f.review);
  const byCode = new Map<string, number>();
  for (const f of reviewed) for (const r of f.review!) byCode.set(r.code, (byCode.get(r.code) ?? 0) + 1);
  console.log(`\nChecks: ${reviewed.length} companies fail one (${[...byCode].map(([k, n]) => `${k} ${n}`).join(", ")})`);
  const state = (t: string): string => manifest.entries.find((e) => e.ticker === t)?.state ?? "";
  const underReview = reviewed.filter((f) => state(f.ticker) === "covered-with-review");
  const dcfOnly = underReview.filter((f) => f.review![0]!.code === "dcfToPrice" && !f.review![0]!.driver);
  console.log(`Under review: ${underReview.length}; the first reason names a driver for ${underReview.length - dcfOnly.length}, only "DCF outside range" for ${dcfOnly.length}`);
  const drivers = new Map<string, number>();
  for (const f of underReview) {
    const first = f.review![0]!;
    const key = first.code === "dcfToPrice" ? `dcfToPrice: ${first.driver ?? "no driver"}` : first.code;
    drivers.set(key, (drivers.get(key) ?? 0) + 1);
  }
  for (const [k, n] of [...drivers].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
  console.log("\nInput checks (the statements):");
  for (const f of reviewed) {
    const input = f.review!.filter((r) => INPUT_CODES.has(r.code));
    if (input.length) console.log(`  ${f.ticker.padEnd(6)} ${state(f.ticker).padEnd(22)} ${input.map((r) => `${r.code}: ${r.reason}`).join(" | ")}`);
  }
  console.log("\nUnder review:");
  for (const f of underReview) console.log(`  ${f.ticker.padEnd(6)} ${f.review!.map((r) => r.code).join(", ")}: ${f.review![0]!.reason}`);
  const lensed = findings.filter((f) => f.lens);
  console.log(`\nOn a different lens: ${lensed.length}`);
  for (const f of lensed) console.log(`  ${f.ticker.padEnd(6)} ${f.lens}${f.review?.length ? ` [checks: ${f.review.map((r) => r.code).join(", ")}]` : ""}`);
  const edges = findings.filter((f) => f.knifeEdge);
  console.log(`\nKnife-edges: ${edges.length}`);
  for (const f of edges) console.log(`  ${f.ticker.padEnd(6)} ${state(f.ticker).padEnd(22)} ${knifeEdgeReason(f.knifeEdge!)}`);
  const extremes = findings.filter((f) => f.extreme);
  console.log(`\nHeadlines outside a third to three times the price: ${extremes.length}`);
  for (const f of extremes) console.log(`  ${f.ticker.padEnd(6)} ${state(f.ticker).padEnd(22)} ${f.extreme}`);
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
