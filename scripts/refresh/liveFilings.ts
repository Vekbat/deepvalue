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
  const reviewed=Object.values(filingBasis).flat();
  for(const {symbol,queue,reports:periodics} of reports) {
    const reviewedEvents=queue.map(e=>{
      const result=events.reviews.find(r=>r.symbol===symbol&&r.accession===e.accession);
      assert(result);
      if(result.disposition==="unresolved") {
        // A report can still be mapped while its issuer is withheld. The
        // valuation stays held until the event itself is reviewed.
        assert(events.pending.some(p=>p.symbol===symbol&&p.event.accession===e.accession),symbol+" unresolved event");
        const {cik,form,filed,accepted,period}=e;
        return {accession:e.accession,items:e.items.join(","),evidence:digest(result),disposition:"withheld" as const,
          cik,form,filed,accepted,period};
      }
      const known=reviewed.find(r=>r.accession===e.accession);
      if(known)return {...known,disposition:z.enum(["no-impact","reconciled"]).parse(known.disposition)};
      // A filing published on the filed statements with a cited note (filed-basis: a pending deal or a filing no rule
      // covers, D6) feeds no figure to the statements this report maps, so it maps as no impact, like a routine one, and
      // so does a Schedule 13G the issuer files about another company (no-impact, filingRules.ts).
      const routine = ["governance","product","declared","historical","registration","filed-basis","no-impact"].includes(result.disposition);
      assert(routine || result.periodicAccession, symbol+" requires filing reconciliation");
      return {accession:e.accession,items:e.items.join(","),evidence:digest(result),
        disposition:result.periodicAccession?"reconciled" as const:"no-impact" as const};
    });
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
