import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { regressionBeta } from "@/data/reference/betas";
import { validateMinorities } from "./minorities";
import { LISTED_MINORITIES, listedMinority } from "@/data/reference/listedMinorities";
import { peerMultiples, savedMultiples } from "@/data/reference/peerMultiples";
import { financeReceivablesFor } from "@/data/reference/receivables";
import { inputChecks, outputChecks } from "@/data/universe/checks";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { adjustedFinancials } from "@/workspace/adjustments";
import { captiveFiguresFor } from "@/workspace/kinds/operating";
import { CAPTIVE_LBO_REASON, isConsolidatedCaptive } from "@/workspace/lens";
import { startingPeers } from "@/workspace/peers";
import { evaluate, type WorkspaceResults } from "@/workspace/model";
import type { PeerData } from "@/workspace/relative";
import { Audit, type Row } from "./reconcileStatements";
import { rebuild } from "./reconcileDcf";
import { reconcileLbo, type BuyoutInputs } from "./reconcileLbo";

const M = 1e6;
const thousandth = (n: number) => Math.round(n * 1000) / 1000;
export function median(values: number[]) {
  if (!values.length) throw Error("Missing median inputs");
  const sorted = values.toSorted((a,b) => a-b);
  return (sorted[Math.floor((values.length-1)/2)] + sorted[Math.floor(values.length/2)]) / 2;
}

// Reconstruct treasury shares in whole units before applying the quote. The
// dilution policy rejects class-only counts and outsized awards/options.
export function dilution(c: CompanyFinancials, price: number) {
  const b = c.ltm.balanceSheet!, i = c.ltm.incomeStatement!, annual = c.annual.incomeStatements.at(-1)!;
  const weighted = i.weightedAverageSharesOutDiluted?.value, issued = b.sharesOutstanding?.value;
  if (!weighted || weighted < 0 || !(price > 0)) throw Error("Missing diluted share basis or price");
  const treasury = issued && issued / weighted >= .6 && issued / weighted <= 1.6;
  let shares = weighted;
  if (issued && treasury) {
    shares = issued;
    const award = b.unvestedShareAwards?.value, cost = b.unrecognizedAwardCost?.value;
    if (award && award > 0 && award < .2 * issued) shares += cost && cost > 0 ? Math.max(0,award - cost/price) : award;
    const options = b.optionsOutstanding?.value, strike = b.optionsExercisePrice?.value;
    if (options && options > 0 && options < .3 * issued && strike != null && strike < price)
      shares += options * (1 - strike / price);
  }
  const basic = annual.weightedAverageSharesOut?.value, diluted = annual.weightedAverageSharesOutDiluted?.value;
  const profit = annual.minorityShareOfProfit?.value, net = annual.netIncome?.value;
  const ltmBasic = i.weightedAverageSharesOut?.value;
  let units = 0;
  if (basic && diluted && profit && profit > 0 && net != null && profit / (profit + Math.abs(net)) >= .2 &&
    diluted / basic >= 1.25 && ltmBasic && ltmBasic > 0) {
    units = ltmBasic * (diluted / basic - 1);
    if (shares < ltmBasic + units / 2) shares += units;
    else units = Math.min(units, shares - ltmBasic);
  }
  return { shares, units, treasury };
}

function minority(c: CompanyFinancials, cap: number, units: number) {
  const b = c.ltm.balanceSheet!, i = c.ltm.incomeStatement!;
  const listed = listedMinority(c.identity.ticker);
  if (listed) {
    // Only the exact legacy capture was rounded after valuation. Validate its
    // price and FX precision interval, then carry the unrounded dollar claim.
    if (!listed.ownershipFiled) return validateMinorities(LISTED_MINORITIES,listed.priceDate).parents[c.identity.ticker].minorityValueUsd;
    return Math.round((1 - listed.parentShare) * listed.price * listed.shares * listed.usdPerUnit);
  }
  if (units > 0) return 0;
  const book = Math.max(b.minorityInterest?.value ?? 0,0);
  const project = b.developmentMinorityInterest?.value;
  if (project && project > book/2 && project <= book) return book;
  const profits = c.annual.incomeStatements.flatMap(y => y.minorityShareOfProfit ? [y.minorityShareOfProfit.value] : []).slice(-3);
  const earnings = profits.length ? profits.reduce((s,v) => s+v) / profits.length : i.minorityShareOfProfit?.value;
  const net = i.netIncome?.value;
  if (!earnings || earnings < 0 || !net || net < 0 || (!book && !(b.temporaryEquity && b.temporaryEquity.value > 0))) return book;
  return Math.min(book ? 3 * book : Infinity, earnings * Math.min(25,cap / net));
}

function funding(a: Audit, data: WorkspaceData, debt: number, cap: number) {
  // Rebuild the risk pool independently of trading-multiple exclusions, keeping out
  // structural separations whose multi-year returns predate the current balance sheet.
  const { ticker, sic } = data.company.identity;
  const riskPeers = [...new Set(startingPeers(ticker, sic).tickers)].filter(t => !peerMultiples(t)?.separatedBasis);
  const weights = riskPeers.flatMap(t => {
    const ratio = regressionBeta(t,data.quote!.asOf)?.debtToEquity;
    return ratio != null && Number.isFinite(ratio) && ratio >= 0 ? [thousandth(ratio / (1+ratio))] : [];
  });
  const de = data.reference.industryDebtToEquity;
  const target = weights.length >= 3 ? Math.min(.5,thousandth(median(weights)),thousandth(debt/(debt+cap)+.15)) : Math.min(.5,de/(1+de));
  a.compare("capital.debtWeight",data.defaults.dcf.debtWeight,target,1e-10);
  a.compare("capital.equityWeight",data.defaults.dcf.equityWeight,1-target,1e-10);
  a.calculations.debtWeight = target;
  // Derive the starting risk independently. The regression file stores slopes
  // to three decimals. Preserve all digits through averaging and the median.
  const peerRiskPool: string[] = [];
  const available = riskPeers.flatMap(ticker => {
    const beta = regressionBeta(ticker,data.quote!.asOf);
    if (!beta || !Number.isFinite(beta.unlevered)) return [];
    peerRiskPool.push(ticker);
    return [beta.monthly && Number.isFinite(beta.monthly.unlevered) ? (beta.monthly.unlevered + beta.unlevered) / 2 : beta.unlevered];
  });
  a.peerRiskPool = peerRiskPool;
  const ref = data.reference;
  const mid = available.length >= 3 ? median(available) : null;
  const peer = mid == null ? null : thousandth(Math.max(.5,.67*mid+.33));
  a.compare("capital.peerMedian",ref.peerBeta?.median ?? null,mid == null ? null : thousandth(mid),1e-10);
  a.compare("capital.peerUnlevered",ref.peerBeta?.value ?? null,peer,1e-10);
  a.calculations.peerBetaMedian = mid;
  const unlevered = peer ?? ref.industryUnleveredBeta;
  const tax = peer == null ? (ref.industryTaxRate ?? .25) : data.defaults.shared.taxRate;
  const levered = unlevered == null ? ref.industryBeta :
    Math.min(3,Math.max(.3,unlevered*(1+(1-tax)*target/(1-target))));
  a.compare("capital.releveredBeta",data.defaults.dcf.beta,levered,1e-10);
  a.calculations.startingBeta = levered;
}

const forComp = (peer: PeerData, beforeSbc: boolean) => peer.ebitda == null ? null :
  peer.ebitda + (beforeSbc && peer.stockCompensation ? Math.max(peer.stockCompensation,0) : 0);

function comparisons(a: Audit, data: WorkspaceData, row: Row, shares: number, claims: number | null, earnings: number | null) {
  const {defaults,peerSeed} = data;
  const evRatios: number[] = [], peRatios: number[] = [];
  for (const t of defaults.peers) {
    const p = peerSeed?.[t];
    // A carried peer is priced at its last good release's close (peer-multiples.ts), dated so.
    if (!p || p.ticker !== t || p.priceAsOf !== (p.carriedAsOf ?? data.quote!.asOf) || p.exclusion || !(p.price && p.price > 0 && p.dilutedShares && p.dilutedShares > 0)) {
      a.fail("peer","Missing, excluded or stale peer " + t); continue;
    }
    const cap = p.price * p.dilutedShares;
    const ebitda = forComp(p,!!defaults.ebitdaBeforeStockComp);
    if (p.netDebtAndOtherClaims != null && cap+p.netDebtAndOtherClaims > 0 && ebitda && ebitda > 0)
      evRatios.push((cap + p.netDebtAndOtherClaims) / ebitda);
    if (p.netIncome && p.netIncome > 0) peRatios.push(cap/p.netIncome);
  }
  const subject = forComp(savedMultiples(row.ticker)!,!!defaults.ebitdaBeforeStockComp);
  const ev = evRatios.length >= 3 && claims != null && subject && subject > 0 ? (subject*median(evRatios)-claims)/shares : null;
  const pe = peRatios.length >= 3 && earnings && earnings > 0 ? earnings*median(peRatios)/shares : null;
  a.compare("peer.evEbitda",row.valuation?.evEbitda,ev);
  a.compare("peer.priceEarnings",row.valuation?.priceEarnings,pe);
  if (ev === null) a.unavailableFor("peer.evEbitda",claims == null ? "Missing net claims" : "Nonpositive EBITDA or fewer than three valid peers");
  if (pe === null) a.unavailableFor("peer.priceEarnings","Missing or nonpositive earnings or fewer than three valid peers");
  return { ev, pe };
}

export function models(a: Audit, results: WorkspaceResults, sales: number, shares: number, buyout: BuyoutInputs) {
  for (const scenario of VALUATION_CASES) {
    const d = results.dcf[scenario], assumptions = results.dcfAssumptions[scenario];
    const b = rebuild(assumptions,sales / M);
    a.compare(scenario+".dcf.shares",assumptions.dilutedShares * M,shares,.0001);
    a.compare(scenario+".dcf.rate",d.wacc.wacc,b.rate,1e-10);
    a.compare(scenario+".dcf.terminalUSD",d.pvTerminalValue * M,b.terminal * M,1);
    a.compare(scenario+".dcf.evUSD",d.enterpriseValue * M,b.ev * M,1);
    a.compare(scenario+".dcf.equityUSD",d.equityValue * M,b.price * shares,1);
    a.compare(scenario+".dcf.price",d.impliedSharePrice,b.price);
    a.calculations[scenario+"DcfUSD"] = b.price;
    const lbo = results.lbo[scenario];
    if (!lbo.ok) {
      if (isConsolidatedCaptive(a.ticker) && lbo.error === CAPTIVE_LBO_REASON) a.unavailableFor(scenario+".lbo",lbo.error);
      else a.fail(scenario+".lbo","Unexpected LBO failure");
      continue;
    }
    const { entry, sourcesAndUses: lines, debtTranches } = results.transaction;
    const { sourcesAndUses:s, debtSchedule } = lbo.output;
    const uses = lines.uses.reduce((sum,u) => sum + u.amount,0);
    const sources = lines.sources.reduce((sum,u) => sum + u.amount,0);
    const debt = debtTranches.reduce((sum,t) => sum+t.initialBalance,0);
    const key = scenario+".lbo.";
    a.compare(key+"funding",sources,uses,1);
    a.compare(key+"uses",s.totalUses,uses,1);
    a.compare(key+"sources",s.totalSources,sources,1);
    a.compare(key+"debt",s.totalDebt,debt,1);
    a.compare(key+"equity",s.sponsorEquity,uses-debt-s.managementRollover-s.otherSources,1);
    if (entry.entryMethod === "publicPremium") {
      const equity = entry.offerPrice! * (1+entry.premiumPct!) * entry.dilutedShares!;
      a.compare(key+"entry",entry.entryEnterpriseValue,equity + entry.existingNetDebt! + entry.otherClaims!,1);
      a.compare(key+"purchase",uses,equity+s.refinancedDebt+s.fees,1);
    }
    for (const t of debtSchedule) for (const [i,y] of t.years.entries()) {
      if (i) a.compare(key+"carry",y.beginningBalance,t.years[i-1].endingBalance,1);
      a.compare(key+"roll",y.endingBalance,y.beginningBalance + y.pikInterest + y.revolverDraw - y.mandatoryAmortization - y.cashSweepRepayment,1);
    }
    reconcileLbo(a,scenario,buyout,sales,uses,results.lboOperating[scenario],lbo.output);
    a.calculations[scenario+"LboUsesUSD"] = uses;
  }
}

export function operating(a: Audit, data: WorkspaceData, row: Row) {
  const { company:c, quote, defaults } = data;
  const price = quote!.price;
  const b = c.ltm.balanceSheet!, income = c.ltm.incomeStatement!;
  const p = savedMultiples(row.ticker);
  if (!p || !income.ebitda || !income.revenue || !b.cashAndCashEquivalents) throw Error("Missing operating inputs");
  if (defaults.dcf.valuationDate !== quote!.asOf || defaults.dcf.periodEnd !== income.date || quote!.asOf < income.date)
    a.fail("dcf.date","Discount date or statement basis differs from current inputs");
  const elapsed = (Date.parse(quote!.asOf) - Date.parse(income.date)) / 86400000;
  a.compare("dcf.stub",defaults.dcf.stubFraction,thousandth(Math.min(.99,elapsed/365)),1e-10);
  const x = defaults.ebitdaAdjustments;
  const delta = x.apply ? x.restructuring+x.impairment+(x.acquiredResearch ?? 0)-x.disposalGains-x.leaseCosts+x.other : 0;
  const ebitda = income.ebitda.value + M * (delta + (x.acquired ?? 0));
  const sales = income.revenue.value;
  a.compare("adjustedEbitda",p.ebitda,ebitda,1);
  a.compare("sales",p.revenue,sales,1);
  const { shares,units,treasury } = dilution(c,price);
  if (!treasury) a.unavailableFor("currentShares","Weighted diluted basis used because the current count is missing or inconsistent");
  a.compare("shares",p.dilutedShares,shares,.0001);
  const cap = price * shares;
  a.compare("marketCap",row.marketCap,cap,1);
  const basicCap = b.sharesOutstanding && b.sharesOutstanding.value > 0 ? b.sharesOutstanding.value * price : null;
  const common = b.totalStockholdersEquity ? b.totalStockholdersEquity.value - (b.preferredStock?.value ?? 0) : null;
  const dividends = (c.ltm.cashFlowStatement ?? c.annual.cashFlowStatements.at(-1))?.dividendsPaid?.value;
  a.compare("book.multiple",row.priceToBook,basicCap && common && common > 0 ? basicCap/common : null);
  a.compare("dividendYield",row.dividendYield,basicCap && dividends != null ? Math.abs(dividends)/basicCap : null);
  let earnings = income.netIncome?.value ?? null;
  if (earnings != null && units > 0) earnings = income.period === "FY" && income.epsDiluted && income.epsDiluted.value > 0 && earnings > 0 ?
    income.epsDiluted.value * shares : earnings * shares / (shares - units);
  a.compare("earnings",p.netIncome,earnings,1);
  const receivables = financeReceivablesFor(row.ticker);
  if (receivables && (receivables.date !== b.date || !c.filings.some(f => f.accession === receivables.accession)))
    a.fail("receivables","Captive finance receivables do not match current filing");
  const offset = receivables ? receivables.current + receivables.nonCurrent : 0;
  if (receivables) a.compare("receivables",receivables.total,offset,1);
  if (!b.totalDebt && !a.limitations.some(l => l.gate === "keyLines")) a.fail("debt","Missing latest debt");
  const debt = b.totalDebt ? Math.max(0,b.totalDebt.value - offset) : null;
  if (debt != null) funding(a,data,debt,cap);
  else a.unavailableFor("debtWeight","No reported debt total to verify the leverage ceiling");
  const nci = minority(c,cap,units);
  a.compare("minority",defaults.dcf.minorityInterest * M,nci,1);
  const preferred = [b.preferredStock,b.temporaryEquity].reduce((s,v) => v ? s+v.value : s,0);
  // NVDA's carrying amount and AMZN's after-tax mark are dated assumptions.
  // The latter applies the model's 21% tax proxy only to disclosed gains.
  let holdings = 0;
  if (row.ticker === "NVDA" && b.date === "2026-10-25" && b.nonMarketableSecurities) holdings = b.nonMarketableSecurities.value;
  if (row.ticker === "AMZN" && b.date === "2026-09-30" && b.privateCompanyEquity && b.privateConvertibleNotes &&
      b.privateEquityGainYtd && b.privateNoteGain) holdings = b.privateCompanyEquity.value + b.privateConvertibleNotes.value -
    .21 * (b.privateEquityGainYtd.value + b.privateNoteGain.value);
  a.compare("strategicInvestments",(defaults.dcf.strategicInvestments ?? 0)*M,holdings,1);
  const other = nci + preferred + (b.pensionDeficit?.value ?? 0) - Math.max(0,b.equityMethodInvestments?.value ?? 0) -
    holdings;
  const cash = b.cashAndCashEquivalents.value + (b.shortTermInvestments?.value ?? 0) +
    (defaults.investmentsAsCash ? Math.max(0,b.longTermInvestments?.value ?? 0) : 0);
  const claims = debt != null ? debt - cash + other : null;
  a.compare("claims",p.netDebtAndOtherClaims,claims,1);
  const adjusted = adjustedFinancials(toHistoricalFinancials(c),x);
  const results = evaluate(adjusted,quote,defaults);
  for (const note of results.dataWarnings) a.unavailableFor("dcf.input",note);
  const d = results.dcfAssumptions.base;
  if (results.financeArm) {
    const arm = results.financeArm;
    const figures = captiveFiguresFor(row.ticker);
    if (!figures || figures.date !== b.date) throw Error("Missing or stale finance arm basis");
    const industrialCash = figures.industrialCash?.value ??
      (b.cashAndCashEquivalents.value + (b.shortTermInvestments?.value ?? 0) - (figures.armCash?.value ?? 0));
    a.compare("industrialDebt",defaults.dcf.netDebt*M,figures.industrialDebt.value - industrialCash,1);
    a.compare("financeArm",arm.value*M,arm.equity*arm.multiple*M,1);
    a.compare("industrialAdjustments",d.otherAdjustments*M,arm.value*M + preferred + nci - other,1);
  } else if (claims !== null) {
    a.compare("dcf.claims",(d.netDebt+d.preferredEquity+d.minorityInterest-d.otherAdjustments)*M,claims,1);
  }
  models(a,results,sales,shares,{defaults,ebitda,cash,other});
  Object.assign(a.calculations,{shares,marketCapUSD:cap,adjustedEbitdaUSD:ebitda,claimsUSD:claims});
  const withheld = data.lens?.withheld;
  if (!!p.exclusion !== !!withheld) a.fail("exclusion","Peer and company exclusions differ");
  if (withheld) {
    a.unavailableFor("valuation",withheld);
    if (row.value !== null || row.method !== null || row.valuation?.dcf !== null ||
      row.valuation.evEbitda !== null || row.valuation.priceEarnings !== null ||
      row.enterprise !== null || row.evEbitda !== null || row.priceEarnings !== null || row.ebitda !== null)
      a.fail("withheld","Unsupported valuation or multiple is exposed");
  } else {
    const ev = claims != null ? cap + claims : null;
    if (ev != null && !(ev > 0)) a.fail("enterprise","Nonpositive market enterprise value requires review");
    a.compare("enterprise",row.enterprise,ev,1);
    a.compare("ebitda",row.ebitda,ebitda,1);
    a.compare("evEbitda",row.evEbitda,ev != null && ebitda > 0 ? ev/ebitda : null);
    a.compare("evSales",row.evSales,ev != null && sales > 0 ? ev/sales : null);
    a.compare("priceEarnings",row.priceEarnings,earnings != null && earnings > 0 ? cap/earnings : null);
    const peers = comparisons(a,data,row,shares,claims,earnings);
    const dcf = a.calculations.baseDcfUSD;
    a.compare("dcf",row.valuation?.dcf,dcf);
    if (!["DCF","Peer EV / EBITDA","Peer P/E"].includes(row.method ?? "")) a.fail("method","Unrecognized operating headline");
    const headline = row.method === "DCF" ? dcf : row.method === "Peer EV / EBITDA" ? peers.ev :
      row.method === "Peer P/E" ? peers.pe : null;
    if (headline == null || headline <= 0) a.unavailableFor("headline","No positive implied value on the selected basis");
    a.compare("headline",row.value,headline != null && headline > 0 ? headline : null);
  }
  return [...inputChecks(c).map(g => "input:"+g.code), ...outputChecks({results,quote,evToEbitda:row.evEbitda,
    acquisitionSinceYearEnd:c.warnings.some(w => w.code === "acquisition-since-year-end")}).map(g => "output:"+g.code)];
}
