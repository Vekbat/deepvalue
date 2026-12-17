import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { EdgarNotFoundError, RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { EdgarProvider } from "../../src/data/providers/edgar/provider";
import type { CompanyFinancials } from "../../src/data/model";
import { MarketManifest } from "../../src/data/marketStatus";
import { target } from "../../src/data/reference/exchangeCalendar";
import { digest, sha } from "../../src/data/contentDigest";
import { probeSec, probeActivity, SecProbeReport } from "./secProbe";
import { activityCounts, reportKey, reviewCounts } from "./secActivity";
import { reviewTransactions, type ReaderReview } from "./transactionReview";
import type { EventTarget } from "./submissionWindow";
import type { FilingWindow } from "../../src/data/providers/edgar/eligibility";
import { collectEventEvidence, secBlockPage, type EventEvidence } from "./eventEvidence";
import { assertFilingBasis } from "./filings";
import { ReviewHold, recordHold } from "./holds";
import { collectFunding } from "./fundingSchedule";
import { PendingFilings, pendingEvents, secReviewSummary, withheldAnomaly, workspaceTicker, type PendingEvent } from "./pendingFilings";
import { FilingDecisions, type FilingPacket, firstExhibit, ReaderPacket, ReaderRequests, retryKeys } from "./filingReader";
import { readerText } from "./filingReaderText";
import { filingAI } from "./policy";
import type { Activity } from "./secActivity";
import type { Unmapped } from "./containment";
import { IssuerDataError } from "../../src/data/providers/types";
import savedRegister from "../../src/data/universe/pending-filings.json";
import savedDecisions from "../../src/data/universe/filing-decisions.json";
import filingBasis from "./filingBasis.json";

/**
 * `prior` is the register of the published release: its filings stay pending until reviewed. `reader`, with the AI filing
 * reader on (plan Q1): the carried filings to read again and, in the stage, the reader's decisions (transactionReview.ts).
 */
export function checkActivity(raw:unknown,previous:string,session:string,documents:EventEvidence=[],summary?:string,
  prior:PendingFilings=PendingFilings.parse(savedRegister),reader?:ReaderReview) {
  const sec=SecProbeReport.parse(raw);
  assert(sec.success && sec.activity && sec.matched===sec.expected,"SEC identity verification incomplete");
  const a=sec.activity;
  assert(a.previous===previous && a.session===session && !a.interrupted && a.checked===a.expected && !a.failures.length,
    "Incomplete SEC submissions window");
  const counts=activityCounts(a);
  const details=reviewCounts(a);
  // A report whose facts were not read (a timeout or no request) is a gap in this week's coverage: retried, never contained.
  assert(!details.counts.interrupted && !details.counts["not-requested"],"Unreconciled periodic reports: a review was interrupted or not requested");
  const events=reviewTransactions(a,documents,prior,undefined,reader);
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
  return {reports,unmapped,reviewed,events,counts,details};
}

/**
 * This week's periodic reports, split into those the mapping step reads and those it does not (plan P4). An amended
 * periodic report still holds the whole release (owner decision D1). A 10-Q or 10-K whose balance sheet totals do not tie
 * in the SEC's Company Facts, or whose facts could not be read, and an issuer with more than one report in the week, are
 * not read: the issuer keeps its saved statements and is contained (containment.ts) until a later report is read.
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
    if(rows.some(r=>!/^(10-Q|10-K)$/.test(r.target.form)))
      throw new ReviewHold(symbol+" amendment or multiple reports require review");
    const ticker=workspaceTicker(symbol,rows[0].target.cik);
    const review=rows[0].review;
    // Two or more reports in a week: none is read, and each is kept, oldest first, so the next week's coverage finds every
    // one it lags on contained (secActivity.ts unreadReports). Facts that could not be read ("invalid", or conflicting
    // values: "exception") are a mapping failure; totals that differ or are not both reported ("failed", "missing"), a
    // failed tie.
    if(rows.length>1) for(const report of rows.map(r=>r.target).toSorted((x,y)=>x.accepted.localeCompare(y.accepted) ||
      x.accession.localeCompare(y.accession))) unmapped.push({ticker,subject:"multiple",report});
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
  assertFilingBasis(f,session);
  assert(f.identity.ticker===ticker && f.identity.cik===old.identity.cik && f.identity.cik===row.cik && f.currency===old.currency,
    ticker+" mapped statements are another issuer's or in another currency");
  if(f.source.latestFiledPeriod!==row.period || f.ltm.incomeStatement?.date!==row.period) return ticker+" mapped statements end on another period";
  if(!f.filings.some(x=>x.accession===row.accession && x.form===row.form && "accepted" in x && x.accepted===row.accepted))
    return ticker+" mapped statements do not cite the report";
  return null;
}

type Readable=ReturnType<typeof checkActivity>["reports"][number];
/**
 * Apply each report the mapping step read to the issuer's saved statements (`snapshots` for members, `outside` for
 * outside peers, both keyed by workspace ticker and changed in place), by CIK, never by the SEC's first symbol. A report
 * the step could not map (`failed`), or whose mapped statements do not reflect it, leaves the saved statements as they
 * were and is returned among `unmapped`, beside the reports that were not read at all (`untied`). Anything else, such
 * as statements missing for a report or mapped for another issuer, stops the stage.
 */
export function applyReports(filed:readonly Readable[],updates:Updates,failed:readonly Unmapped[],untied:readonly Unmapped[],
  snapshots:Updates,outside:Updates,session:string) {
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
  const applied:Readable[]=[];
  for(const report of reports) {
    const t=reportTicker(report), f=updates[t], rows=t in snapshots?snapshots:outside;
    assert(rows[t],t+" has no saved statements to map a report into");
    const mismatch=checkMapped(t,f,rows[t],report,session);
    if(mismatch) {
      console.error(t,"mapped report not applied:",mismatch);
      unmapped.push({ticker:t,subject:"mapping",report:report.reports[0].target});
      continue;
    }
    rows[t]=f;
    applied.push(report);
  }
  return {reports:applied,unmapped};
}

/** The published reader decisions (src/data/universe/filing-decisions.json) and the carried filings they mark to read again. */
export function readerRetry(prior:PendingFilings=PendingFilings.parse(savedRegister),published:unknown=savedDecisions) {
  return new Set(retryKeys(FilingDecisions.parse(published),pendingEvents(prior)));
}
/**
 * The carried filings this run reads again: none with the reader off, so a filing an earlier read withheld to be read
 * again stays withheld (transactionReview.ts) and the refresh goes on. Both the SEC step and the stage ask this.
 */
export const carriedRetry=(enabled:boolean,prior?:PendingFilings,published?:unknown)=>enabled ? readerRetry(prior,published) : new Set<string>();

const READER_DOCUMENT_LIMIT=1_000_000;
/**
 * The documents the AI filing reader reads for each candidate (plan Q1): the 8-K the SEC's submissions listing names as
 * the filing's primary document, and the first exhibit it links to in the filing's own folder (filingReader.ts
 * firstExhibit), as sec.gov serves them. A candidate whose documents cannot be read gets a packet saying why, and is
 * withheld. After three failures that are not a missing document, sec.gov is not asked again this run. `schema` is the
 * weekly reader's (ReaderPacket) unless the backtest collects every 8-K (FilingPacket).
 */
export async function collectReaderPackets(candidates:readonly PendingEvent[],client:Pick<RefreshEdgarClient,"getJson"|"getText">,
  schema:{parse(value:unknown):FilingPacket}=ReaderPacket):Promise<FilingPacket[]> {
  const packets:FilingPacket[]=[];
  let failures=0;
  const missing=(c:PendingEvent,reason:string)=>packets.push(schema.parse({symbol:c.symbol,ticker:c.ticker,event:c.event,
    eventDigest:digest({symbol:c.symbol,event:c.event}),missing:reason}));
  const byCik=new Map<string,PendingEvent[]>();
  for(const c of candidates) byCik.set(c.event.cik,[...byCik.get(c.event.cik) ?? [],c]);
  for(const [cik,rows] of byCik) {
    let recent:{accessionNumber:string[];primaryDocument:string[]};
    try {
      if(failures>=3) throw Error("stopped");
      const data=await client.getJson("https://data.sec.gov/submissions/CIK"+cik+".json",3600000);
      recent=z.object({filings:z.object({recent:z.object({accessionNumber:z.array(z.string()),primaryDocument:z.array(z.string())})})}).parse(data).filings.recent;
    } catch(error) {
      if(!(error instanceof Error && error.message==="stopped")) failures++;
      for(const c of rows) missing(c,failures>=3?"sec.gov did not answer; the reader did not fetch it":"the SEC submissions listing could not be read");
      continue;
    }
    for(const c of rows) {
      if(failures>=3) { missing(c,"sec.gov did not answer; the reader did not fetch it"); continue; }
      const folder="https://www.sec.gov/Archives/edgar/data/"+Number(c.event.cik)+"/"+c.event.accession.replaceAll("-","")+"/";
      const at=recent.accessionNumber.indexOf(c.event.accession);
      const name=at>=0?recent.primaryDocument[at]:undefined;
      if(!name || !/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.html?$/i.test(name)) { missing(c,"the SEC listing names no HTML document for it"); continue; }
      const load=async(file:string)=>{
        const body=await client.getText(folder+file,86400000);
        if(body.length>READER_DOCUMENT_LIMIT) throw new RangeError(file);
        if(secBlockPage(readerText(body).replaceAll("\n", " "))) throw Error("SEC block page");
        return {name:file,url:folder+file,body,sha256:sha(body)};
      };
      try {
        const primary=await load(name);
        const linked=firstExhibit(primary.body,c.event,name);
        const exhibit=linked?await load(linked):undefined;
        packets.push(schema.parse({symbol:c.symbol,ticker:c.ticker,event:c.event,eventDigest:digest({symbol:c.symbol,event:c.event}),
          primary,...(exhibit?{exhibit}:{})}));
      } catch(error) {
        if(error instanceof RangeError) missing(c,"a document is longer than the reader takes ("+READER_DOCUMENT_LIMIT+" characters)");
        else if(error instanceof EdgarNotFoundError) missing(c,"a document it links to is not on sec.gov");
        else { failures++; missing(c,"sec.gov did not serve its documents"); }
      }
    }
  }
  return packets.sort((x,y)=>x.eventDigest.localeCompare(y.eventDigest));
}

// The workflow supplies the SEC contact to this process alone. The live reader
// restricts its HTTP requests to SEC endpoints. Raw pages stay in runner temp.
async function main() {
  const base=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
  const {session,cutoff}=target(z.iso.date().parse(process.env.TARGET_FRIDAY));
  const home=process.env.RUNNER_TEMP;
  assert(home && session>base.date && new Date().toISOString()>=cutoff);
  const sec=await probeSec();
  if (!sec.success)throw Error(sec.error??"SEC unavailable");
  sec.activity=await probeActivity(base.date,session);
  const client=new RefreshEdgarClient({contactEmail:z.email().parse(process.env.SEC_CONTACT_EMAIL),
    cacheDir:join(home,"filings"),minIntervalMs:310,maxAttempts:3});
  const documents=await collectEventEvidence(sec.activity,client);
  // The AI filing reader (plan Q1), when on: until the stage applies its decisions every filing it reads is unresolved,
  // which maps a periodic report as withheld, and the summary lists it as withheld.
  const ai=filingAI(process.env);
  const retry=carriedRetry(ai.on);
  const {reports,unmapped,events,counts}=checkActivity(sec,base.date,session,documents,process.env.GITHUB_STEP_SUMMARY,undefined,
    ai.on?{retry,outcomes:new Map()}:undefined);
  const packets=ai.on?await collectReaderPackets(events.candidates,client):[];
  mkdirSync(join(home,"filing-reader"),{recursive:true,mode:0o700});
  writeFileSync(join(home,"filing-reader","requests.json"),JSON.stringify(ReaderRequests.parse({schema:1,session,enabled:ai.on,reason:ai.reason,
    retry:[...retry].sort(),packets})),{mode:0o600,flag:"wx"});
  if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,ai.on
    ? "AI filing reader: "+packets.length+" filing(s) to read ("+events.candidates.filter(c=>retry.has(c.symbol+"/"+c.event.accession)).length+
      " from earlier weeks, "+packets.filter(p=>p.missing).length+" without documents). Each stays withheld unless its read publishes or notes it.\n\n"
    : "AI filing reader off ("+ai.reason+"): a filing no rule covers takes the generic note.\n\n");
  console.log("SEC coverage",sec.matched,sec.activity.checked,counts,"Withheld",events.withheld,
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
      const mapped=await provider.getFinancials(ticker,{session,previousSession:base.date,reviewedEvents});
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
