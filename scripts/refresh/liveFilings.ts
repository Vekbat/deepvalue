import assert from "node:assert/strict";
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
import { probeSec, probeActivity, SecProbeReport } from "./secProbe";
import { activityCounts, reviewCounts } from "./secActivity";
import { reviewTransactions } from "./transactionReview";
import type { EventTarget } from "./submissionWindow";
import type { FilingWindow } from "../../src/data/providers/edgar/eligibility";
import { collectEventEvidence, type EventEvidence } from "./eventEvidence";
import { assertFilingBasis } from "./filings";
import { ReviewHold, recordHold } from "./holds";
import { collectFunding } from "./fundingSchedule";
import { PendingFilings, registerSummary, withheldAnomaly } from "./pendingFilings";
import savedRegister from "../../src/data/universe/pending-filings.json";
import filingBasis from "./filingBasis.json";

/** `prior` is the register of the published release: its filings stay pending until reviewed. */
export function checkActivity(raw:unknown,previous:string,session:string,documents:EventEvidence=[],summary?:string,
  prior:PendingFilings=PendingFilings.parse(savedRegister)) {
  const sec=SecProbeReport.parse(raw);
  assert(sec.success && sec.activity && sec.matched===sec.expected,"SEC identity verification incomplete");
  const a=sec.activity;
  assert(a.previous===previous && a.session===session && !a.interrupted && a.checked===a.expected && !a.failures.length,
    "Incomplete SEC submissions window");
  const counts=activityCounts(a);
  const details=reviewCounts(a);
  assert.equal(counts.periodic,details.counts.tied,"Unreconciled periodic reports");
  const events=reviewTransactions(a,documents,prior);
  const listed=[...new Set(events.pending.map(p=>p.ticker))].map(ticker=>({
    ticker,held:prior.issuers.find(i=>i.ticker===ticker)?.held,
    events:events.pending.filter(p=>p.ticker===ticker).map(({symbol,event})=>({symbol,event}))}));
  if(summary) appendFileSync(summary,registerSummary({issuers:listed,
    releases:events.filedBasis.map(({ticker,symbol,event})=>({ticker,symbol,event}))},events.released,
    withheldAnomaly({issuers:listed},prior))+"\n");
  // Only a site-level condition holds the release; an issuer's own unresolved filing withholds that issuer (pending).
  if(summary && events.site.length) {
    const rows=events.site.map(s=>"    "+s.replace(/[^a-zA-Z0-9 /.,():_-]/g," ").slice(0,220));
    appendFileSync(summary,"### SEC review required before publication\n\n"+rows.join("\n")+"\n\n");
  }
  if(events.site.length)throw new ReviewHold(events.site.join("\n"));
  // Carried filings are reviewed again each week, alongside this week's.
  assert.equal(events.reviews.length,counts.events+events.carried);
  const reports=a.changes.filter(c=>c.reports.length);
  for(const {reports:rows,symbol} of reports)
    if(rows.length!==1 || !/^(10-Q|10-K)$/.test(rows[0].target.form))
      throw new ReviewHold(symbol+" amendment or multiple reports require review");
  return {reports,events,counts,details};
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
export function checkMapped(symbol:string,f:CompanyFinancials,old:CompanyFinancials,
  report:ReturnType<typeof checkActivity>["reports"][number],session:string) {
  const row=report.reports[0].target;
  assertFilingBasis(f,session);
  assert(f.identity.ticker===symbol && f.identity.cik===old.identity.cik && f.identity.cik===row.cik &&
    f.currency===old.currency && f.source.latestFiledPeriod===row.period && f.ltm.incomeStatement?.date===row.period &&
    f.filings.some(x=>x.accession===row.accession && x.form===row.form && "accepted" in x && x.accepted===row.accepted),
    symbol+" filing source, date, identity or currency mismatch");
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
  const {reports,events,counts}=checkActivity(sec,base.date,session,documents,process.env.GITHUB_STEP_SUMMARY);
  console.log("SEC coverage",sec.matched,sec.activity.checked,counts,"Withheld",events.withheld,
    "Pending review",[...new Set(events.pending.map(p=>p.ticker))]);
  const provider=new EdgarProvider(client);
  const updates:Updates={};
  for(const {symbol,queue,reports:periodics} of reports) {
    const reviewedEvents=mappingReviews(symbol,queue,events);
    console.log("Mapping periodic report",symbol);
    updates[symbol]=await provider.getFinancials(symbol,{session,previousSession:base.date,reviewedEvents});
    await collectFunding(updates[symbol],periodics[0].target,client);
  }
  writeFileSync(join(home,"mapped.json"),JSON.stringify({sec,updates,documents}),{mode:0o600,flag:"wx"});
}
if(process.argv[1]===fileURLToPath(import.meta.url)) void main().catch(e=>{
  recordHold(e);
  const message=e instanceof Error?e.message:"SEC request failed";
  console.error(message.includes("@")||message.includes("://")?"SEC mapping failed":message.slice(0,1600));
  process.exitCode=1;
});
