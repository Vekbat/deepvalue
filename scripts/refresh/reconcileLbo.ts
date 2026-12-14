// Independent check of the saved workspace's buyout cases. All amounts in USD.
// Read the deal and shared assumptions, never the engine's projected cash flows.
import type { LBOOutput, OperatingAssumptions } from "@/engines/lbo";
import type { ValuationCase } from "@/engines/shared/defaults";
import type { WorkspaceInputs } from "@/workspace/model";
import type { Audit } from "./reconcileStatements";

export type BuyoutInputs = { defaults: WorkspaceInputs; ebitda: number; cash: number; other: number };
const sum = (values: number[]) => values.reduce((s,v) => s+v,0);

function forecast({shared,deal,dcf}: WorkspaceInputs, scenario: ValuationCase, sales: number) {
  const direction = {downside:-1,base:0,upside:1}[scenario];
  const costs = [shared.cogsPercent, shared.sgaPercent, shared.rndPercent, shared.otherOpexPercent];
  const largest = costs.toSorted((a,b) => Math.abs(b[0])-Math.abs(a[0]))[0];
  const margin = (i: number) => 1 - shared.sbcPercent[i] - sum(costs.map(c => c[i]));
  // The shared cases shift the largest expense, floored at zero, by up to two points.
  const step = direction * Math.min(.02,.15*Math.abs(margin(0)));
  const payout = Math.max(0,dcf.minorityProfit ?? 0)*1e6;
  const years = Array.from({length:shared.projectionYears},(_,i) => {
    const growth = shared.revenueGrowth[i] + direction*.02;
    const prior = sales;
    sales *= 1 + growth;
    const adjustedMargin = margin(i) + (direction ? Math.min(largest[i],step) : 0);
    const ebitda = sales * adjustedMargin;
    const capex = sales * shared.capexPercent[i], nwc = (sales-prior) * shared.nwcPercent[i];
    const ebit = ebitda - sales*shared.daPercent[i];
    const available = ebitda - capex - nwc - payout - deal.managementFee;
    return { growth, adjustedMargin, ebitda, ebit, capex, nwc, available };
  });
  return { years, payout, multiple:Math.max(1,deal.exitMultiple+direction) };
}

function finance(inputs: BuyoutInputs, years: ReturnType<typeof forecast>["years"], priorInterest: number[]) {
  const {defaults:{shared,deal},ebitda} = inputs;
  const opening = deal.tranches.map(t => t.multipleOfEbitda * Math.max(0,ebitda));
  const balances = [...opening];
  const priority = deal.tranches.map((t,j) => ({...t,j})).sort((a,b) => a.cashSweepPriority-b.cashSweepPriority);
  const facility = deal.tranches.findIndex(t => t.type === "revolver");
  const limit = deal.tranches[facility].commitmentMultiple! * Math.max(0,ebitda);
  let cash = inputs.cash;
  return years.map((y,i) => {
    const cap = deal.interestDeductionCap;
    const deductible = cap == null ? priorInterest[i] : Math.min(priorInterest[i],cap*Math.max(0,y.ebitda));
    const taxes = Math.max(0,y.ebit-deductible) * shared.taxRate;
    const startingCash = cash;
    const rows = deal.tranches.map((t,j) => {
      const rate = t.rateType === "fixed" ? t.fixedRate! : deal.baseRateForecast[i]+t.spread!;
      const amort = Math.min(balances[j],opening[j]*t.amortizationPct);
      const fee = j === facility ? Math.max(0,limit-balances[j]) * t.commitmentFeePct! : 0;
      const interest = (balances[j]-amort/2)*rate + fee;
      balances[j] -= amort;
      return { rate, amort, interest, sweep:0 };
    });
    const mandatory = sum(rows.map(r => r.amort));
    const beforeDraw = cash + y.available - taxes - mandatory - sum(rows.map(r => r.interest));
    // Each dollar drawn also costs a half year of interest. Exhaust the line
    // before curing a deficit. A reserve restricts sweeps, never debt service.
    const revolver = rows[facility];
    const draw = Math.min(Math.max(0,limit-balances[facility]),Math.max(0,-beforeDraw)/(1-revolver.rate/2));
    balances[facility] += draw;
    revolver.interest += draw*revolver.rate/2;
    const interest = sum(rows.map(r => r.interest));
    const beforeSweep = y.available - taxes - mandatory - interest;
    const cure = Math.max(0,-(cash+beforeSweep+draw));
    cash += beforeSweep + draw + cure;
    revolver.sweep = Math.min(balances[facility],Math.max(0,cash-deal.minimumCash));
    balances[facility] -= revolver.sweep;
    cash -= revolver.sweep;
    const budget = Math.max(0,cash-deal.minimumCash);
    for (const t of priority) {
      if (t.j === facility || i < t.callProtectionYears) continue;
      const payment = Math.min(balances[t.j],budget*t.cashSweepPct,Math.max(0,cash-deal.minimumCash));
      balances[t.j] -= payment;
      rows[t.j].sweep = payment;
      cash -= payment;
    }
    return { rows, balances:[...balances], interest, taxes, mandatory, beforeSweep, cure, draw,
      netDraw:draw-revolver.sweep, sweep:sum(rows.map(r=>r.sweep)), cash, build:cash-startingCash, debt:sum(balances) };
  });
}

// Saved deals have no recaps: initial and subsequent contributions followed by a single payout.
// Solve for zero future value at exit. With no positive payout there is no IRR.
function sponsorIrr(flows: number[]) {
  if (flows.at(-1)! <= 0) return null;
  let low = -1, high = 1;
  const future = (r:number) => flows.reduce((balance,flow) => balance*(1+r)+flow);
  while (future(high) > 0) high *= 2;
  for (let i = 0; i < 60; i++) {
    const rate = (low+high)/2;
    if (future(rate) > 0) low = rate;
    else high = rate;
  }
  return (low+high)/2;
}

export function reconcileLbo(a: Audit, scenario: ValuationCase, inputs: BuyoutInputs, sales: number,
  uses: number, assumptions: OperatingAssumptions, out: LBOOutput) {
  const {defaults:{deal,shared,overrides},ebitda} = inputs;
  const key = scenario+".lbo.";
  const {tranches} = deal;
  // Bound this check to saved workspace deals. A change to their structure
  // requires reviewing the independent waterfall before accepting the refresh.
  if (Object.keys(overrides.lbo).length || tranches.filter(t=>t.type==="revolver").length !== 1 ||
      tranches.some(t => t.pikRate || t.prepaymentPenaltyPct ||
        (t.rateType === "fixed" ? t.fixedRate == null : t.spread == null) ||
        (t.type === "revolver" && (t.commitmentMultiple == null || t.commitmentFeePct == null)))) {
    a.fail(key+"structure","Unexpected saved buyout terms or operating overrides");
    return;
  }
  const {years,payout,multiple} = forecast(inputs.defaults,scenario,sales);
  const hold = Math.min(years.length,Math.max(1,deal.exitYear));
  const firstDebt = sum(tranches.map(t => Math.max(0,ebitda)*t.multipleOfEbitda));
  const ownership = 1-deal.managementRolloverPct;
  const entry = (uses-firstDebt)*ownership;
  if (!(entry > 0)) { a.fail(key+"entryEquity","Missing positive equity contribution"); return; }
  // Audit.compare uses $1 for dollar amounts (floating-point ordering), 1e-10 for ratios.
  const usd = (name:string, actual:number|undefined, expected:number) => a.compare(key+name,actual,expected,1);
  usd("sponsor",out.sourcesAndUses.sponsorEquity,entry);
  a.compare(key+"tranches",out.debtSchedule.length,tranches.length);
  a.compare(key+"years",out.cashFlowWaterfall.years.length,years.length);
  if (out.debtSchedule.some(t=>t.years.length !== years.length) || out.creditMetrics.years.length !== years.length)
    a.fail(key+"debtHorizon","Debt and credit metrics must cover the forecast exactly");
  a.compare(key+"tax",assumptions.taxRate,shared.taxRate,1e-10);
  usd("claimsPayout",assumptions.claimsPayout,payout);

  // runCore seeds taxes with no interest, then updates them three times.
  // Its last reported delta compares passes 3 and 1. Also require consecutive
  // passes 3 and 2 to agree within the model's 1% of mean interest ($1 floor).
  const passes = [finance(inputs,years,years.map(()=>0))];
  for (let n = 1; n <= 3; n++) passes.push(finance(inputs,years,passes[n-1].map(y=>y.interest)));
  const final = passes[3], diagnostics = out.diagnostics.circularity;
  const tolerance = Math.max(1,.01*sum(final.map(y=>y.interest))/years.length);
  const delta = (n:number) => Math.max(...final.map((y,i)=>Math.abs(y.interest-passes[n][i].interest)));
  a.compare(key+"iterations",diagnostics.iterations.length,passes.length);
  usd("tolerance",diagnostics.tolerance,tolerance);
  usd("interestDelta",diagnostics.iterations.at(-1)?.maxInterestDelta,delta(1));
  if (!diagnostics.converged || Math.max(delta(1),delta(2)) > tolerance)
    a.fail(key+"convergence","Interest and tax projection did not converge");

  final.forEach((y,i) => {
    const prefix = "y"+(i+1)+".", w = out.cashFlowWaterfall.years[i];
    a.compare(key+prefix+"growth",assumptions.revenueGrowth[i],years[i].growth,1e-10);
    a.compare(key+prefix+"margin",assumptions.ebitdaMargin[i],years[i].adjustedMargin,1e-10);
    usd(prefix+"ebitda",w?.ebitda,years[i].ebitda);
    usd(prefix+"cashInterest",w?.lessCashInterest,y.interest);
    usd(prefix+"cashTaxes",w?.lessCashTaxes,y.taxes);
    usd(prefix+"capex",w?.lessCapex,years[i].capex);
    usd(prefix+"nwc",w?.lessChangeInNwc,years[i].nwc);
    if (payout > 0 || w?.lessClaimsPayout !== undefined) usd(prefix+"payout",w?.lessClaimsPayout,payout);
    usd(prefix+"fee",w?.lessManagementFee,deal.managementFee);
    usd(prefix+"mandatory",w?.lessMandatoryAmortization,y.mandatory);
    usd(prefix+"beforeSweep",w?.preSweepCashFlow,y.beforeSweep);
    usd(prefix+"revolver",w?.revolverDrawOrRepayment,y.netDraw);
    usd(prefix+"cure",w?.liquidityShortfall,y.cure);
    usd(prefix+"sweep",w?.totalCashSweep,y.sweep);
    usd(prefix+"dividend",w?.dividendRecap,0);
    usd(prefix+"cashBuild",w?.cashBuild,y.build);
    usd(prefix+"cash",w?.endingCashBalance,y.cash);
    usd(prefix+"debt",out.creditMetrics.years[i]?.totalDebt,y.debt);
    y.rows.forEach((row,j) => {
      const t = out.debtSchedule[j]?.years[i], line = prefix+tranches[j].name+".";
      a.compare(key+line+"rate",t?.cashRate,row.rate,1e-10);
      usd(line+"pik",t?.pikInterest,0);
      usd(line+"mandatory",t?.mandatoryAmortization,row.amort);
      usd(line+"interest",t?.cashInterest,row.interest);
      usd(line+"draw",t?.revolverDraw,tranches[j].type==="revolver" ? y.draw : 0);
      usd(line+"sweep",t?.cashSweepRepayment,row.sweep);
      usd(line+"end",t?.endingBalance,y.balances[j]);
    });
  });

  const last = final[hold-1], exit = out.exitAnalysis, r = out.returns;
  const ev = years[hold-1].ebitda*multiple, netDebt = last.debt-last.cash;
  const costs = ev*deal.exitCostsPct;
  const residual = ev - costs - netDebt - inputs.other;
  const dilution = Math.max(0,residual)*deal.managementDilutionPct;
  const equity = residual-dilution;
  const gross = Math.max(0,equity)*ownership;
  // Settle the last deficit out of proceeds. Only prior cures add to invested capital.
  const proceeds = Math.max(0,gross-last.cure*ownership);
  const cures = final.slice(0,hold-1).map(y=>y.cure*ownership);
  const invested = entry + sum(cures);
  const flows = [-entry,...cures.map(c=>-c),proceeds];
  const moic = proceeds/invested, irr = sponsorIrr(flows);
  a.compare(key+"exitYear",exit.exitYear,hold);
  a.compare(key+"multiple",exit.exitMultiple,multiple,1e-10);
  a.compare(key+"ownership",exit.sponsorOwnershipPct,ownership,1e-10);
  usd("exitEbitda",exit.exitEbitda,years[hold-1].ebitda);
  usd("exitEV",exit.exitEnterpriseValue,ev);
  usd("exitCosts",exit.exitCosts,costs);
  usd("dilution",exit.managementDilution,dilution);
  usd("exitDebt",exit.debtAtExit,last.debt);
  usd("exitCash",exit.cashAtExit,last.cash);
  usd("exitNetDebt",exit.netDebtAtExit,netDebt);
  usd("exitEquity",exit.exitEquityValue,equity);
  usd("grossProceeds",exit.sponsorExitEquity,gross);
  usd("returnsEquity",r.exitEquityValue,equity);
  usd("dividends",r.totalDividends,0);
  usd("invested",r.sponsorEquityInvested,invested);
  usd("proceeds",r.sponsorExitEquity,proceeds);
  a.compare(key+"flowCount",r.cashFlows.length,flows.length);
  flows.forEach((flow,i)=>usd("flow"+i,r.cashFlows[i],flow));
  a.compare(key+"moic",r.grossMoic,moic,1e-10);
  // shared/financialMath.solveIrr returns a midpoint once the bracket is
  // narrower than 0.0001. The maximum rate error is half that width (0.5 bp).
  a.compare(key+"irr",r.grossIrr,irr,.00005);
  a.calculations[scenario+"LboSweepY1USD"] = final[0].sweep;
  a.calculations[scenario+"LboCuresUSD"] = sum(cures);
  a.calculations[scenario+"LboProceedsUSD"] = proceeds;
  a.calculations[scenario+"LboMoic"] = moic;
  a.calculations[scenario+"LboIrr"] = irr;
}
