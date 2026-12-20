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
import { heldDue,type Release,reviewAgainst,splitIssue } from "./splitReview";
import { savedSplits } from "../universe/refreshLib";
import type { StockSplit } from "../../src/data/mapping/splits";
import { type MarketHistory } from "./marketData";
import { auditMapped } from "./mappingAudit";
import { applyReports,checkActivity,reportTicker,type Updates } from "./liveFilings";
import { contain,containmentSummary,type Decision,type Levels,type Unmapped,savedSourceIssue,unmappedIssue,verifyContainment } from "./containment";
import { PeriodicEntry } from "./submissionWindow";
import { liveRun,readJson } from "./liveMarket";
import { IDENTITY_EVIDENCE,IdentityEvidence,replayIdentities } from "./secProbe";
import { savedVintages } from "./vintages";
import { verifyRegressions } from "./verifyRegressions";
import { stageData } from "./stageData";
import { moveBase, operatorFindings, PRICE_FLOOR, requiredReasons } from "./moves";
import { candidateTree } from "./tree";
import { Run } from "./contract";
import baseline from "./issuer-baseline.json";
import { citedNote,limitations } from "../../src/data/universe/transactionNotes";
import { ReviewHold,recordHold } from "./holds";
import { carriedPath, carriedSummary, carryReasons, filingCarries, verifyCarried } from "./carried";
import { weeklyPolicy } from "./policy";
import { RISK_FIELDS,type RiskReview,reviewed,reviewsFor,shown } from "./riskReviews";
import { BETA_SUBJECT, type Check, isMember, PendingFilings, pendingPath, RECEIPT_ISSUERS, registerSummary, verifyRegister, withheldAnomaly } from "./pendingFilings";
import { verifyCleared } from "./transactionReview";
import { backedStatements } from "./coverage";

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

/**
 * One reason this run's comparison raises, in the words the step summary and the proposal print. `containment` is the
 * check the issuer's own model failed, which withholds that issuer at its last published value (plan P4, owner decision
 * D2, containment.ts). It is null where the reason holds the whole release: a shared or integrity failure (an attribution
 * that does not reconcile, a withheld issuer displayed, a membership change), anything about an outside peer, which has
 * no published value of its own but feeds the peer medians, and anything about the issuer the public receipt values.
 */
export type Issue = { ticker: string; text: string; containment: Omit<Check,"since"> | null };
export function reviewChanges(stage: Pick<Staged,"coverageChanges"|"moves">,withheld:string[],
  reviews:readonly RiskReview[]=[]):Issue[] {
  const issues:Issue[]=[];
  const add=(ticker:string,text:string,containment:Issue["containment"]=null)=>issues.push({ticker,text,
    containment:containment && isMember(ticker) && !RECEIPT_ISSUERS.includes(ticker) ? containment : null});
  const open=(c:Coverage)=>!(isRiskField(c.field) && reviewed(reviews,c.ticker,c.field,c.before,c.after));
  const values=(before:string|number|null,after:string|number|null)=>" ("+shown(before)+" -> "+shown(after)+")";
  // A valuation acknowledgement names the beta contribution printed here.
  const attributed=(m:Move)=>values(m.before,m.after)+" betas "+shown(m.contributions.betas);
  const beta=(subject:string)=>({kind:"beta" as const,subject});
  // These transitions have independent statement, OLS and prior-close checks.
  // Changes to method, unsupported coverage losses and unexplained residuals
  // are never auto-cleared by a large-move threshold or an acknowledgement.
  for(const m of stage.moves) {
    const valuation=m.before!==null && m.after!==null &&
      reviewed(reviews,m.ticker,"valuation",m.before,m.after,m.contributions.betas);
    if(Math.abs(m.contributions.residual??0)>1e-6 || (m.before!=null && m.after!=null &&
        Object.keys(m.contributions).length!==5)) add(m.ticker,m.ticker+" incomplete attribution");
    const overLimit=m.before!==null && m.after!==null && Math.abs(m.contributions.betas)>betaLimit({...m,before:m.before}) && !valuation;
    if(overLimit) add(m.ticker,m.ticker+" beta contribution over 10%"+attributed(m),beta("valuation"));
    // An integrity check, which holds the release: an issuer a reviewed decision withholds (a `withhold` row and its note)
    // whose model still shows a value. An unresolved filing is not one: it withholds only its issuer (the register).
    if(withheld.includes(m.ticker) && m.after!==null)add(m.ticker,m.ticker+" valued though a reviewed decision withholds it");
    // Every reason the move's own figures require (moves.ts requiredReasons), whatever reasons it was supplied with: a
    // comparison that leaves one out cannot leave out its containment.
    for(const reason of new Set([...m.reasons,...requiredReasons(m)])) {
      if(["price move over 10%","coverage state"].includes(reason))continue;
      // OLS verification proves the slopes, not the composition of the risk pool.
      // Hold if the beta step, in the move's direction, accounts for at least half
      // the headline move, or an unreviewed starting or peer median beta moved it materially.
      if(reason==="headline move over 10%" && m.before!==null && m.after!==null) {
        const risk=stage.coverageChanges.find(c=>c.ticker===m.ticker && c.blocking &&
          (c.field==="peerBetaMedian" || c.field==="startingBeta") && open(c) && !riskNoise(c,stage.moves));
        // Driven by the beta inputs: a beta step in the move's own direction, at least half of it. A step the other way
        // offset the move rather than drove it (review of 7290d3c3: $100 to $112 with -$7 from the betas).
        const betaDriven=Math.sign(m.contributions.betas)===Math.sign(m.after-m.before) &&
          Math.abs(m.contributions.betas) >= Math.abs(m.after-m.before)/2;
        if(!risk && (!betaDriven || valuation))continue;
        // The release reviews this hold on its own; a contained issuer gets one check per cause, worded for it: a beta
        // step over its own limit (the same check as above), a move over 10% the beta inputs drove though the step is
        // within its limit, or the open starting or peer median beta change (the same check as that change's).
        add(m.ticker,m.ticker+" "+reason+attributed(m),beta(overLimit?"valuation":betaDriven && !valuation?"headline":risk!.field));
        continue;
      }
      if(withheld.includes(m.ticker) && m.after===null && ["availability","method"].includes(reason))continue;
      add(m.ticker,m.ticker+" "+reason,modelCheck(m,reason));
    }
  }
  for(const c of stage.coverageChanges) {
    if(isRiskField(c.field)) {
      if(open(c) && !riskNoise(c,stage.moves))add(c.ticker,c.ticker+" "+c.field+" "+c.reason+values(c.before,c.after),beta(c.field));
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
    add(c.ticker,c.ticker+" "+c.field+" "+c.reason,coverageCheck(c));
  }
  return issues;
}
/** The check a headline transition fails, or null where it is not the issuer's own (an addition, a removal, an attribution). */
function modelCheck(m:Move,reason:string):Issue["containment"] {
  const state=(v:number|null)=>v===null?"unavailable":"available";
  if(reason==="availability") return {kind:"availability",subject:"value",from:state(m.before),to:state(m.after)};
  if(reason==="method" && m.methods && m.methods[0]!==m.methods[1])
    return {kind:"method",subject:"method",from:m.methods[0],to:m.methods[1]};
  if(reason==="sign reversal" || reason==="zero baseline") return {kind:"sign",subject:"value"};
  return null;
}
/** The check a blocking coverage change fails: a newly failed model check, a field the model can no longer value, a beta
 * regression or leverage basis. Anything else holds the release. */
function coverageCheck(c:Coverage):Issue["containment"] {
  if(c.field==="gate" && typeof c.after==="string" && c.reason==="new failed check" && /^[a-z]+:[A-Za-z0-9-]+$/.test(c.after))
    return {kind:"check",subject:c.after};
  if(c.reason==="availability or reason changed" && /^[A-Za-z][A-Za-z0-9 :._-]{0,79}$/.test(c.field))
    return {kind:"availability",subject:c.field};
  if(BETA_SUBJECT.test(c.field)) return {kind:"beta",subject:c.field};
  return null;
}
/** Every reason this run raises, in words: the whole-release holds and the contained issuers' failures alike. */
export function explainChanges(stage: Pick<Staged,"coverageChanges"|"moves">,withheld:string[],
  reviews:readonly RiskReview[]=[]) {
  return reviewChanges(stage,withheld,reviews).map(i=>i.text);
}

export function priorClose(history:MarketHistory,prior:string,oldPrice:number,confirmed:readonly StockSplit[]=history.splits) {
  const from=history.bars.find(b=>b.date===prior);
  const ratio=(splits:readonly StockSplit[])=>splits.filter(s=>s.date>prior).reduce((a,s)=>a*s.numerator/s.denominator,1);
  // Daily closes are stored to cents. Reconstruct the original basis on a split. A held split (splitReview.ts) may not be one
  // the source normalized its closes for: a spin-off's price adjustment listed as a split often is not.
  assert(from && [ratio(history.splits),ratio(confirmed)].some(r=>Math.abs(from.close*r-oldPrice)<=0.0051),
    history.symbol+" prior close mismatch");
}

async function main() {
  const {home,prior,run}=liveRun(),{session,friday,base}=run;
  assert(process.env.NODE_OPTIONS?.includes("offline.cjs")&&process.env.DEEP_LIVE_STAGE===process.cwd());
  const inputs=readJson(join(home,"live-inputs.json"));
  assert.equal(process.env.INPUT_HASH,digest(inputs));
  const collected=Run.parse(inputs.run);
  assert.deepEqual({...collected,collected:run.collected},run);
  assert.deepEqual(inputs.vintages,savedVintages());
  const {sec,updates,documents,failed}:{sec:unknown;updates:Updates;documents:import("./eventEvidence").EventEvidence;
    failed:Unmapped[]}=readJson(join(home,"mapped.json"));
  const {sec:secReport,reports:filed,unmapped:untied,events,counts,details}=checkActivity(sec,prior.date,session,documents);
  // The identity classification, replayed from the directory and successor pages the SEC step kept (secProbe.ts), which
  // the proposal verifier replays again from the same file.
  replayIdentities(secReport,IdentityEvidence.parse(readJson(join(home,IDENTITY_EVIDENCE))));
  const previous=await readManifest();
  const members:typeof previous=inputs.members;
  const tickers=previous.entries.map(e=>e.ticker);
  const filingData=read<Updates>("reference/outside-filings");
  // Main's own statements for the outside peers, which applyReports below changes in `filingData` (backedStatements).
  const publishedOutside=read<Updates>("reference/outside-filings");
  const peers=read<SavedPeers>("demo/peers").peers;
  const before=Object.fromEntries(tickers.map(t=>[t,read<CompanySnapshot>("demo/"+t)]));
  const snapshots=Object.fromEntries(tickers.map(t=>[t,before[t].financials]));
  // Main's release, which says which splits it reflects (splitReview.ts): the proposal verifier reads the same from main.
  const release:Release={company:t=>before[t]?.financials ?? null,outside:publishedOutside,peers};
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
    if(t!=="^GSPC")priorClose(history,prior.date,(before[t]??peers[t]).quote!.price,reviewAgainst(t,history.splits,prior.date,release).confirmed);
    market.set(t,history);
  }
  const history=(t:string)=>market.get(t)!;
  // Each security's splits against main's release: the run applies only those it confirms (splitReview.ts).
  const splitReview=(t:string)=>reviewAgainst(t,history(t).splits,prior.date,release);
  const rates=YieldTable.parse(inputs.rates.rates);
  assert(inputs.rates.evidence.session===session && inputs.rates.evidence.observations.length===Object.keys(rates).length);
  const calculate=(data:Updates)=>calculateSecurities({origin:"live",friday,previousSession:prior.date,prior:previous,members,
    sec:baseline,announcements:[],snapshots:data,outside:filingData,history,subsidiaries:inputs.subsidiaries,collected:run.collected,
    release});
  // Each report the mapping step read is applied, under its issuer's workspace; one it could not read, or that does not
  // match its filing here, leaves the issuer's saved statements as they were and contains the issuer (plan P4).
  const {reports,unmapped}=applyReports(filed,updates,
    z.array(z.object({ticker:z.string(),subject:z.literal("mapping"),report:PeriodicEntry})).parse(failed),untied,snapshots,filingData,session,{
      splits:t=>splitReview(t).confirmed,
      held:(t,f)=>heldDue(f,splitReview(t).held,session),
      audit:trial=>Object.keys(trial).length ? auditMapped(trial,{...calculate({...snapshots,...trial}),rates}) : new Map(),
    });
  for(const report of reports) {
    const member=members.entries.find(e=>e.ticker===reportTicker(report));
    if(member) member.capturedAt=snapshots[member.ticker].source.retrievedAt;
  }
  const periods=Object.fromEntries(Object.entries(snapshots).map(([ticker,f])=>[ticker,f.source.latestFiledPeriod]));
  // A member whose SEC identity is not confirmed, or whose reviewed mapping rule its statements have run past, is carried
  // forward from its last good release (carried.ts); an outside peer's or the receipt issuer's holds the release.
  const identity=carryReasons(secReport,periods);
  if(identity.release.length) throw new ReviewHold(identity.release.join(", "));
  const result=calculate(snapshots);
  // Keep rejected mappings off the data tree. The proposal hash binds them and the market inputs
  // needed to reproduce their adjustments, plus any new splits on otherwise unchanged statements.
  const rejected=Object.fromEntries(unmapped.filter(u=>Object.hasOwn(updates,u.ticker)).map(u=>[u.ticker,updates[u.ticker]]));
  const proof=new Set(result.splits.filter(s=>s.events.some(e=>e.date>prior.date)).map(s=>s.ticker));
  for(const row of unmapped) if(row.reconciliation) { proof.add(row.ticker); proof.add("^GSPC"); }
  // And every history whose splits the verifier must decide again (verifySplits): a held split still due on the issuer's
  // statements, and a split dated before main's release that this run restates a member for and main's statements do not
  // reflect (a reviewed decision to apply it).
  for(const t of Object.keys(result.held)) proof.add(t);
  for(const [t,{financials}] of Object.entries(result.snapshots))
    if(savedSplits(financials).some(s=>s.date<=prior.date && !savedSplits(before[t].financials).some(m=>m.date===s.date))) proof.add(t);
  const mapping={rejected,failed,hashes:result.hashes,histories:Object.fromEntries([...proof].map(t=>[t,history(t)]))};
  const regression=verifyRegressions(result,history,session);
  // A hold or note retires once this week's saved statements reflect its filing (filingReflected, plan P3): the issuer's
  // own 10-Q or 10-K whose figures run to a period ending on or after it, members' and outside peers' alike, as far as
  // main's statements or a report read this week back it (coverage.ts), exactly as the proposal verifier backs it.
  const readInto=Map.groupBy(reports,reportTicker);
  const savedIssues:Issue[]=[];
  const coverage=backedStatements({candidate:t=>snapshots[t] ?? filingData[t] ?? null,published:t=>before[t]?.financials ?? publishedOutside[t] ?? null,
    read:t=>(readInto.get(t) ?? []).map(r=>r.reports[0].target),session,
    invalidSaved:(ticker,reason)=>savedIssues.push(savedSourceIssue(ticker,reason))});
  const statements=Object.fromEntries(Object.keys({...filingData,...snapshots}).sort().flatMap(t=>{
    const backed=coverage(t);
    return backed ? [[t,backed] as const] : [];
  }));
  // Containment (plan P4): this run's failures in an issuer's own model or report withhold that issuer; a shared or
  // integrity failure, or more than 10 issuers or 3% of members newly contained, holds the release.
  const levelsFor=(gates:Record<string,string[]>):Levels=>({gates,statements:t=>statements[t] ?? null});
  const issuesFor=(compared:Pick<Staged,"moves"|"coverageChanges">)=>
    [...reviewChanges(compared,events.withheld,reviewsFor(session)),...unmapped.map(unmappedIssue),...savedIssues,...splitIssues];
  let decision:Decision|undefined, gates:Record<string,string[]>={};
  const published=PendingFilings.parse(read(pendingPath)), publishedStore=read(carriedPath);
  // A split this run holds contains its issuer for its share basis (splitReview.ts): a member is carried for it below.
  const splitIssues=Object.entries(result.held).flatMap(([t,splits])=>splits.map(split=>splitIssue(t,split,published)));
  // So is a member this run contains for its own filing data (an unread report, impossible source dates): carried.ts
  // filingCarries, from the same issues and coverage containment uses, as verifyProposal derives them.
  const filingContained=filingCarries(session,[...unmapped.map(unmappedIssue),...savedIssues,...splitIssues],published,
    levelsFor({}).statements,rejected);
  const carrying=carryReasons(secReport,periods,filingContained);
  // Newly carried issuers count toward the containment limit with the newly contained (containment.ts).
  const newlyCarried=Object.keys(carrying.reasons).filter(t=>!published.issuers.find(i=>i.ticker===t)?.carry).sort();
  const staged=stageData(home,{...result,rates},prior,session,reports.some(r=>reportTicker(r) in filingData)?filingData:undefined,
    {pending:events.pending,releases:events.filedBasis,statements},compared=>{
      gates=compared.gates;
      decision=contain(session,issuesFor(compared),published,levelsFor(gates),tickers.length,newlyCarried);
      if(decision.release.length) throw new ReviewHold("Unresolved moves: "+decision.release.join(", "));
      return decision.checks;
    },{reasons:carrying.reasons});
  const {afterManifest:snapshot,financials,coverageChanges,steps}=staged;
  // The operator's findings name no value this run computed for a withheld or contained issuer (audit N3); the unmasked
  // comparison is the evidence's `rows`, for the proposal verifier.
  const findings=operatorFindings(staged.moves,new Set(staged.register.issuers.map(i=>i.ticker)));
  // Every held value is the prior register's or the prior release's own headline, and every filing that left the
  // register was cleared (both rebuilt again in verifyProposal, from main's own release).
  verifyRegister(staged.register,staged.priorRegister,staged.priorHeadlines);
  verifyCleared(staged.register,staged.priorRegister,t=>statements[t] ?? null);
  // Issuers that left the register: by a reviewed decision or by their saved statements.
  const released=staged.priorRegister.issuers.map(i=>i.ticker).filter(t=>!staged.register.issuers.some(i=>i.ticker===t)).sort();
  const anomaly=withheldAnomaly(staged.register,staged.priorRegister);
  // Withheld issuers' models are compared too (stageData), so every check below still applies to them. Only reviewed
  // transaction withholds blank. The containment the register carries is rebuilt from the comparison, as verifyProposal
  // rebuilds it from the evidence: every issuer entering, staying in or leaving containment has its reason.
  // The carries and their stored values, rebuilt from the evidence and main's release as verifyProposal rebuilds them.
  const carried=verifyCarried({session,register:staged.register,prior:staged.priorRegister,sec:secReport,periods,contained:filingContained,
    store:staged.store,priorStore:publishedStore,sources:staged.sources});
  assert.deepEqual(carried.newly,newlyCarried,"Newly carried issuers differ from the stage's");
  const contained=verifyContainment(staged.register,staged.priorRegister,issuesFor(staged),levelsFor(gates),tickers.length,carried.newly);
  assert.deepEqual(contained,decision,"Containment differs from the stage's");
  const holds=contained.release;
  const tree=candidateTree(process.cwd(),base,tickers);
  assert(tree.changes.length>0 && snapshot.date===session && snapshot.key!==prior.key);
  // The documents this week's review screened (eventEvidence.ts), for the proposal verifier to replay the whole review;
  // bound by hash below.
  const documentBytes=Buffer.from(JSON.stringify(documents));
  writeFileSync(join(home,"filing-documents.json"),documentBytes,{flag:"wx"});
  const evidence={mapping,durationMs:Date.now()-Date.parse(collected.collected),run:collected,snapshot,prior,...tree,counts,details,regression,withheld:events.withheld,events:events.digest,
    eventReviews:events.reviews,inputs:digest(inputs),market:digest(result.hashes),sec:digest(sec),rates:inputs.rates.evidence,fx:inputs.subsidiaries.fx,
    references:inputs.vintages.referencePin,filings:reports.map(r=>r.reports[0].target),fallback:result.fallback,
    membership:members.source, issuers:baseline.length,quotes:market.size-1, minorityClaims:Object.keys(result.minorities.parents),
    splits:result.splits.map(s=>({ticker:s.ticker,events:s.events.filter(e=>e.date>prior.date)})).filter(s=>s.events.length),
    providers:weeklyPolicy.required,completed:staged.completed,rows:staged.moves,financialHash:digest(financials),
    financials:financials.counts,limitations:financials.limitations.length,coverageChanges,findings,steps,holds,
    register:staged.register,released,documents:sha(documentBytes),containment:{...containmentEvidence(contained,unmapped,gates,staged.priorRegister,staged.register),
      failed:unmapped.slice(untied.length),sec},carried:{periods,newly:carried.newly,issuers:Object.keys(carried.carries),contained:Object.keys(filingContained)}};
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
    staged.register.issuers.length+" issuers withheld ("+Object.keys(contained.checks).length+" for a failed model check, "+
      contained.newly.length+" newly); "+staged.register.releases.length+" filings noted on the filed statements (listed below).",
    Object.entries(rates).map(([k,v])=>k+" "+v.asOf).join(", ")+".",
    financials.counts.companies+" reconciled companies, "+financials.limitations.length+" known limitations.",
    snapshot.reviewed+" reviewed briefs, "+snapshot.local+" rule-based updates. "+findings.length+" explained moves.",
    "Staged candidate "+snapshot.id+". The collection outcome below says what happens to it.","",
    registerSummary(staged.register,released,anomaly),
    containmentSummary(contained),
    carriedSummary(carried.carries,session),
  ].join("\n"));
}

/**
 * What the proposal verifier needs to rebuild this run's containment besides the comparison (verifyProposal.ts): the
 * reports the mapping did not read, and each failing check of every issuer a check containment names on either side.
 */
export function containmentEvidence(decision:Decision,unmapped:readonly Unmapped[],gates:Readonly<Record<string,readonly string[]>>,
  prior:PendingFilings,register:PendingFilings) {
  const named=[...new Set([...prior.issuers,...register.issuers].filter(i=>i.checks?.some(c=>c.kind==="check")).map(i=>i.ticker))].sort();
  // Who entered, stayed and left, with the rule that applied: never the comparison's text, which names this run's values.
  return {newly:decision.newly,entered:decision.entered.map(({ticker,check})=>({ticker,check})),
    kept:decision.kept.map(({ticker,check,reason})=>({ticker,check,reason:reason.startsWith("raised again") ? "raised again this run" : reason})),
    released:decision.released,unmapped,gates:Object.fromEntries(named.map(t=>[t,gates[t] ?? []]))};
}
if(process.argv[1]===fileURLToPath(import.meta.url))void main().catch(error=>{recordHold(error); throw error;});
