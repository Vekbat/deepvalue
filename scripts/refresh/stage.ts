import { target } from "../../src/data/reference/exchangeCalendar";
import { strict as assert } from "node:assert";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { stageData } from "./stageData";
import { join, resolve } from "node:path";
import { thaw } from "./frozen";
import { MarketManifest } from "../../src/data/marketStatus";
import { construct } from "./construct";
import { digest } from "./manifest";
import { contain, type Decision } from "./containment";
import { operatorFindings } from "./moves";
import { reviewChanges } from "./liveStage";
import { PendingFilings, pendingPath } from "./pendingFilings";
import { read, write } from "./construct";
import { FilingDecisions, nextDecisions, verifyReaderRegister } from "./filingReader";
import { statementBasis } from "../../src/data/universe/filingHolds";


// Only the local, disposable checkout created by rehearse.ts may be changed.
const home = process.env.DEEP_REHEARSAL;
assert(home && resolve(home,"stage") === process.cwd() && existsSync(join(home,".isolated")) &&
  !existsSync(".env.local") && process.env.DATA_MODE === "demo" &&
  process.env.NODE_OPTIONS?.includes("offline.cjs") && !process.env.GITHUB_TOKEN,"Refusing fixture outside isolated rehearsal");
const beforeManifest=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
const frozenHash=process.argv[2];
// `--reader`: the week as the live stage runs it with the AI filing reader on and no filing to read. Its decisions file
// is rewritten with each register (dated this session, every published decision the register still cites kept), so
// the rebuild in rehearse.ts proves the market id and Terminal key hash the decisions file the tree saves.
const reader=process.argv[3]==="--reader";
assert(process.argv.length===(reader ? 4 : 3),"Usage: stage.ts <frozen hash> [--reader]");
const input=thaw(join(home,"frozen"),frozenHash,readFileSync(join(home,".isolated"),"utf8"),beforeManifest.id,"fixture");
assert.equal(input.previousSession,beforeManifest.date);
const result = construct(input);
const session=target(input.friday).session;
// The live stage's containment (plan P4) on the fixture's comparison. A rehearsal reviews no filings and reads no reports,
// so only model failures are contained. Where the live run would hold the release, the tree keeps the published checks
// and the receipt records why.
const published=PendingFilings.parse(read(pendingPath));
const publishedDecisions=FilingDecisions.parse(read("universe/filing-decisions"));
const members=JSON.parse(readFileSync("src/data/universe/manifest.json","utf8")).entries.length;
let containment:Decision|undefined;
const {coverageChanges,after,before,afterManifest,measurements: measuredPaths,financials,steps,moves,oldBetas,measured,register} =
  stageData(home,result,beforeManifest,session,undefined,undefined,({moves,coverageChanges,gates})=>{
    containment=contain(session,reviewChanges({moves,coverageChanges},[]),published,{gates,
      statements:t=>result.snapshots[t] ? statementBasis(result.snapshots[t].financials) : null},members);
    return containment.release.length ? Object.fromEntries(published.issuers.filter(i=>i.checks).map(i=>[i.ticker,i.checks!])) : containment.checks;
  },reader ? register=>{
    const next=nextDecisions(session,[],publishedDecisions,register);
    verifyReaderRegister(next.decisions,register,()=>false);
    write("universe/filing-decisions",next,2);
  } : undefined);
assert(containment);
// What the operator reads names no value this run computed for an issuer withheld or contained, or that a live run would
// contain where the release holds (audit N3); the unmasked comparison stays in `moves`.
const findings=operatorFindings(moves,new Set([...register.issuers.map(i=>i.ticker),...Object.keys(containment.checks)]));
const contained={applied:!containment.release.length,newly:containment.newly,release:containment.release,
  issuers:register.issuers.filter(i=>i.checks).map(i=>i.ticker)};
assert.equal(measuredPaths.length,4);
const holds=coverageChanges.filter(f=>f.blocking).length;
const report = { schema:1,mode:"rehearsal",eligible:false, frozenHash,beforeManifest,afterManifest,reader,
  decisionsAsOf:FilingDecisions.parse(read("universe/filing-decisions")).asOf,
  vintages:{references:result.vintages.saved.references.length,review:result.vintages.review,checks:Object.keys(result.vintages.evidence).length},
  rates:result.rateEvidence.due,lagging:result.rateEvidence.lagging,rateCalendar:result.rateEvidence.calendarDigest,
  financials:financials.counts,limitations:financials.limitations.length,
  session:after.date,key:after.key,priorKey:before.key,
  inputHash:digest(result.hashes), coverage:{companies:after.rows.length,peers:Object.keys(result.peers.peers).length,
    oldBetas,measured, fallback:result.fallback}, splits:result.splits, steps,findings,moves,coverageChanges,holds,contained };
writeFileSync(join(home,"rehearsal.json"),JSON.stringify(report,null,2));
console.log("Rehearsal only",after.date,after.key,"findings",findings.length,"beta coverage change",measured-oldBetas,"coverage holds",holds,
  "contained",contained.issuers.length,"newly",contained.newly.length,contained.applied ? "applied" : "release would hold: "+contained.release.length+" reasons");
