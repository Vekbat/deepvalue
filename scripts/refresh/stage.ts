import { strict as assert } from "node:assert";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { thaw } from "./frozen";
import { MarketManifest } from "../../src/data/marketStatus";
import { construct, write } from "./construct";
import { digest } from "./manifest";
import { compare } from "./moves";
import type { Snapshot } from "../../src/terminal/data";

// Only the local, disposable checkout created by rehearse.ts may be changed.
const home = process.env.DEEP_REHEARSAL;
assert(home && resolve(home,"stage") === process.cwd() && existsSync(join(home,".isolated")) &&
  !existsSync(".env.local") && process.env.DATA_MODE === "demo" &&
  process.env.NODE_OPTIONS?.includes("offline.cjs") && !process.env.GITHUB_TOKEN,"Refusing fixture outside isolated rehearsal");
const beforeManifest=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
const frozenHash=process.argv[2];
const input=thaw(join(home,"frozen"),frozenHash,readFileSync(join(home,".isolated"),"utf8"),beforeManifest.id,"fixture");
assert.equal(input.previousSession,beforeManifest.date);
const result = construct(input);
const steps:Record<string,number> = {};
function run(script:string,...args:string[]) {
  const start=Date.now();
  execFileSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/"+script+".ts",...args],
    {stdio:"inherit",timeout:10*60*1000});
  steps[script]=(steps[script]??0)+(Date.now()-start);
}
function screen():Snapshot {
  return JSON.parse(readFileSync(".generated/terminal.json","utf8"));
}
const before = screen();
const measurements:{group:string;rows:Snapshot["rows"]}[] = [];
// Rerun each changed input group against an unchanged prior basis. The final
// residual includes interactions, subsequent peer repricing and report changes.
for (const [group,path,values] of [
  ["rates","reference/yields",result.rates],["betas","reference/betas",result.betas],
  ["minority claims","reference/listedMinorities",result.minorities],
] as const) {
  const name = "src/data/"+path+".json";
  const previous = readFileSync(name);
  try {
    write(path,values,1);
    run("refresh/measure");
    measurements.push({group,rows:screen().rows});
  } finally { writeFileSync(name,previous); }
}
for (const [ticker,company] of Object.entries(result.snapshots)) write("demo/"+ticker,company);
write("demo/peers",result.peers);
write("universe/manifest",result.members,1);
run("universe/peer-multiples");
run("refresh/measure");
measurements.push({group:"quotes, actions and filings",rows:screen().rows});
write("reference/yields",result.rates,2);
write("reference/betas",result.betas,1);
write("reference/listedMinorities",result.minorities,1);
run("universe/peer-multiples");
run("universe/lens-figures","--multiples-only");
run("universe/report","--values",join(home,"values.json"));
run("universe/share-figures");
run("briefs","--write");
run("briefs");
run("buildTerminal");
run("refresh/reconcile","--out",join(home,"financials.json"));
const after = screen();
const moves = compare(before.rows,after.rows,measurements);
const oldBetas = before.betaCount, measured = after.betaCount;
const findings = moves.filter(m=>m.reasons.length);
const afterManifest=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
const financials=JSON.parse(readFileSync(join(home,"financials.json"),"utf8"));
assert(financials.ok && financials.snapshot===after.key && financials.counts.companies===after.rows.length,"Financial reconciliation failed");
assert(afterManifest.id!==beforeManifest.id && after.key!==before.key && afterManifest.date===input.friday);
const report = { schema:1,mode:"rehearsal",eligible:false, frozenHash,beforeManifest,afterManifest,
  vintages:{references:result.vintages.saved.references.length,review:result.vintages.review,checks:Object.keys(result.vintages.evidence).length},
  rates:result.rateEvidence.due,lagging:result.rateEvidence.lagging,rateCalendar:result.rateEvidence.calendarDigest,
  financials:financials.counts,limitations:financials.limitations.length,
  session:after.date,key:after.key,priorKey:before.key,
  inputHash:digest(result.hashes), coverage:{companies:after.rows.length,peers:Object.keys(result.peers.peers).length,
    oldBetas,measured, fallback:result.fallback}, splits:result.splits, steps,findings,moves };
writeFileSync(join(home,"rehearsal.json"),JSON.stringify(report,null,2));
console.log("Rehearsal only",after.date,after.key,"findings",findings.length,"beta coverage change",measured-oldBetas);
