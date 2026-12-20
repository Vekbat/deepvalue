import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { buildSnapshot } from "../../src/terminal/data";
import { LISTED_SUBSIDIARIES } from "./minorities";
import { marketManifest } from "./manifest";
import { outsidePeers } from "../../src/workspace/peers";
import { captureMarket, marketSummary } from "./marketCapture";
import { SecProbeReport } from "./secProbe";
import { filingInterval, publicComparison, rateSummary } from "./diagnostics";
import { activityCounts, reviewCounts } from "./secActivity";
import { carryReasons } from "./carried";
import { MarketManifest, MarketStatus } from "../../src/data/marketStatus";
import { freshness, target } from "../../src/data/reference/exchangeCalendar";
import { Run, modes } from "./contract";
import { validateDisclosures } from "./disclosures";
import { fetchTreasury, Transient } from "./sources";
import { controls } from "./policy";
import { probeRates } from "./rateProbe";

const references = z.object({
  yields: z.record(z.string(), z.object({ asOf: z.iso.date() })),
  listedMinorities: z.object({
    parents: z.record(z.string(), z.object({
      priceDate: z.iso.date(), currency: z.string(), fxDate: z.iso.date().nullish(),
    })),
  }),
  betas: z.object({
    betas: z.record(z.string(), z.object({ monthly: z.object({ end: z.string() }).optional() })),
  }),
});

export function parseReferenceCoverage(input: unknown) {
  const { yields, listedMinorities, betas } = references.parse(input);
  return {
    monthly: Object.values(betas.betas).filter(s => s.monthly).length,
    subsidiaries: Object.keys(listedMinorities.parents).length,
    currencies: Object.fromEntries(Object.entries(yields).map(([ticker, row]) => [ticker, row.asOf])),
  };
}

async function main() {
  const {values} = parseArgs({strict:true,options:{mode:{type:"string"},friday:{type:"string"},ticker:{type:"string"},out:{type:"string"},sec:{type:"string"}}});
  const mode = z.enum(modes).parse(values.mode);
  const config = controls(process.env);
  const week = target(z.iso.date().parse(values.friday));
  const git = (...args:string[])=>execFileSync("git",args,{encoding:"utf8"}).trim();
  const base = git("rev-parse","HEAD");
  if (git("status","--porcelain","--untracked-files=all")) throw Error("A clean checkout is required");
  if (process.env.GITHUB_ACTIONS && (process.env.GITHUB_SHA!==base || process.env.GITHUB_REF!=="refs/heads/main")) throw Error("Untrusted runner");
  if (mode==="weekly" && (!process.env.GITHUB_ACTIONS || process.env.GITHUB_EVENT_NAME!=="schedule" || process.env.TARGET_FRIDAY!==week.friday))
    throw Error("Weekly runs require a trusted schedule");
  if (mode==="investigate") z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/).parse(values.ticker);
  else if (values.ticker) throw Error("Partial run");
  if(values.sec && !["weekly","dry-run"].includes(mode)) throw Error("Unexpected network evidence");
  const start = Date.now();
  if (mode==="rehearsal") {
    if (week.friday!=="2026-12-18") throw Error("The pinned fixture targets December 18");
    execFileSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/refresh/rehearse.ts","--full"],{stdio:"inherit",timeout:120*60000});
    const report={schema:1,mode,week,base,live:false,paidAI:false,publish:false,disposition:"diagnostic",durationMs:Date.now()-start};
    if(values.out)writeFileSync(resolve(values.out),JSON.stringify(report)+"\n",{flag:"wx"});
    if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,"result=diagnostic\n");
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,"Synthetic data only. No public release.\n");
    return;
  }
  const file = (name:string)=>JSON.parse(readFileSync(".generated/"+name+".json","utf8"));
  const saved = MarketManifest.parse(file("market"));
  // Build again from the checked-out sources in a fresh process. Matching
  // key labels alone cannot detect altered values or stale dependency hashes.
  const data = await buildSnapshot();
  const { manifest,dependencies }=marketManifest(data);
  assert.deepEqual(saved,manifest);
  assert.deepEqual(file("dependencies"),dependencies);
  assert.equal(readFileSync(".generated/terminal.json","utf8"),JSON.stringify(data));
  const investigation=data.rows.find(r=>r.ticker===values.ticker);
  if(values.ticker && !investigation) throw Error("Unknown company");
  const disclosures = validateDisclosures();
  const run = Run.parse({...week,schema:1,runId:process.env.GITHUB_RUN_ID??"local",attempt:Number(process.env.GITHUB_RUN_ATTEMPT??1),
    mode,collected:new Date().toISOString(),base,prior:saved.id,policy:"deterministic-v1"});
  const live = config.live && ["weekly","dry-run"].includes(mode);
  const holds:string[] = [];
  let retry = false;
  let treasury:string|null=null;
  let foreign:Awaited<ReturnType<typeof probeRates>>=[];
  const sec = values.sec ? SecProbeReport.parse(JSON.parse(readFileSync(values.sec,"utf8"))) : null;
  if (sec && (Date.now()-Date.parse(sec.retrieved)>150*60000 || Date.parse(sec.retrieved)>Date.now()))
    throw Error("Outdated SEC preflight");
  const activity=sec?.activity;
  const events=activity && activityCounts(activity);
  const reviews=activity && reviewCounts(activity);
  let published:z.infer<typeof MarketStatus>|null=null;
  const checkPublic=mode==="weekly" || mode==="recovery" || (mode==="dry-run" && live);
  const interval=filingInterval(saved.date,week,Date.now());
  const treasuryEnabled=live && (process.env.REFRESH_COLLECT_TREASURY ?? "true")==="true";
  const foreignEnabled=treasuryEnabled && process.env.REFRESH_COLLECT_RATES!=="false";
  if (checkPublic) {
    try {
      const response=await fetch("https://deepvalue-app.vercel.app/api/market-status",{
        signal:AbortSignal.timeout(12000),cache:"no-store",redirect:"error"});
      if(!response.ok || !response.headers.get("cache-control")?.includes("no-store")) throw Error();
      const bytes=await response.text();
      if(bytes.length>2048)throw Error();
      published=MarketStatus.parse(JSON.parse(bytes));
    } catch {
      retry=true;
    }
  }
  const comparison = publicComparison(saved,base,checkPublic,published,new Date());
  if(comparison.hold) holds.push(comparison.hold);
  if (mode==="weekly" || mode==="dry-run") {
    if (!treasuryEnabled) holds.push("Live Treasury collection disabled");
    if (!sec) holds.push("Missing SEC issuer directory check");
    else if (!sec.success) { holds.push(sec.error!); retry ||= sec.retryable; }
    // A member's unconfirmed identity carries it forward (carried.ts); an outside peer's or the receipt issuer's holds.
    else if (carryReasons(sec).release.length) holds.push(...carryReasons(sec).release);
    else if (interval) holds.push(interval);
    else if (!activity || !events || !reviews) holds.push("Missing SEC submission window");
    else if (activity.previous!==saved.date || activity.session!==week.session ||
      Date.parse(activity.sampled)>Date.now() || Date.parse(activity.sampled)<Date.parse(week.close)) {
      holds.push("SEC filing window does not match the saved and requested sessions");
    } else {
      if(activity.interrupted) { retry=true; holds.push("SEC submissions check interrupted"); }
      if(activity.failures.length) holds.push("Invalid or incomplete SEC submissions for "+activity.failures.length+" issuers");
      const { counts } = reviews;
      if (counts.interrupted) { retry=true; holds.push("SEC Company Facts check interrupted"); }
      if (counts.invalid || counts["not-requested"]) holds.push("Incomplete SEC Company Facts evidence");
      if (counts.missing || counts.exception || counts.failed) holds.push("Unresolved reported balance sheet totals");
      if(events.periodic) holds.push(events.periodic+" periodic filings require mapping and reconciliation");
      if(events.events) holds.push(events.events+" issuer reviews are open for "+reviews.distinctFilings+" event filings");
    }
    if (treasuryEnabled) {
      try {
        const rows = await fetchTreasury(Number(week.session.slice(0,4)));
        treasury = rows.map(x=>x.date).filter(x=>x<=week.session).sort().at(-1)??null;
        if (treasury!==week.session || rows.filter(x=>x.date===treasury).length!==1) holds.push("Treasury target unconfirmed");
        if (Date.parse(rows[0].retrieved)>Date.parse(week.cutoff)) holds.push("Treasury vintage needs publication evidence");
      } catch (e) {
        retry ||= e instanceof Transient;
        holds.push(e instanceof Transient?"Treasury temporarily unavailable":"Treasury response invalid");
      }
    }
    if (foreignEnabled) {
      foreign = await probeRates(week);
      for (const item of foreign) {
        retry ||= item.retryable;
        holds.push(item.currency+" "+item.status);
      }
    }
    if (config.missing.length) holds.push("Public collection, valuation and redistribution not confirmed for "+config.missing.join(", "));
    if (!config.publish || config.reportOnly) holds.push("Publication interlock active");
  }
  if (mode==="recovery") holds.push("Recovery inspection only. Reconcile verified deployment and alias first");
  const companies = data.rows.map(row => row.ticker);
  const market = await captureMarket(run, [...companies, ...outsidePeers(companies)], saved.companies + saved.outsidePeers);
  if (market && !market.complete) {
    holds.push("Incomplete market capture for " + market.session);
    retry ||= market.retryable;
  }
  const disposition = !holds.length ? "diagnostic" : retry && holds.length===1 ? "retry" : "hold";
  const read=(path:string)=>JSON.parse(readFileSync("src/data/reference/"+path+".json","utf8"));
  const coverage = {
    quotes: saved.companies + saved.outsidePeers, weekly: data.betaCount,
    ...parseReferenceCoverage({
      yields: read("yields"), listedMinorities: read("listedMinorities"), betas: read("betas"),
    }),
  };
  const report = {run,mode,live,paidAI:false,spend:0,publish:false,disposition,holds,checkout:saved,disclosures,foreignEnabled,publicVerified:comparison.verified,
    published,coverage,market,sec,reviews,treasuryEnabled,rateDiagnostics:foreign,investigation:investigation && {ticker:investigation.ticker,price:investigation.price,
      period:investigation.periodEnd,method:investigation.method,valuation:investigation.value,state:investigation.state},
    freshness:freshness(saved.date,new Date()), treasuryObserved:treasury, durationMs:Date.now()-start};
  const summary = [
    "### Friday market check", "", "Mode **"+mode+"** · "+disposition+" · "+rateSummary(treasuryEnabled,foreignEnabled)+" · publishing off · paid AI off",
    "","Target "+week.session+" · "+comparison.checkout,"",comparison.summary,
    "",saved.companies+" companies, "+saved.outsidePeers+" outside peers, Treasury "+saved.treasury+", index "+saved.membership+", beta week "+saved.betaWeek,
    "","Saved "+coverage.quotes+" closes, "+coverage.subsidiaries+" listed subsidiaries, "+coverage.weekly+" weekly and "+coverage.monthly+" monthly betas",
    "",...marketSummary(market),
    "",Object.entries(coverage.currencies).map(([ccy,date])=>ccy+" "+date).join(" · "),
    "",disclosures.checked+" disclosures, "+saved.reviewed+" matching reviews, "+saved.local+" local brief"+(saved.local===1?"":"s"),
    "",...(sec?["SEC directory "+sec.matched+"/"+sec.expected+" matched"+(sec.identities?.length ? " · carried forward, identity not confirmed: "+
      sec.identities.map(i=>i.ticker).join(", ") : "")]:[]),
    ...(activity && events && reviews?["SEC submissions "+activity.checked+"/"+activity.expected+(activity.carried?.length ? " · not read, carried "+activity.carried.length : "")+" · periodic "+events.periodic+
      " · event filings "+reviews.distinctFilings+" · issuer reviews "+events.events+" · deferred "+events.deferred,
      "Reported assets and total liabilities plus equity · "+reviews.counts.tied+"/"+events.periodic+" matched by accession",
      "Issuer reviews · "+Object.entries(reviews.events).map(([k,v])=>k+" "+v).join(" · "),
      "Distinct filings flagged for possible transactions · "+reviews.transactionFilings,
      ...activity.changes.flatMap(c=>c.reports.map(({target:t,review})=>
        " - "+c.symbol+" · "+t.form+" · "+t.period+" · "+t.accession+" · "+
        (typeof review==="string"?review:review.balance))).slice(0,30),
      ...activity.changes.flatMap(c=>c.queue.filter(e=>e.classification==="transaction").map(e=>
        " - "+c.symbol+" · possible transaction · "+e.form+" · "+e.accession)).slice(0,20),
      ...activity.failures.slice(0,12).map(t=>" - "+t+" · filing window unavailable")]:[]),
    ...(treasury?["Latest Treasury observation "+treasury]:[]),
    ...foreign.map(item=>item.currency+" "+(item.observed??"unavailable")+" · "+item.status),
    ...(foreign.length?["CAD and CHF not collected · public reuse unconfirmed. Observation dates only."]:[]),
    ...(investigation?["Saved "+investigation.ticker+" · "+investigation.state+" · "+(investigation.method??"unavailable")]:[]),
    "","Base "+base+" · "+report.durationMs+" ms · paid spend $0",
    "",...holds.map(h=>"- "+h),"", holds.length?"Keep previous release. Resolve holds and revalidate the full candidate.":"Saved-data validation only. No release attempted.","",
  ].join("\n");
  if (values.out) writeFileSync(resolve(values.out),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,"result="+disposition+"\n");
  console.log(summary);
  if (holds.length) process.exitCode=1;
}

// Messages, assertion diffs and arbitrary record keys can contain private inputs.
export function refreshFailure(error: unknown) {
  if (error instanceof z.ZodError) {
    const fields = new Set([
      "yields", "asOf", "listedMinorities", "parents", "priceDate", "currency", "fxDate",
      "betas", "monthly", "end", ...LISTED_SUBSIDIARIES.map(row => row.parent),
    ]);
    const paths = error.issues.slice(0, 10).map(issue =>
      issue.path.map(key => fields.has(String(key)) ? String(key) : "*").join(".") || "<root>");
    return "ZodError at " + paths.join(", ");
  }
  if (error instanceof assert.AssertionError) return "AssertionError";
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof TypeError) return "TypeError";
  return "Error";
}

if (fileURLToPath(import.meta.url) === process.argv[1]) void main().catch(error => {
  console.error(refreshFailure(error));
  console.error("Refresh stopped. Invalid run, missing evidence or failed validation.");
  process.exitCode = 1;
});
