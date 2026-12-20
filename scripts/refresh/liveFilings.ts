import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { EdgarProvider } from "../../src/data/providers/edgar/provider";
import type { CompanyFinancials } from "../../src/data/model";
import { MarketManifest } from "../../src/data/marketStatus";
import { target } from "../../src/data/reference/exchangeCalendar";
import { digest } from "../../src/data/contentDigest";
import { IDENTITY_EVIDENCE, IdentityEvidence, probeSec, probeActivity, probeSuccessors, replayIdentities, SecProbeReport } from "./secProbe";
import { activityCounts, reportKey, reviewCounts, windowComplete } from "./secActivity";
import { carryReasons, identityCiks, verifyCarriedActivity } from "./carried";
import { carryReasonText } from "../../src/data/universe/filingHolds";
import { reviewTransactions } from "./transactionReview";
import type { EventTarget } from "./submissionWindow";
import type { FilingWindow } from "../../src/data/providers/edgar/eligibility";
import { collectEventEvidence, type EventEvidence } from "./eventEvidence";
import { backedCoverage } from "./coverage";
import { pastRule } from "./overrideGuards";
import { pastReviewText } from "./reviewedFigures";
import { auditMapped, type Finding } from "./mappingAudit";
import { applyMarketSplits } from "../universe/prices";
import { savedSplits } from "../universe/refreshLib";
import type { StockSplit } from "../../src/data/mapping/splits";
import { Audit, statements } from "./reconcileStatements";
import { assertFilingBasis } from "./filings";
import { ReviewHold, recordHold } from "./holds";
import { collectFunding } from "./fundingSchedule";
import { type HeldSplit, PendingFilings, secReviewSummary, withheldAnomaly, workspaceTicker } from "./pendingFilings";
import type { Activity } from "./secActivity";
import type { Unmapped } from "./containment";
import { IssuerDataError } from "../../src/data/providers/types";
import savedRegister from "../../src/data/universe/pending-filings.json";
import filingBasis from "./filingBasis.json";

/** `prior` is the register of the published release: its filings stay pending until reviewed. */
export function checkActivity(raw:unknown,previous:string,session:string,documents:EventEvidence=[],summary?:string,
  prior:PendingFilings=PendingFilings.parse(savedRegister)) {
  const sec=SecProbeReport.parse(raw);
  assert(sec.success && sec.activity && sec.matched+sec.blockers.length===sec.expected,"SEC identity verification incomplete");
  // A symbol the directory no longer confirms carries its issuer forward (carried.ts); only an outside peer's or the
  // receipt issuer's holds the release. Their submissions, and only theirs, were left unread.
  const identity=carryReasons(sec);
  if(identity.release.length)throw new ReviewHold(identity.release.join("\n"));
  verifyCarriedActivity(sec,prior);
  const a=sec.activity;
  assert(a.previous===previous && a.session===session && windowComplete(a),"Incomplete SEC submissions window");
  const counts=activityCounts(a);
  const details=reviewCounts(a);
  // A report whose facts were not read (a timeout or no request) is a gap in this week's coverage: retried, never contained.
  assert(!details.counts.interrupted && !details.counts["not-requested"],"Unreconciled periodic reports: a review was interrupted or not requested");
  const events=reviewTransactions(a,documents,prior);
  const listed=[...new Set(events.pending.map(p=>p.ticker))].map(ticker=>({
    ticker,held:prior.issuers.find(i=>i.ticker===ticker)?.held,
    events:events.pending.filter(p=>p.ticker===ticker).map(({symbol,event})=>({symbol,event}))}));
  // SEC review only: containment is settled by the stage, so nothing here says who publishes.
  if(summary) appendFileSync(summary,secReviewSummary(listed,events.filedBasis.map(({ticker,symbol,event})=>({ticker,symbol,event})),
    events.released,withheldAnomaly({issuers:listed},{issuers:prior.issuers.filter(i=>i.events.length)}))+"\n");
  // Only a site-level condition holds the release; an issuer's own unresolved filing withholds that issuer (pending).
  if(summary && events.site.length) {
    const rows=events.site.map(s=>"    "+s.replace(/[^a-zA-Z0-9 /.,():_-]/g," ").slice(0,220));
    appendFileSync(summary,"### SEC review required before publication\n\n"+rows.join("\n")+"\n\n");
  }
  if(events.site.length)throw new ReviewHold(events.site.join("\n"));
  // Carried filings are reviewed again each week, alongside this week's.
  assert.equal(events.reviews.length,counts.events+events.carried);
  const {reports,unmapped,reviewed}=readableReports(a.changes);
  if(summary && sec.identities?.length) appendFileSync(summary,["### SEC identities not confirmed · "+sec.identities.length,"",
    ...sec.identities.map(i=>"- "+carryReasonText({kind:"identity",symbol:i.ticker,cik:i.cik,listed:i.listed,filing:i.filing}).replace(/[^a-zA-Z0-9 /.,();:'&_-]/g," ")),"",
    "Each issuer is carried forward from its last good release, flagged, and its SEC filings wait for a reviewed identity "+
    "(issuer-baseline.json). See docs/market-refresh.md, Carried issuers.",""].join("\n")+"\n");
  return {sec,reports,unmapped,reviewed,events,counts,details};
}

/**
 * This week's periodic reports, split into those the mapping step reads and those it does not (plan P4). A 10-Q or 10-K
 * whose balance sheet totals do not tie in the SEC's Company Facts, or whose facts could not be read, an issuer with more
 * than one report in the week, and an amended or transition report (10-K/A, 10-Q/A, 10-KT, 10-QT and their amendments;
 * owner policy Dec 20 2026, which replaces decision D1's whole-release hold), are not read: the issuer keeps its saved
 * statements and is contained (containment.ts), and a member is carried forward from its last good release (carried.ts),
 * until a later report is read. The receipt issuer's still holds the release (containment.ts).
 */
export function readableReports(changes:Activity["changes"]) {
  const reports=changes.filter(c=>c.reports.length);
  const readable:typeof reports=[];
  const unmapped:Unmapped[]=[];
  // Every report and its review, for the proposal verifier (verifyProposal.ts verifyReports).
  const reviewed=reports.flatMap(({symbol,reports:rows})=>rows.map(({target,review})=>({ticker:workspaceTicker(symbol,target.cik),
    accession:target.accession,review:typeof review==="string"?review:review.balance})));
  for(const change of reports) {
    const {reports:rows,symbol}=change;
    const ticker=workspaceTicker(symbol,rows[0].target.cik);
    const review=rows[0].review;
    // Two or more reports in a week: none is read, and each is kept, oldest first, so the next week's coverage finds every
    // one it lags on contained (secActivity.ts unreadReports). Facts that could not be read ("invalid", or conflicting
    // values: "exception") are a mapping failure; totals that differ or are not both reported ("failed", "missing"), a
    // failed tie.
    if(rows.length>1) for(const report of rows.map(r=>r.target).toSorted((x,y)=>x.accepted.localeCompare(y.accepted) ||
      x.accession.localeCompare(y.accession))) unmapped.push({ticker,subject:/^10-[KQ]$/.test(report.form)?"multiple":"form",report});
    // An amended or transition report is never read automatically: its issuer keeps the statements it has.
    else if(!/^10-[KQ]$/.test(rows[0].target.form)) unmapped.push({ticker,subject:"form",report:rows[0].target});
    else if(typeof review==="string" || review.balance==="exception")
      unmapped.push({ticker,subject:"mapping",report:rows[0].target});
    else if(review.balance!=="tied") unmapped.push({ticker,subject:"tie",report:rows[0].target});
    else readable.push(change);
  }
  return {reports:readable,unmapped,reviewed};
}
/** The workspace a report's issuer is saved under, by its CIK: Alphabet files as GOOG and is saved as GOOGL, Fox as FOX
 * and News Corp as NWS, saved as FOXA and NWSA (workspaceTicker). An outside peer keeps its own symbol. */
export const reportTicker=(report:{symbol:string;reports:readonly {target:{cik:string}}[]})=>
  workspaceTicker(report.symbol,report.reports[0].target.cik);

/**
 * A mapping failure the step contains its issuer for (plan P4): only a condition of the issuer's own SEC data, raised as
 * IssuerDataError (an unbalanced instance, conflicting facts, a report's facts not yet published). Anything else stops the
 * step to be fixed or retried: an outage or exhausted retries, a response that is not the document asked for, a review
 * hold, and any other error, a plain Error included (review of 7290d3c3: a reversed filing window was contained).
 */
export function containedFailure(error:unknown):boolean {
  return error instanceof IssuerDataError;
}

export type Updates = Record<string,CompanyFinancials>;
type Mapped = NonNullable<FilingWindow["reviewedEvents"]>[number];
/**
 * How a periodic report's mapping reads each event filing queued in its window (EdgarProvider's reviewedEvents). An
 * unresolved event, or one a decision withholds, maps as withheld: enough evidence to map the statements, never clearance
 * to publish a valuation. A reconciliation on file (filingBasis.json) is used as recorded. Any other decision this week's
 * review holds, by a standing rule, the document screen or a reviewer's row in reviewedEvents.ts (guidance, share-record,
 * pending, no-impact and the rest), settles the event for mapping: none feeds a figure to the statements the report maps,
 * so it maps as no impact, or as reconciled where the review names the superseding report (audit I4: only a fixed list of
 * dispositions was accepted, so a valid recorded decision stopped the mapping step with "requires filing reconciliation").
 */
export function mappingReviews(symbol:string,queue:readonly EventTarget[],
  events:Pick<ReturnType<typeof reviewTransactions>,"reviews"|"pending">,
  reviewed:readonly {accession:string;items:string;evidence:string;disposition:string}[]=Object.values(filingBasis).flat()):Mapped[] {
  return queue.map(e=>{
    const result=events.reviews.find(r=>r.symbol===symbol&&r.accession===e.accession);
    assert(result,symbol+" "+e.accession+" has no review this week");
    const {cik,form,filed,accepted,period}=e;
    const withheld={accession:e.accession,items:e.items.join(","),evidence:digest(result),disposition:"withheld" as const,
      cik,form,filed,accepted,period};
    if(result.disposition==="unresolved") {
      // A report can still be mapped while its issuer is withheld. The
      // valuation stays held until the event itself is reviewed.
      assert(events.pending.some(p=>p.symbol===symbol&&p.event.accession===e.accession),symbol+" unresolved event");
      return withheld;
    }
    const known=reviewed.find(r=>r.accession===e.accession);
    if(known) return {...known,disposition:z.enum(["no-impact","reconciled"]).parse(known.disposition)};
    if(result.disposition==="withhold") return withheld;
    return {accession:e.accession,items:e.items.join(","),evidence:digest(result),
      disposition:result.periodicAccession?"reconciled" as const:"no-impact" as const};
  });
}
/**
 * Whether the statements the mapping step read (`f`) are this report's, for the issuer's workspace `ticker`: the same
 * company, currency and filing basis as its saved statements (`old`), or the stage stops. Returns why they do not reflect
 * the report itself (its period or accession is not the one read), which leaves the saved statements as they were and
 * contains the issuer, or null when they do.
 */
export function checkMapped(ticker:string,f:CompanyFinancials,old:CompanyFinancials,
  report:ReturnType<typeof checkActivity>["reports"][number],session:string):string|null {
  const row=report.reports[0].target;
  assert(f.identity.ticker===ticker && f.identity.cik===old.identity.cik && f.identity.cik===row.cik && f.currency===old.currency,
    ticker+" mapped statements are another issuer's or in another currency");
  // A reviewed mapping rule applies through one period (overrideGuards.ts pinnedPeriods): a report for any other waits for
  // the rule to be reviewed, and the saved statements stay main's. The member is contained and carried (carried.ts).
  const past=pastRule(ticker,row);
  if(past) return past;
  // So does a report past hand-reviewed figures tied to a filing period (reviewedFigures.ts): read, it would stop the
  // whole release at their check; unread, the issuer is carried until the figures are reviewed for the new statements.
  const stale=pastReviewText(ticker,row,f);
  if(stale) return stale;
  try {
    backedCoverage(ticker,f,old,[row],session);
  } catch(error) {
    if(error instanceof IssuerDataError) return error.message;
    throw error;
  }
  assertFilingBasis(f,session);
  return null;
}

/**
 * The reconciliation findings a member's mapped statements (`f`) raise that its saved statements (`old`) do not, as
 * "gate period": each a statement the reconciliation (reconcile.ts, reconcileStatements.ts `statements`) would stop the
 * whole release on, because no reviewed exception on record (reconcileLimits.ts `known`) matches it. A new period's
 * unexplained cash movement needs a new exception, and a report can change the fingerprint of one on record (the
 * statement set a history gate exception pins, the latest balance sheet, the sources of the latest annual cash lines).
 */
function statementFindings(ticker:string,f:CompanyFinancials,old:CompanyFinancials):Finding[] {
  const findings=(c:CompanyFinancials)=>{
    const a=new Audit(ticker,c.ltm.incomeStatement?.date ?? "");
    statements(a,c);
    return a.issues.map(({gate,period})=>({gate,period}));
  };
  const before=findings(old);
  return findings(f).filter(i=>!before.some(b=>b.gate===i.gate && b.period===i.period));
}

export function newExceptions(ticker:string,f:CompanyFinancials,old:CompanyFinancials):string[] {
  return [...new Set(statementFindings(ticker,f,old).map(i=>i.gate+" "+i.period))].sort();
}

export function adjustedMapping(f:CompanyFinancials,old:CompanyFinancials,session:string,splits:readonly StockSplit[]) {
  const financials=structuredClone(f);
  applyMarketSplits({financials,quote:null},[...savedSplits(old),...splits],session);
  return financials;
}

type Readable=ReturnType<typeof checkActivity>["reports"][number];
/**
 * Apply each report the mapping step read to the issuer's saved statements (`snapshots` for members, `outside` for
 * outside peers, both keyed by workspace ticker and changed in place), by CIK, never by the SEC's first symbol. A report
 * the step could not map (`failed`), or whose mapped statements do not reflect it, leaves the saved statements as they
 * were and is returned among `unmapped`, beside the reports that were not read at all (`untied`). Anything else, such
 * as statements missing for a report or mapped for another issuer, stops the stage. A member's mapping is restated for the
 * splits the run confirms (`options.splits`, splitReview.ts); one whose statements a held split is still due on
 * (`options.held`) is not read either: the member is carried for the split with main's statements, which it would change.
 */
export function applyReports(filed:readonly Readable[],updates:Updates,failed:readonly Unmapped[],untied:readonly Unmapped[],
  snapshots:Updates,outside:Updates,session:string,options?:{
    splits:(ticker:string)=>readonly StockSplit[];
    held?:(ticker:string,financials:CompanyFinancials)=>readonly HeldSplit[];
    audit:(mapped:Updates)=>Map<string,Finding>;
  }) {
  const unmapped:Unmapped[]=[...untied];
  for(const row of failed) {
    // By issuer and accession: co-registrants file one accession under each of their CIKs.
    const report=filed.find(r=>reportKey(r.reports[0].target)===reportKey(row.report));
    assert(report && !(reportTicker(report) in updates) && reportTicker(report)===row.ticker && row.subject==="mapping" &&
      isDeepStrictEqual(row.report,report.reports[0].target),row.ticker+" mapping failure names no report this week");
    unmapped.push(row);
  }
  const reports=filed.filter(r=>reportTicker(r) in updates);
  assert.deepEqual(Object.keys(updates).sort(),reports.map(reportTicker).sort(),"Mapped statements differ from the reports read");
  assert.equal(reports.length+unmapped.length-untied.length,filed.length,"A report this week was neither mapped nor failed");
  const eligible:Readable[]=[];
  const trial:Updates={};
  const reject=(report:Readable,reconciliation?:Finding)=>{
    const ticker=reportTicker(report),target=report.reports[0].target;
    if(reconciliation) console.error(ticker,"needs a reviewed reconciliation exception",reconciliation);
    unmapped.push({ticker,subject:"mapping",report:target,...(reconciliation && {reconciliation})});
  };
  for(const report of reports) {
    const t=reportTicker(report), f=updates[t], rows=t in snapshots?snapshots:outside;
    assert(rows[t],t+" has no saved statements to map a report into");
    const mismatch=checkMapped(t,f,rows[t],report,session);
    if(mismatch) {
      console.error(t,"mapped report not applied:",mismatch);
      reject(report);
      continue;
    }
    // Keep outside filings on the same basis as their frozen peer entry too.
    const [split]=options?.held?.(t,f) ?? [];
    if(split) {
      console.error(t,"mapped report not applied: share split effective",split.date,"is held");
      reject(report);
      continue;
    }
    if(rows===snapshots) {
      const adjusted=adjustedMapping(f,rows[t],session,options?.splits(t) ?? []);
      const [finding]=statementFindings(t,adjusted,rows[t]);
      if(finding) {
        reject(report,finding);
        continue;
      }
      trial[t]=adjusted;
    } else outside[t]=f;
    eligible.push(report);
  }
  const findings=(options?.audit ?? auditMapped)(trial);
  const applied=eligible.filter(report=>{
    const t=reportTicker(report), finding=findings.get(t);
    if(finding) { reject(report,finding); return false; }
    if(t in trial) snapshots[t]=isDeepStrictEqual(trial[t],updates[t]) ? updates[t] : trial[t];
    return true;
  });
  return {reports:applied,unmapped};
}

export function mappingStart(activity: { previous: string; resumed?: { symbol: string; previous: string }[] }, symbol: string) {
  return activity.resumed?.find(r => r.symbol === symbol)?.previous ?? activity.previous;
}

// The workflow supplies the SEC contact to this process alone. The live reader
// restricts its HTTP requests to SEC endpoints. Raw pages stay in runner temp.
async function main() {
  const base=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
  const {session,cutoff}=target(z.iso.date().parse(process.env.TARGET_FRIDAY));
  const home=process.env.RUNNER_TEMP;
  assert(home && session>base.date && new Date().toISOString()>=cutoff);
  // The bytes the identity comparison read, kept for the stage and the proposal verifier to replay it (IdentityEvidence).
  let directory:Uint8Array|undefined;
  const successors:Record<string,string>={};
  const sec=await probeSec(fetch,undefined,bytes=>{directory=bytes;});
  if (!sec.success)throw Error(sec.error??"SEC unavailable");
  // An outside peer's or the receipt issuer's identity holds the release before any filing is read; a member's carries it.
  const identity=carryReasons(sec);
  if(identity.release.length)throw new ReviewHold(identity.release.join("\n"));
  sec.identities=await probeSuccessors(sec.identities ?? [],fetch,(cik,bytes)=>{successors[cik]=Buffer.from(bytes).toString("base64");});
  assert(directory,"SEC directory not kept");
  const identityEvidence=IdentityEvidence.parse({directory:Buffer.from(directory).toString("base64"),successors});
  replayIdentities(sec,identityEvidence);
  writeFileSync(join(home,IDENTITY_EVIDENCE),JSON.stringify(identityEvidence),{mode:0o600,flag:"wx"});
  // An issuer read again after an identity carry is read from the release it was last read through (resumedWindows).
  sec.activity=await probeActivity(base.date,session,fetch,identityCiks(sec));
  const client=new RefreshEdgarClient({contactEmail:z.email().parse(process.env.SEC_CONTACT_EMAIL),
    cacheDir:join(home,"filings"),minIntervalMs:310,maxAttempts:3});
  const documents=await collectEventEvidence(sec.activity,client);
  const {reports,unmapped,events,counts}=checkActivity(sec,base.date,session,documents,process.env.GITHUB_STEP_SUMMARY);
  console.log("SEC coverage",sec.matched,sec.activity.checked,counts,"Carried",sec.activity.carried ?? [],"Withheld",events.withheld,
    "Pending review",[...new Set(events.pending.map(p=>p.ticker))],"Reports not read",unmapped.map(u=>u.ticker+" "+u.subject));
  const provider=new EdgarProvider(client);
  const updates:Updates={};
  // A report the mapping cannot read contains its issuer (plan P4); a source outage stops the step, to be retried.
  const failed:Unmapped[]=[];
  for(const report of reports) {
    const {symbol,queue,reports:periodics}=report;
    // Mapped and saved under the issuer's workspace (GOOGL for Alphabet's GOOG): its saved statements carry that symbol.
    const ticker=reportTicker(report);
    const reviewedEvents=mappingReviews(symbol,queue,events);
    console.log("Mapping periodic report",symbol,ticker);
    try {
      const mapped=await provider.getFinancials(ticker,{session,previousSession:mappingStart(sec.activity,symbol),reviewedEvents});
      await collectFunding(mapped,periodics[0].target,client);
      updates[ticker]=mapped;
    } catch(error) {
      if(!containedFailure(error)) throw error;
      const message=(error as Error).message;
      console.error(ticker,"report not read:",message.includes("@")||message.includes("://")?"mapping failed":message.slice(0,400));
      failed.push({ticker,subject:"mapping",report:periodics[0].target});
    }
  }
  writeFileSync(join(home,"mapped.json"),JSON.stringify({sec,updates,documents,failed}),{mode:0o600,flag:"wx"});
}
if(process.argv[1]===fileURLToPath(import.meta.url)) void main().catch(e=>{
  recordHold(e);
  const message=e instanceof Error?e.message:"SEC request failed";
  console.error(message.includes("@")||message.includes("://")?"SEC mapping failed":message.slice(0,1600));
  process.exitCode=1;
});
