import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { MarketManifest, MarketStatus } from "../../src/data/marketStatus";
import { target, shift } from "../../src/data/reference/exchangeCalendar";
import { requiredOutsidePeers } from "../capture-peers";
import { readManifest } from "../universe/manifest";
import { publicComparison } from "./diagnostics";
import { Run } from "./contract";
import { captureMarket,marketSummary } from "./marketCapture";
import { liveMembership,liveMinorities } from "./liveInputs";
import { buildMinorities } from "./minorities";
import { LISTED_MINORITIES } from "../../src/data/reference/listedMinorities";
import { liveRates,recheckRates } from "./liveRates";
import { together } from "./together";
import { indexNote } from "../../src/data/universe/indexChange";
import { savedVintages } from "./vintages";
import { digest } from "../../src/data/contentDigest";

export const readJson=(path:string)=>JSON.parse(readFileSync(path,"utf8"));
export function liveRun() {
  const env=process.env;
  const prior=MarketManifest.parse(readJson(".generated/market.json"));
  const week=target(z.iso.date().parse(env.TARGET_FRIDAY));
  const base=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
  assert(env.GITHUB_ACTIONS==="true" && env.GITHUB_REPOSITORY==="Vekbat/deepvalue" &&
    env.GITHUB_REF==="refs/heads/main" && env.GITHUB_SHA===base && env.DATA_MODE==="demo" &&
    ["workflow_dispatch","schedule"].includes(env.GITHUB_EVENT_NAME??"") && env.MODE==="weekly" &&
    env.RUNNER_TEMP && !env.SEC_CONTACT_EMAIL && !env.GH_TOKEN && !env.GITHUB_TOKEN && !env.ANTHROPIC_API_KEY &&
    !execFileSync("git",["status","--porcelain"],{encoding:"utf8"}).trim(),"Untrusted or modified checkout");
  assert(new Date().toISOString().slice(0,10)<shift(week.friday,7),"Only the current closed week can publish");
  const run=Run.parse({...week,schema:1,runId:env.GITHUB_RUN_ID,attempt:Number(env.GITHUB_RUN_ATTEMPT),
    mode:"weekly",collected:new Date().toISOString(),base,prior:prior.id,policy:"deterministic-v1"});
  return {home:env.RUNNER_TEMP,prior,run};
}

/** Reads every input before reporting, so one attempt names each failing source and not only the first. */
export async function collectInputs<R,M,S>(read:{rates:()=>Promise<R>;members:()=>Promise<M>;subsidiaries:()=>Promise<S>}) {
  const [rates,members,subsidiaries]=await together<unknown>([read.rates,read.members,read.subsidiaries]);
  return {rates:rates as R,members:members as M,subsidiaries:subsidiaries as S};
}

async function main() {
  const {home,prior,run}=liveRun();
  const {friday,session}=run;
  const response=await fetch("https://deepvalue-app.vercel.app/api/market-status",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(30000)});
  assert(response.ok);
  const served=MarketStatus.parse(await response.json());
  const comparison=publicComparison(prior,run.base,true,served,new Date());
  if(prior.date===session && served.date<session && served.revision) {
    // Never create another proposal over a merge whose production CI stopped.
    // The recovery job checks the parents, bot PR, tree and alias before retrying.
    const tree=execFileSync("git",["rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim();
    appendFileSync(process.env.GITHUB_OUTPUT!,["state=resume","snapshot="+prior.id,"session="+session,
      "prior="+served.id,"key="+prior.key,"tree="+tree,""].join("\n"));
    return;
  }
  assert(comparison.verified,comparison.summary);
  assert(prior.date<=session,"Market date would regress");
  if(prior.date===session) {
    if(process.env.GITHUB_EVENT_NAME==="workflow_dispatch") {
      const saved=await readManifest();
      const {rates,members,subsidiaries}=await collectInputs({rates:()=>recheckRates(friday),members:()=>liveMembership(friday,saved),
        subsidiaries:()=>liveMinorities(session,prior.date)});
      assert.deepEqual(members.entries,saved.entries,"Membership changed since publication");
      const {parents}=buildMinorities(subsidiaries,session);
      // A count the source lists only since publication was never part of the release. The kept one still is.
      const published=(rows:typeof parents)=>Object.values(rows).map(row=>({...row,sharesHeld:null}));
      assert.deepEqual(published(parents),published(LISTED_MINORITIES.parents),"Subsidiary or FX data changed since publication");
      console.log("Verified live constituents",members.entries.length,"subsidiaries",Object.keys(parents).length,"FX pairs",subsidiaries.fx.length);
      console.log("Verified live yields\n"+rates.join("\n"));
    }
    console.log("Verified existing public release",prior.id);
    appendFileSync(process.env.GITHUB_OUTPUT!,"state=current\nsnapshot="+prior.id+"\n");
    return;
  }
  const saved=await readManifest();
  const tickers=saved.entries.map(x=>x.ticker);
  const peers=requiredOutsidePeers(tickers);
  assert(tickers.length===prior.companies && peers.length===prior.outsidePeers);
  // Stop before costly history requests if a publisher is missing or stale.
  const {rates,members,subsidiaries}=await collectInputs({rates:()=>liveRates(friday),members:()=>liveMembership(friday,saved),
    subsidiaries:()=>liveMinorities(session,prior.date)});
  const vintages=savedVintages();
  assert(vintages.builtOn<=session);
  console.log("Rate observations",rates.evidence.observations.map(x=>[x.currency,x.date]),"Late",rates.evidence.observations.filter(x=>x.late).map(x=>x.currency),
    "Members",members.entries.length,indexNote(members) ?? "");
  const capture=await captureMarket(run,[...tickers,...peers],prior.companies+prior.outsidePeers);
  console.log(marketSummary(capture).join("\n").slice(0,1400));
  assert(capture?.complete && capture.benchmark && capture.fresh===capture.expected && capture.indexDigest);
  const inputs={run,members,subsidiaries,rates,vintages,index:capture.indexDigest};
  writeFileSync(join(home,"live-inputs.json"),JSON.stringify(inputs),{flag:"wx",mode:0o400});
  appendFileSync(process.env.GITHUB_OUTPUT!,"state=collected\ninputs="+digest(inputs)+"\n");
}
if(process.argv[1]===fileURLToPath(import.meta.url)) void main();
