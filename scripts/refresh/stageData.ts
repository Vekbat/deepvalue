import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { MarketManifest } from "../../src/data/marketStatus";
import type { Snapshot } from "../../src/terminal/data";
import { type calculateSecurities, read, write } from "./construct";
import { compare, compareCoverage } from "./moves";
import { isDeepStrictEqual } from "node:util";
import { carriedReview, type Carry, type CarryReason, type Check, nextRegister, PendingFilings, pendingPath, type FilingReview } from "./pendingFilings";
import { CarriedStore, carriedPath, type CarrySources, nextCarry, nextStore } from "./carried";

// Re-evaluate every input group in a separate process so module caches cannot
// carry a prior quote, share count, discount rate or multiple into the next run.
// `review` is this week's SEC filing review (liveFilings): unresolved filings,
// automatic filed-basis earnings releases and each issuer's latest filing. A
// rehearsal supplies none and carries the published register forward.
// `contain` decides this run's containment (plan P4, containment.ts) from the unmasked comparison and each member's
// failing checks, or throws to hold the release. Without it the published register's checks are carried unchanged.
export type Containing = (staged:{moves:ReturnType<typeof compare>;coverageChanges:ReturnType<typeof compareCoverage>;
  gates:Record<string,string[]>}) => Record<string,Check[]>;
/**
 * `carry`: this run's carry reasons by member (carried.ts carryReasons). Each such issuer publishes exactly what its last
 * good release published, flagged; the store (src/data/universe/carried.json) keeps those values. Without it (a
 * rehearsal) the published register's carries continue unchanged.
 */
export function stageData(home:string, result:ReturnType<typeof calculateSecurities> & {rates:unknown},
  beforeManifest:ReturnType<typeof MarketManifest.parse>,session:string, outside?:unknown, review?:FilingReview,
  contain?:Containing, carry?:{reasons:Readonly<Record<string,readonly CarryReason[]>>}) {
  assert(process.env.DATA_MODE==="demo" && process.env.NODE_OPTIONS?.includes("offline.cjs"));
  const steps:Record<string,number> = {};
  const completed:{script:string;ms:number}[]=[];
  function run(script:string,...args:string[]) {
    const start=Date.now();
    execFileSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/"+script+".ts",...args],
      {stdio:"inherit",timeout:10*60*1000});
    steps[script]=(steps[script]??0)+(Date.now()-start);
    completed.push({script,ms:Date.now()-start});
  }
  function screen():Snapshot {
    return JSON.parse(readFileSync(".generated/terminal.json","utf8"));
  }
  const before = screen();
  const priorBetas=JSON.parse(readFileSync("src/data/reference/betas.json","utf8")).betas;
  run("refresh/reconcile","--out",join(home,"prior-financials.json"));
  const previous=JSON.parse(readFileSync(join(home,"prior-financials.json"),"utf8"));
  assert(previous.ok && previous.snapshot===before.key && previous.counts.companies===before.rows.length);
  // Withheld issuers keep the headline the live release published for them.
  // The register is written first: models are measured unmasked throughout.
  const prior=PendingFilings.parse(read(pendingPath));
  assert(prior.asOf===beforeManifest.date && before.date===beforeManifest.date,"Register is not from the published release");
  assert(review || process.env.DEEP_REHEARSAL,"Missing SEC filing review");
  const filings=review ?? carriedReview(prior);
  const published={date:beforeManifest.date,rows:before.rows};
  // Checks the published register carries stay while the stage measures; `contain` settles them once it has compared.
  const carried=Object.fromEntries(prior.issuers.filter(i=>i.checks).map(i=>[i.ticker,i.checks!]));
  // Each carried issuer's published values: the company file and Terminal row main serves, read before anything is
  // written. A carry that continues keeps the values it started with (carried.ts nextStore).
  const reasons=carry?.reasons ?? Object.fromEntries(prior.issuers.filter(i=>i.carry).map(i=>[i.ticker,i.carry!.reasons]));
  const sources=publishedSources(before,Object.keys(reasons));
  const carries:Record<string,Carry>=nextCarry(session,reasons,prior,sources);
  const store=nextStore(session,carries,CarriedStore.parse(read(carriedPath)),sources);
  write(carriedPath,store);
  let register=nextRegister(session,filings,prior,published,carried,carries);
  write(pendingPath,register,2);
  if (outside) write("reference/outside-filings",outside);
  const measurements:{group:string;rows:Snapshot["rows"]}[] = [];
  // Use cumulative observations. A future beta loaded against an old quote is
  // correctly withheld by the app and would give a false attribution here.
  for (const [ticker,company] of Object.entries(result.snapshots)) write("demo/"+ticker,company);
  write("demo/peers",result.peers);
  write("universe/manifest",result.members,1);
  run("universe/peer-multiples");
  run("refresh/measure");
  measurements.push({group:"quotes, actions and filings",rows:screen().rows});
  for (const [group,path,values] of [
    ["rates","reference/yields",result.rates],["betas","reference/betas",result.betas],
    ["minority claims","reference/listedMinorities",result.minorities],
  ] as const) {
    write(path,values,group==="rates"?2:1);
    run("refresh/measure");
    const measured=screen();
    if(group==="betas") assert(measured.lateBetas===0 && measured.date===session);
    measurements.push({group,rows:measured.rows});
  }
  run("universe/peer-multiples");
  run("universe/lens-figures","--multiples-only");
  run("universe/report","--values",join(home,"values.json"));
  run("universe/share-figures");
  const publish=()=>{
    run("briefs","--write");
    run("briefs");
    run("buildTerminal");
    run("refresh/reconcile","--out",join(home,"financials.json"));
    return JSON.parse(readFileSync(join(home,"financials.json"),"utf8"));
  };
  let financials=publish();
  // Compare model headlines, before any hold is applied, on both sides.
  const moves = compare(previous.headlines,financials.headlines,measurements);
  const coverageChanges=compareCoverage(previous.companies,financials.companies,priorBetas,result.betas.betas);
  if(contain) {
    const gates=Object.fromEntries((financials.companies as {ticker:string;warnings:string[]}[]).map(c=>[c.ticker,c.warnings]));
    const next=nextRegister(session,filings,prior,published,contain({moves,coverageChanges,gates}),carries);
    if(!isDeepStrictEqual(next,register)) {
      // Contained issuers change only what is published: the memos, the Terminal rows and the reconciliation of both
      // (containment.ts CONTAINMENT_STEPS, which the proposal's computation receipts accept).
      register=next;
      write(pendingPath,register,2);
      const models=financials;
      financials=publish();
      for(const key of ["headlines","companies","counts"])
        assert(isDeepStrictEqual(financials[key],models[key]),"Containment changed the models' "+key);
    }
  }
  const after = screen();
  const oldBetas = before.betaCount, measured = after.betaCount;
  const afterManifest=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
  assert(financials.ok && financials.snapshot===after.key && financials.counts.companies===after.rows.length,"Financial reconciliation failed");
  assert(afterManifest.id!==beforeManifest.id && after.key!==before.key && afterManifest.date===session);
  // The prior release as reconcile audited it: what an independent check rebuilds each held value from (verifyRegister).
  const priorHeadlines=(previous.headlines as {ticker:string;value:number|null;method:string|null;price:number|null;gap:number|null}[])
    .map(({ticker,value,method,price,gap})=>({ticker,value,method,price,gap}));
  return {coverageChanges,after,before,afterManifest,measurements,financials,steps,completed,moves,oldBetas,measured,register,
    priorRegister:prior,priorHeadlines,carries,store,sources};
}

/**
 * The release main serves, as a carry takes it: each issuer's company file exactly as committed (src/data/demo) and its
 * Terminal row as published (`screen`, .generated/terminal.json). Company files are read at once, before the stage
 * writes any, for the issuers named.
 */
export function publishedSources(screen:Pick<Snapshot,"rows">,tickers:readonly string[]):CarrySources {
  const texts=new Map(tickers.map(t=>[t,readFileSync(join("src/data/demo",t+".json"),"utf8")]));
  // Read the published parts figures and rate before this week's inputs replace them.
  const kinds=JSON.parse(readFileSync("src/data/reference/kind-peer-figures.json","utf8")).companies;
  const riskFree=JSON.parse(readFileSync("src/data/reference/yields.json","utf8")).USD;
  return {
    company:t=>{ const text=texts.get(t); assert(text!==undefined,t+" company file was not read before the stage"); return text; },
    row:t=>{ const row=screen.rows.find(r=>r.ticker===t); assert(row,t+" missing from the published Terminal"); return row; },
    riskFree:()=>riskFree,
    partsFigures:t=>kinds[t]?.kind==="parts" ? kinds[t].figures : undefined,
  };
}
