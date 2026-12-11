/**
 * Prints the default models' key inputs and outputs for a list of companies, for review.
 *   npx tsx --conditions=react-server scripts/universe/models.ts --out FILE TICKER ...
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { adjustedFinancials } from "../../src/workspace/adjustments";
import { assembleWorkspace } from "../../src/workspace/load";
import { headlineLens } from "../../src/workspace/lens";
import { evaluate } from "../../src/workspace/model";
import { captiveContextFrom, captiveFiguresFor, captiveParts, utilityContextFrom, utilityDividendDiscount, utilityFiguresFor, type LensWacc } from "../../src/workspace/kinds/operating";
import { DEMO_DIR } from "./manifest";
import { kindModel, sectorKindOf } from "./kindModel";

const r = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const out = args[args.indexOf("--out") + 1]!;
  const tickers = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
  const rows: unknown[] = [];
  for (const ticker of tickers) {
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot;
    // A bank, insurer, REIT or sum-of-the-parts company: its kind's defaults, results, headline and checks in full.
    const sectorKind = sectorKindOf(snapshot);
    if (sectorKind) {
      const model = await kindModel(sectorKind, snapshot);
      rows.push({
        ticker,
        name: snapshot.financials.identity.name,
        kind: sectorKind,
        group: model.data.context.group,
        price: snapshot.quote?.price,
        headline: model.headline,
        reference: { ...model.data.context.reference, peerFigures: undefined },
        settings: model.data.defaults.settings,
        notes: model.data.defaults.notes,
        results: model.results,
        checks: model.checks,
      });
      continue;
    }
    const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
    // On adjusted EBITDA (one-offs out), as the app evaluates.
    const results = evaluate(adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments), snapshot.quote, data.defaults);
    const dcf = results.dcf.base;
    const h = results.dcfHistoricals;
    const p = dcf.projectedFinancials;
    const m = (x: number) => r(x / 1, 0);
    rows.push({
      ticker,
      name: snapshot.financials.identity.name,
      price: snapshot.quote?.price,
      historicals_millions: { years: h.years, revenue: h.revenue.map(m), ebitda: h.ebitda.map(m), capex: h.capex.map(m), da: h.da.map(m), netDebt: m(h.netDebt), dilutedShares: r(h.dilutedShares, 1) },
      projection: p.map((y) => ({ year: y.year, revenue: m(y.revenue), ebitda: m(y.ebitda), capex: m(y.capex), ufcf: m(y.ufcf) })),
      wacc: r(dcf.wacc.wacc * 100, 2),
      costOfEquity: r(dcf.wacc.costOfEquity * 100, 2),
      debtWeight: r(dcf.wacc.debtWeightUsed * 100, 1),
      terminalGrowth: r((data.defaults.dcf.terminalGrowthRate ?? 0) * 100, 2),
      terminalShareOfEV: r(dcf.terminalValue.tvAsPctOfEV * 100, 1),
      impliedExitMultiple: r(dcf.terminalValue.impliedExitMultipleFromPerpetuit, 1),
      bridge_millions: {
        netDebt: m(data.defaults.dcf.netDebt - (data.defaults.investmentsAsCash ? data.defaults.dcf.otherAdjustments : 0)),
        minorityClaim: m(data.defaults.dcf.minorityInterest),
        preferred: m(data.defaults.dcf.preferredEquity),
        pension: m(data.defaults.dcf.pensionDeficit),
        equityInvestments: m(data.defaults.dcf.equityInvestments),
        // A consolidated captive's finance arm at its price to book (its EBITDA is out of the projection).
        ...(results.financeArm ? { financeArm: m(results.financeArm.value), financeArmMultiple: results.financeArm.multiple } : {}),
      },
      preTaxCostOfDebt: r(data.defaults.dcf.preTaxCostOfDebt * 100, 2),
      enterpriseValue: m(dcf.enterpriseValue),
      equityValue: m(dcf.equityValue),
      valuePerShare: r(dcf.impliedSharePrice, 2),
      impliedGrowth: r((dcf.reverseDCF.impliedRevenueCAGR ?? Number.NaN) * 100, 1),
      impliedEbitdaMargin: r((dcf.reverseDCF.impliedEbitdaMargin ?? Number.NaN) * 100, 1),
      lboIrr: results.lbo.base.ok ? r((results.lbo.base.output.returns.grossIrr ?? Number.NaN) * 100, 1) : null,
      lboNote: results.lbo.base.ok ? null : results.lbo.base.error.slice(0, 80),
      headline: data.lens ? headlineLens(data.lens, { ltmEbitda: h.ltmEbitda ?? h.ebitda.at(-1) ?? null, terminalShare: dcf.terminalValue.tvAsPctOfEV }).lead : "dcf",
      warnings: [...dcf.warnings, ...results.dataWarnings].slice(0, 6),
      notes: data.notes.slice(0, 4),
      ...lensCrossCheck(ticker, snapshot, data, adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments), dcf.wacc),
    });
  }
  await writeFile(out, JSON.stringify(rows, null, 1));
  console.log(`${rows.length} companies`);
}

/** The cross-check a company on a different lens is offered (src/workspace/kinds/operating.ts), beside its headline; nothing for the rest. */
function lensCrossCheck(
  ticker: string,
  snapshot: CompanySnapshot,
  data: Awaited<ReturnType<typeof assembleWorkspace>>,
  financials: ReturnType<typeof adjustedFinancials>,
  wacc: LensWacc,
): { lens?: unknown } {
  const price = snapshot.quote?.price ?? null;
  const captive = captiveFiguresFor(ticker);
  if (captive) {
    const view = captiveParts(captiveContextFrom(snapshot.financials, financials, price, data.defaults.dcf, wacc, data.defaults.ebitdaAdjustments), captive);
    if (!view) return {};
    return {
      lens: {
        view: "captiveParts",
        industrialMultiple: view.settings.industrialMultiple,
        multipleKind: view.multiple.kind,
        armBookMultiple: view.settings.armBookMultiple,
        armRoe: r(view.armBook.roe * 100, 2),
        armRoeYears: view.armBook.years.map((y) => r(y.roe * 100, 1)),
        armJustified: r(view.armBook.justified ?? Number.NaN, 2),
        industrialEbitda_millions: r(view.ebitda.industrial.value / 1e6, 0),
        parts_millions: Object.fromEntries(view.result.parts.map((p) => [p.id, r((p.value ?? Number.NaN) / 1e6, 0)])),
        valuePerShare: r(view.result.bridge.perShare, 2),
        onFiledEbitda: view.onFiledEbitda ? r(view.onFiledEbitda.perShare, 2) : null,
      },
    };
  }
  const utility = utilityFiguresFor(ticker);
  if (utility) {
    const view = utilityDividendDiscount(utilityContextFrom(snapshot.financials, price, data.defaults.dcf, wacc), utility);
    if (!view) return {};
    return {
      lens: {
        view: "dividendDiscount",
        dividend: r(view.settings.dividend, 4),
        growth: r(view.settings.growth * 100, 2),
        growthTag: view.defaults.plant?.tag ?? null,
        growthWarning: view.defaults.growthWarning !== null,
        terminalGrowth: r(view.settings.terminalGrowth * 100, 2),
        eps: r(view.earnings?.eps, 2),
        epsFiled: r(view.earnings?.epsFiled, 2),
        oneOffs: view.earnings ? r(view.earnings.oneOffNet / 1e6, 0) : null,
        roeOneOffs: view.earnings?.roeYears.map((y) => r(y.oneOff / 1e6, 0)) ?? null,
        roe: r((view.earnings?.roe ?? Number.NaN) * 100, 2),
        roeMedian: r((view.earnings?.roeMedian ?? Number.NaN) * 100, 2),
        roeHeld: view.earnings?.roeHeld ?? null,
        roeYears: view.earnings?.roeYears.map((y) => r(y.roe * 100, 1)) ?? null,
        payout: r((view.payout ?? Number.NaN) * 100, 1),
        terminalPayout: r((view.terminalPayout ?? Number.NaN) * 100, 1),
        costOfEquity: r(view.settings.costOfEquity * 100, 2),
        costOfEquityFloored: utilityContextFrom(snapshot.financials, price, data.defaults.dcf, wacc).costOfEquityFloored,
        notMeaningful: view.notMeaningful,
        valuePerShare: r(view.result.perShare, 2),
        capmValuePerShare: view.atCapm ? r(view.atCapm.perShare, 2) : null,
        impliedReturn: r((view.impliedReturn ?? Number.NaN) * 100, 2),
      },
    };
  }
  return {};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e instanceof Error ? e.stack : e); process.exit(1); });
}
