import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { type CompanySnapshot, type SavedPeers } from "../../src/data/providers/demo";
import { digest,sha } from "../../src/data/contentDigest";
import { YieldTable } from "../../src/data/reference/yields";
import { readManifest } from "../universe/manifest";
import { calculateSecurities,read } from "./construct";
import { type MarketHistory } from "./marketData";
import { checkActivity,checkMapped,type Updates } from "./liveFilings";
import { liveRun,readJson } from "./liveMarket";
import { savedVintages } from "./vintages";
import { verifyRegressions } from "./verifyRegressions";
import { stageData } from "./stageData";
import { moveBase, PRICE_FLOOR } from "./moves";
import { candidateTree } from "./tree";
import { Run } from "./contract";
import baseline from "./issuer-baseline.json";
import { citedNote,limitations } from "../../src/data/universe/transactionNotes";
import { ReviewHold,recordHold } from "./holds";
import { overrideHolds } from "./overrideGuards";
import { weeklyPolicy } from "./policy";
import { RISK_FIELDS,type RiskReview,reviewed,reviewsFor,shown } from "./riskReviews";
import { registerSummary, verifyRegister, withheldAnomaly } from "./pendingFilings";
import { verifyCleared } from "./transactionReview";
import { statementBasis } from "../../src/data/universe/filingHolds";

type Staged=ReturnType<typeof stageData>;
type Coverage=Staged["coverageChanges"][number];
const SLOPE=/^(weekly|monthly)\.(raw|unlevered)$/;
const SLOPE_REASONS=["beta move over 10%","sign reversal","zero baseline"];
/** One security's own regression slope moving. verifyRegressions proves each
 * slope against the captured closes. A slope reaches a valuation only through
 * a peer median: startingBeta and peerBetaMedian for operating companies, the
 * levered peer median for specialists. The staged "betas" step re-measures
 * every headline value with only the new betas, so its contribution captures
 * both. That contribution is held at 10% of the prior value. */
export const slopeNoise=(c:Pick<Coverage,"field"|"reason">)=>SLOPE.test(c.field) && SLOPE_REASONS.includes(c.reason);
export const isRiskField=(field:string):field is typeof RISK_FIELDS[number]=>(RISK_FIELDS as readonly string[]).includes(field);
/** A peer or starting beta moving 10% can leave the valuation untouched: a
 * peer median of 0.18 against a 0.5 floor, or a headline led by peer
 * multiples. Its effect is the staged beta step, so that move is recorded
 * rather than held when the step stays within 2% of the prior headline. The
 * Dec 8-11 week moved 12 such medians by at most 1.4%. Membership changes,
 * sign reversals, zero baselines, a missing headline on either side and a
 * ticker without a finite attribution still hold. */
export const RISK_MATERIALITY=0.02;
type Move=Staged["moves"][number];
/**
 * The beta step's limit: 10% of the prior headline, or 10% of a tenth of the prior close where that is larger
 * (moves.ts, moveBase, which the headline move over 10% is measured on too). A headline far below the price
 * (Freeport-McMoRan's $3.13 DCF against a $51.04 close on Dec 11, 2026) would otherwise hold on a beta step over
 * $0.31; measured on a tenth of the close it holds over $0.51. A move without a finite, positive prior close keeps the
 * headline alone. proposalReview applies the same limit.
 */
export const BETA_LIMIT=0.1, BETA_PRICE_FLOOR=PRICE_FLOOR;
export function betaLimit(m:{before:number;priorPrice?:number|null}) {
  return moveBase(m)*BETA_LIMIT;
}
/** Specialist and operating checks of a valued headline against the price. Each stays on the page and in the audit;
 * neither holds the release while the headline and the quote are present on both sides. A specialist's value against
 * its price (Progressive at 0.52x, Robinhood at 0.50x on Dec 11, 2026, against a 0.5x floor) moves with the quote alone. */
export const PRICE_CHECKS:readonly string[]=["output:dcfToPrice","specialist:valueToPrice"];
export function riskNoise(c:Pick<Coverage,"ticker"|"field"|"reason">,
  moves:readonly Pick<Move,"ticker"|"before"|"after"|"contributions">[]) {
  if(!(c.field==="peerBetaMedian" || c.field==="startingBeta") || c.reason!=="beta move over 10%")return false;
  const m=moves.find(x=>x.ticker===c.ticker);
  if(!m || m.before===null || m.after===null)return false;
  const betas=m.contributions.betas;
  return Number.isFinite(betas) && Math.abs(betas)<=Math.abs(m.before)*RISK_MATERIALITY;
}

export function explainChanges(stage: Pick<Staged,"coverageChanges"|"moves">,withheld:string[],
  reviews:readonly RiskReview[]=[]) {
  const holds:string[]=[];
  const open=(c:Coverage)=>!(isRiskField(c.field) && reviewed(reviews,c.ticker,c.field,c.before,c.after));
  const values=(before:string|number|null,after:string|number|null)=>" ("+shown(before)+" -> "+shown(after)+")";
  // A valuation acknowledgement names the beta contribution printed here.
  const attributed=(m:Move)=>values(m.before,m.after)+" betas "+shown(m.contributions.betas);
  // These transitions have independent statement, OLS and prior-close checks.
  // Changes to method, unsupported coverage losses and unexplained residuals
  // are never auto-cleared by a large-move threshold or an acknowledgement.
  for(const m of stage.moves) {
    const valuation=m.before!==null && m.after!==null &&
      reviewed(reviews,m.ticker,"valuation",m.before,m.after,m.contributions.betas);
    if(Math.abs(m.contributions.residual??0)>1e-6 || (m.before!=null && m.after!=null &&
        Object.keys(m.contributions).length!==5)) holds.push(m.ticker+" incomplete attribution");
    if(m.before!==null && m.after!==null && Math.abs(m.contributions.betas)>betaLimit({...m,before:m.before}) && !valuation)
      holds.push(m.ticker+" beta contribution over 10%"+attributed(m));
    if(withheld.includes(m.ticker) && m.after!==null)holds.push(m.ticker+" unresolved transaction displayed");
    for(const reason of m.reasons) {
      if(["price move over 10%","coverage state"].includes(reason))continue;
      // OLS verification proves the slopes, not the composition of the risk pool.
      // Hold if the beta step accounts for at least half the absolute headline
      // move, or an unreviewed starting or peer median beta moved it materially.
      if(reason==="headline move over 10%" && m.before!==null && m.after!==null) {
        const risk=stage.coverageChanges.some(c=>c.ticker===m.ticker && c.blocking &&
          (c.field==="peerBetaMedian" || c.field==="startingBeta") && open(c) && !riskNoise(c,stage.moves));
        const betaDriven=Math.abs(m.contributions.betas) >= Math.abs(m.after-m.before)/2;
        if(!risk && (!betaDriven || valuation))continue;
        holds.push(m.ticker+" "+reason+attributed(m));
        continue;
      }
      if(withheld.includes(m.ticker) && m.after===null && ["availability","method"].includes(reason))continue;
      holds.push(m.ticker+" "+reason);
    }
  }
  for(const c of stage.coverageChanges) {
    if(isRiskField(c.field)) {
      if(open(c) && !riskNoise(c,stage.moves))holds.push(c.ticker+" "+c.field+" "+c.reason+values(c.before,c.after));
      continue;
    }
    if(slopeNoise(c))continue;
    if(!c.blocking)continue;
    if(c.reason==="availability or reason changed" && c.after===null) continue;
    if(c.reason==="coverage changed" && c.before===null && c.after!==null)continue;
    if(c.field==="gate" && typeof c.after==="string" && PRICE_CHECKS.includes(c.after) &&
      stage.moves.some(m=>m.ticker===c.ticker && m.after!==null && m.before!==null && m.quote!==null)) continue;
    const note=limitations[c.ticker];
    if(withheld.includes(c.ticker) && note?.withhold && c.field==="valuation" && c.before===null &&
      c.reason==="availability or reason changed" && c.after===citedNote(note) &&
      stage.moves.some(m=>m.ticker===c.ticker && m.after===null))continue;
    holds.push(c.ticker+" "+c.field+" "+c.reason);
  }
  return holds;
}

export function priorClose(history:MarketHistory,prior:string,oldPrice:number) {
  const from=history.bars.find(b=>b.date===prior);
  const ratio=history.splits.filter(s=>s.date>prior).reduce((a,s)=>a*s.numerator/s.denominator,1);
  // Daily closes are stored to cents. Reconstruct the original basis on a split.
  assert(from && Math.abs(from.close*ratio-oldPrice)<=0.0051,history.symbol+" prior close mismatch");
}

async function main() {
  const {home,prior,run}=liveRun(),{session,friday,base}=run;
  assert(process.env.NODE_OPTIONS?.includes("offline.cjs")&&process.env.DEEP_LIVE_STAGE===process.cwd());
  const inputs=readJson(join(home,"live-inputs.json"));
  assert.equal(process.env.INPUT_HASH,digest(inputs));
  const collected=Run.parse(inputs.run);
  assert.deepEqual({...collected,collected:run.collected},run);
  assert.deepEqual(inputs.vintages,savedVintages());
  const {sec,updates,documents}:{sec:unknown;updates:Updates;documents:import("./eventEvidence").EventEvidence}=readJson(join(home,"mapped.json"));
  const {reports,events,counts,details}=checkActivity(sec,prior.date,session,documents);
  const previous=await readManifest();
  const members:typeof previous=inputs.members;
  const tickers=previous.entries.map(e=>e.ticker);
  const filingData=read<Updates>("reference/outside-filings");
  const peers=read<SavedPeers>("demo/peers").peers;
  const before=Object.fromEntries(tickers.map(t=>[t,read<CompanySnapshot>("demo/"+t)]));
  const snapshots=Object.fromEntries(tickers.map(t=>[t,before[t].financials]));
  assert.deepEqual(Object.keys(updates).sort(),reports.map(r=>r.symbol).sort());
  for(const report of reports) {
    const t=report.symbol, f=updates[t], rows=snapshots[t]?snapshots:filingData;
    checkMapped(t,f,rows[t],report,session);
    rows[t]=f;
    const member=members.entries.find(e=>e.ticker===t);
    if(member) member.capturedAt=f.source.retrievedAt;
  }
  const periods=Object.fromEntries(Object.entries(snapshots).map(([ticker,f])=>[ticker,f.source.latestFiledPeriod]));
  const expired=overrideHolds(periods);
  if(expired.length) throw new ReviewHold(expired.join(", "));
  const directory=join(home,"market-capture");
  const load=(name:string,hash:string)=>{
    const bytes=readFileSync(join(directory,name));
    assert.equal(sha(bytes),hash,name+" digest mismatch");
    return JSON.parse(bytes.toString());
  };
  const index=load("index.json",inputs.index);
  assert(index.complete && digest(index.run)===digest(collected));
  const market=new Map<string,MarketHistory>();
  for(const t of [...tickers,...Object.keys(peers),"^GSPC"]) {
    const name="market-"+(t==="^GSPC"?"_GSPC":t)+".json";
    const history:MarketHistory=load(name,index.files[name]);
    if(t!=="^GSPC")priorClose(history,prior.date,(before[t]??peers[t]).quote!.price);
    market.set(t,history);
  }
  const history=(t:string)=>market.get(t)!;
  const rates=YieldTable.parse(inputs.rates.rates);
  assert(inputs.rates.evidence.session===session && inputs.rates.evidence.observations.length===Object.keys(rates).length);
  const result=calculateSecurities({origin:"live",friday,previousSession:prior.date,prior:previous,members,
    sec:baseline,announcements:[],snapshots,outside:filingData,history,subsidiaries:inputs.subsidiaries,collected:run.collected});
  const regression=verifyRegressions(result,history,session);
  // A hold or note retires once this week's saved statements reflect its filing (filingReflected, plan P3): the issuer's
  // own 10-Q or 10-K whose figures run to a period ending on or after it, members' and outside peers' alike.
  const statements=Object.fromEntries(Object.entries({...filingData,...snapshots}).map(([t,f])=>[t,statementBasis(f)]));
  const staged=stageData(home,{...result,rates},prior,session,reports.some(r=>r.symbol in filingData)?filingData:undefined,
    {pending:events.pending,releases:events.filedBasis,statements});
  const {afterManifest:snapshot,financials,findings,coverageChanges,steps}=staged;
  // Every held value is the prior register's or the prior release's own headline, and every filing that left the
  // register was cleared (both rebuilt again in verifyProposal, from main's own release).
  verifyRegister(staged.register,staged.priorRegister,staged.priorHeadlines);
  verifyCleared(staged.register,staged.priorRegister,t=>statements[t] ?? null);
  // Issuers that left the register: by a reviewed decision or by their saved statements.
  const released=staged.priorRegister.issuers.map(i=>i.ticker).filter(t=>!staged.register.issuers.some(i=>i.ticker===t)).sort();
  const anomaly=withheldAnomaly(staged.register,staged.priorRegister);
  // Withheld issuers' models are compared too (stageData), so every valuation
  // hold below still applies to them. Only reviewed transaction withholds blank.
  const holds=explainChanges(staged,events.withheld,reviewsFor(session));
  if(holds.length) throw new ReviewHold("Unresolved moves: "+holds.join(", "));
  const tree=candidateTree(process.cwd(),base,tickers);
  assert(tree.changes.length>0 && snapshot.date===session && snapshot.key!==prior.key);
  const evidence={durationMs:Date.now()-Date.parse(collected.collected),run:collected,snapshot,prior,...tree,counts,details,regression,withheld:events.withheld,events:events.digest,
    eventReviews:events.reviews,inputs:digest(inputs),market:digest(result.hashes),sec:digest(sec),rates:inputs.rates.evidence,fx:inputs.subsidiaries.fx,
    references:inputs.vintages.referencePin,filings:reports.map(r=>r.reports[0].target),fallback:result.fallback,
    membership:members.source, issuers:baseline.length,quotes:market.size-1, minorityClaims:Object.keys(result.minorities.parents),
    splits:result.splits.map(s=>({ticker:s.ticker,events:s.events.filter(e=>e.date>prior.date)})).filter(s=>s.events.length),
    providers:weeklyPolicy.required,completed:staged.completed,rows:staged.moves,financialHash:digest(financials),
    financials:financials.counts,limitations:financials.limitations.length,coverageChanges,findings,steps,holds,
    register:staged.register,released};
  writeFileSync(join(home,"evidence.json"),JSON.stringify(evidence,null,2));
  const patch=execFileSync("git",["diff","--binary","--full-index","--no-ext-diff",base,tree.tree],{maxBuffer:350*1024*1024});
  writeFileSync(join(home,"data.patch"),patch,{flag:"wx"});
  const outputs={tree:tree.tree,snapshot:snapshot.id,key:snapshot.key,session,patch:sha(patch),prior:prior.id,
    evidence:sha(readFileSync(join(home,"evidence.json")))};
  for(const [key,value] of Object.entries(outputs))
    appendFileSync(process.env.GITHUB_OUTPUT!,key+"="+z.string().regex(/^[0-9a-f-]+$/).parse(value)+"\n");
  appendFileSync(process.env.GITHUB_STEP_SUMMARY!,[
    "### Friday "+session,"",market.size-1+" closes plus the index, "+regression.weekly+" weekly and "+regression.monthly+" monthly regressions.",
    counts.periodic+" periodic reports, "+details.distinctFilings+" event filings, "+counts.deferred+" deferred. Withheld for transactions "+(events.withheld.join(", ")||"none")+".",
    staged.register.issuers.length+" issuers withheld pending SEC review; "+staged.register.releases.length+" filings noted on the filed statements (listed below).",
    Object.entries(rates).map(([k,v])=>k+" "+v.asOf).join(", ")+".",
    financials.counts.companies+" reconciled companies, "+financials.limitations.length+" known limitations.",
    snapshot.reviewed+" reviewed briefs, "+snapshot.local+" rule-based updates. "+findings.length+" explained moves.",
    "Staged candidate "+snapshot.id+". The collection outcome below says what happens to it.","",
    registerSummary(staged.register,released,anomaly),
  ].join("\n"));
}
if(process.argv[1]===fileURLToPath(import.meta.url))void main().catch(error=>{recordHold(error); throw error;});
