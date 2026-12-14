import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import { target } from "@/data/reference/exchangeCalendar";
import { checks, type Candidate, verdict } from "../../scripts/refresh/contract";
import { syntheticDrill, verifyRehearsal } from "../../scripts/refresh/localDrill";
import { release, type Release, type ReleasePort } from "../../scripts/refresh/release";

// Only this test models a synthetic provider's weekly approval and check
// outcomes. The fixture report and actual public feed policy stay independent.
async function setup() {
  const box = syntheticDrill();
  onTestFinished(box.cleanup);
  const {base,snapshot,previous,provider,proof,open} = box;
  const io = open();
  const prior:Release = {
    schema:1,phase:"verified",checks:digest("synthetic checks"),publicVerification:digest("synthetic smoke"),
    evidence:digest("synthetic prior"),id:previous.id,key:previous.key,prior:digest("synthetic older"),
    session:previous.date,at:previous.date+"T23:45:00Z",base,previousDeployment:"dpl_SyntheticOlder",
    head:base,pr:1,merged:base,staged:await io.alias(),
  };
  await io.append(undefined,prior);
  const candidate:Candidate = {
    run:{schema:1,base,mode:"weekly",attempt:1,runId:"synthetic",policy:"deterministic-v1",
      ...target(snapshot.date),prior:previous.id,collected:snapshot.date+"T23:30:00Z"},
    previous,snapshot,tree:proof.tree,pathsHash:proof.pathsHash,origin:"live",partial:false,
    requiredProviders:[provider],approvedProviders:[provider],reviewRequired:false,review:null,findings:[],
    checks:checks.map(step=>({step,result:"passed",tree:proof.tree,snapshot:snapshot.id,ms:0,attempts:1,
      evidence:digest({synthetic:true,step,tree:proof.tree})})),
  };
  expect(verdict(candidate).decision).toBe("hold");
  async function run(port:ReleasePort=open()) {
    const baseline = await port.load(previous.id);
    if (!baseline) throw Error("Lost synthetic prior receipt");
    return release(candidate,baseline,port);
  }
  return {...box,prior,io,run,records:()=>box.history(snapshot.id)};
}

function corrupt(file:string) {
  const data = JSON.parse(readFileSync(file,"utf8"));
  writeFileSync(file,JSON.stringify({...data,key:"f".repeat(16)}));
}

describe("synthetic offline Git release",()=>{
  it.each(["merge","promotion"])("resumes after losing the %s response and tolerates duplicate delivery",async point=>{
    const {io,run,prior,records,open,proof} = await setup();
    if (point==="merge") {
      const merge = io.merge;
      io.merge = async (...args)=>{await merge(...args); throw Error("Synthetic interruption");};
    } else {
      const assign = io.assign;
      io.assign = async (...args)=>{await assign(...args); throw Error("Synthetic interruption");};
    }
    await expect(run(io)).rejects.toThrow("Synthetic interruption");
    expect(records().at(-1)?.phase).toBe(point==="merge" ? "proposed" : "promotion-pending");
    const merged = await open().merged(1);
    expect(merged?.tree).toBe(proof.tree);
    expect(await run()).toBe("verified");
    const verified = records();
    expect(verified.map(r=>r.phase)).toEqual(["collected","validated","proposed","merged","staged","promotion-pending","promoted","verified"]);
    expect(await run()).toBe("verified");
    expect(await open().main()).toBe(merged?.sha);
    expect(await open().alias()).toBe(verified.at(-1)?.staged);
    await expect(open().assign(prior.staged!,prior.staged!)).rejects.toThrow();
    await expect(open().append(verified[0],verified[1])).rejects.toThrow("Stale synthetic receipt");
    expect(records()).toEqual(verified);
  },20000);

  it.each(["base","head"] as const)("rejects a concurrent edit to the %s in Git's merge transaction",async which=>{
    const {io,base,run,prior,records,supersede} = await setup();
    const merge = io.merge;
    let newer:string|undefined;
    io.merge = async (...args)=>{
      newer = supersede(which);
      await merge(...args);
    };
    await expect(run(io)).rejects.toThrow("Synthetic merge conflict");
    expect(newer).toBeDefined();
    expect(await io.main()).toBe(which==="base" ? newer : base);
    expect(await io.alias()).toBe(prior.staged);
    expect(records().at(-1)?.phase).toBe("held");
  },20000);

  it.each(["staged","public"])("detects a corrupt %s manifest and protects the old version",async point=>{
    const {io,run,records,prior,artifact,open} = await setup();
    const smoke = io.smoke;
    io.smoke = async (...args)=>{
      const [id,,,,isPublic] = args;
      if (id!==prior.staged && isPublic===(point==="public")) corrupt(artifact(id));
      return smoke(...args);
    };
    await expect(run(io)).rejects.toThrow(point==="public" ? "Restored previous" : "Staged smoke failed");
    const resumed = open();
    expect(await resumed.alias()).toBe(prior.staged);
    expect(await resumed.smoke(prior.staged!,prior.merged!,prior.key,prior.id,true)).toBe(true);
    expect(records().at(-1)?.phase).toBe(point==="public" ? "rolled-back" : "held");
    expect((await resumed.guard()).publish).toBe(point!=="public");
    if (point==="public") {
      expect(records().slice(-3).map(r=>r.phase)).toEqual(["promoted","rollback-pending","rolled-back"]);
      await expect(run()).rejects.toThrow("Suspended");
    } else expect(records().some(r=>r.phase==="promotion-pending")).toBe(false);
  },20000);
});

it("refuses to inspect ordinary checkouts as a rehearsal",()=>{
  expect(()=>verifyRehearsal(process.cwd())).toThrow("Expected isolated fixture rehearsal");
});

it("reconstructs an ineligible synthetic fixture and rejects changed evidence or data",()=>{
  vi.stubEnv("DATA_MODE","demo");
  onTestFinished(()=>{vi.unstubAllEnvs();});
  const box = syntheticDrill();
  onTestFinished(box.cleanup);
  const {base,previous,snapshot,proof} = box;
  const home = realpathSync(mkdtempSync(join(tmpdir(),"deepvalue-rehearsal-")));
  onTestFinished(()=>rmSync(home,{recursive:true,force:true}));
  cpSync(box.root,join(home,"stage"),{recursive:true});
  mkdirSync(join(home,"stage/.generated"));
  mkdirSync(join(home,"frozen"));
  const index = JSON.stringify({origin:"fixture",base,prior:previous.id});
  const report = {schema:1,mode:"rehearsal",eligible:false,frozenHash:sha(index),beforeManifest:previous,afterManifest:snapshot};
  writeFileSync(join(home,".isolated"),base);
  writeFileSync(join(home,"frozen/index.json"),index);
  writeFileSync(join(home,"rehearsal.json"),JSON.stringify(report));
  writeFileSync(join(home,"stage/.generated/market.json"),JSON.stringify(snapshot));
  writeFileSync(join(home,"tree.json"),JSON.stringify(proof));
  expect(verifyRehearsal(home)).toEqual({mode:"rehearsal",eligible:false,fixtureTree:proof.tree,
    localDataTree:proof.tree,pathsHash:proof.pathsHash,files:1});
  writeFileSync(join(home,"tree.json"),JSON.stringify({...proof,tree:base}));
  expect(()=>verifyRehearsal(home)).toThrow("Fixture tree mismatch");
  writeFileSync(join(home,"tree.json"),JSON.stringify(proof));
  writeFileSync(join(home,"stage",proof.changes[0].path),"{}");
  expect(()=>verifyRehearsal(home)).toThrow("Fixture changed after validation");
},20000);
