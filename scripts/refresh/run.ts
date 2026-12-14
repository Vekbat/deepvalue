import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { MarketManifest } from "../../src/data/marketStatus";
import { freshness, target } from "../../src/data/reference/exchangeCalendar";
import { Run, modes } from "./contract";
import { validateDisclosures } from "./disclosures";
import { fetchTreasury, Transient } from "./sources";
import { controls } from "./policy";

async function main() {
  const {values} = parseArgs({strict:true,options:{mode:{type:"string"},friday:{type:"string"},ticker:{type:"string"},out:{type:"string"}}});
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
  const start = Date.now();
  if (mode==="rehearsal") {
    if (week.friday!=="2026-12-18") throw Error("The pinned fixture targets December 18");
    execFileSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/refresh/rehearse.ts"],{stdio:"inherit",timeout:70*60000});
    const report={schema:1,mode,week,base,live:false,paidAI:false,publish:false,disposition:"diagnostic",durationMs:Date.now()-start};
    if(values.out)writeFileSync(resolve(values.out),JSON.stringify(report)+"\n",{flag:"wx"});
    if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,"result=diagnostic\n");
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,"Synthetic data only. No public release.\n");
    return;
  }
  const file = (name:string)=>JSON.parse(readFileSync(".generated/"+name+".json","utf8"));
  const saved = MarketManifest.parse(file("market"));
  const data = file("terminal");
  if (saved.key!==data.key || saved.companies!==data.rows.length || saved.date!==data.date) throw Error("Stale build");
  if (values.ticker && !data.rows.some((r:{ticker:string})=>r.ticker===values.ticker)) throw Error("Unknown company");
  const disclosures = validateDisclosures();
  const run = Run.parse({...week,schema:1,runId:process.env.GITHUB_RUN_ID??"local",attempt:Number(process.env.GITHUB_RUN_ATTEMPT??1),
    mode,collected:new Date().toISOString(),base,prior:saved.id,policy:"deterministic-v1"});
  const live = config.live && ["weekly","dry-run"].includes(mode);
  const holds:string[] = [];
  let retry = false;
  let treasury:string|null=null;
  if (mode==="dry-run" && !live) holds.push("Live collection disabled");
  if (mode==="weekly" || mode==="dry-run") {
    if (live) {
      try {
        const rows = await fetchTreasury(Number(week.session.slice(0,4)));
        treasury = rows.map(x=>x.date).filter(x=>x<=week.session).sort().at(-1)??null;
        if (treasury!==week.session) holds.push("Treasury target unconfirmed");
        if (Date.parse(rows[0].retrieved)>Date.parse(week.cutoff)) holds.push("Treasury vintage needs publication evidence");
      } catch (e) {
        retry = e instanceof Transient;
        holds.push(retry?"Treasury temporarily unavailable":"Treasury response invalid");
      }
    }
    if (config.missing.length) holds.push("Public collection and redistribution not confirmed for "+config.missing.join(", "));
    if (!config.publish || config.reportOnly) holds.push("Publication interlock active");
  }
  if (mode==="recovery") holds.push("Recovery inspection only. Reconcile verified deployment and alias first");
  const disposition = !holds.length ? "diagnostic" : retry && holds.length===1 ? "retry" : "hold";
  const report = {run,mode,live,paidAI:false,spend:0,publish:false,disposition,holds,actual:saved,disclosures,
    freshness:freshness(saved.date,new Date()), treasuryObserved:treasury, durationMs:Date.now()-start};
  const summary = [
    "### Friday market check", "", "Mode **"+mode+"** · "+disposition+" · live Treasury "+(live?"on":"off")+" · publishing off · paid AI off",
    "","Target "+week.session+" · published inputs "+saved.date+" · Terminal "+saved.key,
    "",saved.companies+" companies, "+saved.outsidePeers+" outside peers, Treasury "+saved.treasury+", index "+saved.membership+", beta week "+saved.betaWeek,
    "",disclosures.checked+" disclosures, "+saved.reviewed+" matching reviews, "+saved.local+" local briefs",
    "",...holds.map(h=>"- "+h),"", holds.length?"Keep previous release. Resolve holds and revalidate the full candidate.":"Saved-data validation only. No release attempted.","",
  ].join("\n");
  if (values.out) writeFileSync(resolve(values.out),JSON.stringify(report,null,2)+"\n",{flag:"wx"});
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,"result="+disposition+"\n");
  console.log(summary);
  if (holds.length) process.exitCode=1;
}
void main().catch(()=>{console.error("Refresh stopped. Invalid run, missing evidence or failed validation.");process.exitCode=1;});
