import { target } from "../../src/data/reference/exchangeCalendar";
import { strict as assert } from "node:assert";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { stageData } from "./stageData";
import { join, resolve } from "node:path";
import { thaw } from "./frozen";
import { MarketManifest } from "../../src/data/marketStatus";
import { construct } from "./construct";
import { digest } from "./manifest";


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
const session=target(input.friday).session;
const {coverageChanges,after,before,afterManifest,measurements: measuredPaths,financials,steps,findings,moves,oldBetas,measured} =
  stageData(home,result,beforeManifest,session);
assert.equal(measuredPaths.length,4);
const holds=coverageChanges.filter(f=>f.blocking).length;
const report = { schema:1,mode:"rehearsal",eligible:false, frozenHash,beforeManifest,afterManifest,
  vintages:{references:result.vintages.saved.references.length,review:result.vintages.review,checks:Object.keys(result.vintages.evidence).length},
  rates:result.rateEvidence.due,lagging:result.rateEvidence.lagging,rateCalendar:result.rateEvidence.calendarDigest,
  financials:financials.counts,limitations:financials.limitations.length,
  session:after.date,key:after.key,priorKey:before.key,
  inputHash:digest(result.hashes), coverage:{companies:after.rows.length,peers:Object.keys(result.peers.peers).length,
    oldBetas,measured, fallback:result.fallback}, splits:result.splits, steps,findings,moves,coverageChanges,holds };
writeFileSync(join(home,"rehearsal.json"),JSON.stringify(report,null,2));
console.log("Rehearsal only",after.date,after.key,"findings",findings.length,"beta coverage change",measured-oldBetas,"coverage holds",holds);
