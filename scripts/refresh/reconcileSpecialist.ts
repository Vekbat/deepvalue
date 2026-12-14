import { specFor } from "@/workspace/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import type { BankResults } from "@/workspace/kinds/bank";
import type { InsurerResults } from "@/workspace/kinds/insurer";
import type { ReitResults } from "@/workspace/kinds/reit";
import type { PartsResults } from "@/workspace/kinds/parts";
import { Audit, type Row } from "./reconcileStatements";
import { median } from "./reconcileOperating";

const positive = (n: number | null) => n != null && n > 0 ? [n] : [];
const ratio = (price:number, denominator:number | null) => denominator != null && denominator > 0 ? price/denominator : null;

// Rebuild residual-income valuations as distributions and discounted book.
// This calculation never reads the engine's year-by-year projection.
function financial(a: Audit, row: Row, r: BankResults | InsurerResults, shares: number) {
  const i = r.inputs, f = r.figures;
  if (!i || !f || !r.excessReturn.ok || !(i.costOfEquity > i.terminalGrowth)) throw Error("Missing excess return basis");
  a.compare("earnings.multiple",row.priceEarnings,ratio(row.price!,f.earningsPerShare));
  a.compare("book.multiple",row.priceToBook,ratio(row.price!,f.bookPerShare));
  a.compare("excessReturn.shares",i.shares,shares,.0001);
  let value = i.excessCapital;
  for (let y = 1; y <= i.fadeEndYear; y++) {
    const fade = y <= i.holdYears ? 0 : (y-i.holdYears)/(i.fadeEndYear-i.holdYears);
    const earned = i.startingReturn * (1-fade) + i.terminalReturn * fade;
    value += i.book * (1+i.growth)**(y-1) * (earned-i.growth) / (1+i.costOfEquity)**y;
  }
  const terminal = (i.terminalReturn-i.terminalGrowth)/(i.costOfEquity-i.terminalGrowth);
  value += i.book * terminal * ((1+i.growth)/(1+i.costOfEquity))**i.fadeEndYear;
  a.compare("excessReturn.equity",r.excessReturn.equityValue,value,1);
  a.compare("excessReturn.price",r.excessReturn.perShare,value/shares);
  a.calculations.excessReturnUSD = value/shares;
  if (row.method === "Excess return") return value/shares;
  const key = row.method === "P/E" ? "priceEarnings" : "priceToTangibleBook";
  const basis = key === "priceEarnings" ? f.earningsPerShare : "tangibleBookPerShare" in f ? f.tangibleBookPerShare : null;
  if (basis == null || !(row.method === "P/E" || row.method === "P/TBV")) throw Error("Unsupported specialist multiple");
  return median(r.comps.peers.flatMap(p => positive(p.figures[key]))) * basis;
}

function realEstate(a: Audit, row: Row, r: ReitResults, data: KindWorkspaceData, shares: number) {
  const { claims:c, nav, perShare } = r.valuation;
  const noi = r.navNoi.value ?? r.figures.noi;
  if (!c || !nav.ok || noi == null || !(r.settings.capRate > 0)) throw Error("Missing NAV inputs");
  const ga = r.navNoi.ga.value ?? r.figures.generalAndAdministrative;
  if (ga == null) a.unavailableFor("nav.ga","No reported overhead. NAV does not capitalize a separate overhead charge.");
  const gross = noi / r.settings.capRate + c.cash + c.developmentAtCost + c.otherAssets;
  const net = gross - (ga != null ? ga/r.settings.capRate : 0) - c.debt - c.otherLiabilities - c.preferred - c.otherNoncontrolling;
  const units = shares + (r.figures.partnershipUnits ?? 0);
  a.compare("nav.units",c.sharesAndUnits,units,.0001);
  a.compare("nav.gross",nav.grossAssetValue,gross,1);
  a.compare("nav.net",nav.netAssetValue,net,1);
  a.compare("nav.price",nav.perShare,net/units);
  a.calculations.navUSD = net/units;
  const sector = data.company.sector;
  if (sector?.kind !== "reit") throw Error("Missing REIT statement");
  const annual = sector.annual.at(-1);
  const period = perShare.ffoBasis === "reported" ? annual?.date : r.period?.date;
  if (period !== row.ffoPeriodEnd) a.fail("ffo.period","FFO and Terminal period differ");
  a.compare("ffo.multiple",row.priceToFfo,ratio(row.price!,perShare.ffo));
  const income = sector.ltm?.netIncomeToCommon?.value;
  a.compare("earnings.multiple",row.priceEarnings,sector.ltm?.date === row.periodEnd && income && income > 0 ?
    row.price!*shares/income : null);
  if (row.method === "NAV") return net / units;
  if (row.method !== "EV/EBITDA" || r.figures.ebitda == null) throw Error("Unsupported REIT headline");
  const multiple = median(r.evToEbitdaPeers.peers.flatMap(p => positive(p.figures.evToEbitda)));
  return (multiple*r.figures.ebitda - c.debt - c.preferred - c.otherNoncontrolling + c.cash) / units;
}

function parts(a: Audit, row: Row, r: PartsResults) {
  const { bridge:b,parts } = r.valuation;
  let total = 0;
  for (const part of parts) {
    if (!part.included) { a.unavailableFor("parts."+part.id,"Excluded from sum of parts"); continue; }
    if (!part.metric) throw Error("Missing part metric");
    const gross = part.multiple ? part.metric.value * part.multiple.value :
      (part.metric.value - (part.tax ?? 0)) * (1 - (part.haircut?.value ?? 0));
    const value = gross - part.claims.reduce((s,claim) => s + claim.value,0);
    a.compare("parts."+part.id,part.value,value,1);
    total += value;
  }
  const equity = total + b.corporateCash - b.corporateDebt - b.preferred - b.noncontrollingInterests;
  if (!b.shares || !(b.shares > 0)) throw Error("Missing parts shares");
  a.compare("parts.sum",b.sumOfParts,total,1);
  a.compare("parts.equity",b.equityValue,equity,1);
  a.compare("parts.price",b.perShare,equity/b.shares);
  a.compare("parts.multiple",row.priceEarnings,ratio(row.price!,r.own.earningsPerShare));
  if (r.headline.short === "Partial sum") {
    if (!a.limitations.some(l => l.gate === "partsMetrics")) a.fail("parts","New partial valuation");
    a.unavailableFor("headline",r.headline.method);
    return null;
  }
  return equity/b.shares;
}

export function specialist(a: Audit, data: KindWorkspaceData, row: Row) {
  const {company,quote,defaults,context,kind} = data;
  const block = company.sector;
  const shares = (block?.ltm ?? block?.annual.at(-1))?.sharesOutstanding?.value;
  if (block?.kind !== kind || !shares || !(shares > 0)) throw Error("Missing specialist common share basis");
  const reported=(company.ltm.balanceSheet??company.annual.balanceSheets.at(-1))?.sharesOutstanding;
  const own=(block.ltm??block.annual.at(-1))?.sharesOutstanding;
  // A separate class or reporting date can differ. Identical reported contexts cannot.
  if(reported?.source.kind==="reported" && own?.source.kind==="reported" &&
    reported.source.tag===own.source.tag && reported.source.end===own.source.end &&
    reported.source.filing===own.source.filing && reported.source.taxonomy===own.source.taxonomy)
    a.compare("specialist.shareBasis",shares,reported.value,0);
  if(company.warnings.some(w=>w.code==="share-split-applied"))
    a.fail("specialist.split","Verify sector counts and independently sourced per-share figures");
  a.calculations.marketCapUSD = quote!.price * shares;
  a.compare("marketCap",row.marketCap,a.calculations.marketCapUSD,1);
  a.unavailableFor("operating.dcf.lbo","Specialist model uses "+kind+" financials");
  const spec = specFor(kind);
  const result = spec.evaluate(company,quote,defaults.settings,context);
  const expected = kind === "reit" ? realEstate(a,row,result as ReitResults,data,shares) :
    kind === "parts" ? parts(a,row,result as PartsResults) : financial(a,row,result as BankResults | InsurerResults,shares);
  a.calculations.headlineUSD = expected;
  a.compare("headline",row.value,expected);
  a.compare("specialist.headline",spec.headline(result).perShare,expected);
  return spec.outputChecks(result,quote).filter(g => !g.ok).map(g => "specialist:"+g.id);
}
