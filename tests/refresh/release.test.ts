import { expect, it, describe } from "vitest";
import { checks, type Candidate, verdict } from "../../scripts/refresh/contract";
import { release, type ReleasePort, type Release, Conflict, Pending } from "../../scripts/refresh/release";
import { target } from "@/data/reference/exchangeCalendar";
import { digest } from "@/data/contentDigest";

const base="1".repeat(40), head="2".repeat(40), merged="3".repeat(40), tree="4".repeat(40);
const id=digest("candidate"), prior=digest("prior"), previous="dpl_VerifiedPrevious", next="dpl_NextProduction";
const friday="2026-12-18", at=friday+"T23:24:00.000Z";
const policy={required:["Example"],approved:new Set(["Example"])};
const last:Release={schema:1,phase:"verified",checks:digest("checks"),publicVerification:digest("public"),evidence:digest("last"),
  id:prior,key:prior.slice(0,16),prior:digest("older"),session:"2026-12-11",at:"2026-12-11T23:40:00Z",
  base:"5".repeat(40),previousDeployment:"dpl_OlderVerified",head:"6".repeat(40),pr:2,merged:base,staged:previous};

function proposal(): Candidate {
  const snapshot = {schema:1 as const,id,key:id.slice(0,16),date:friday,treasury:friday,membership:friday,betaWeek:"2026-12-14",
    companies:500,outsidePeers:34,reviewed:0,local:500,pointInTime:false as const};
  return {run:{...target(friday),runId:"example",schema:1,mode:"weekly",attempt:1,collected:at,prior,base,policy:"deterministic-v1"},
    snapshot,previous:{...snapshot,id:prior,key:last.key,date:last.session,membership:last.session,treasury:last.session,betaWeek:"2026-12-07"},
    origin:"live",partial:false,requiredProviders:["Example"],approvedProviders:["Example"],tree,pathsHash:digest("data"),findings:[],
    checks:checks.map(step=>({step,evidence:digest(step),result:"passed",attempts:1,ms:10,snapshot:id,tree})),review:null,reviewRequired:false};
}

function simulation() {
  const c=proposal();
  const writes:string[]=[],records:Release[]=[];
  const state={owner:previous,branch:base,head,interruption:"",staged:false,stagedOK:true,publicOK:true,restoreOK:true,
    proposed:false,merged:false,newer:false,ci:"passed" as "waiting"|"failed"|"passed",mainCi:"passed" as "waiting"|"failed"|"passed",
    aliasAutomation:false,enabled:true,preview:true,tree,identity:true,protected:true,locked:true,killAt:"",report:false};
  function check(point:string) {
    if(state.killAt===point) state.enabled=false;
    if(state.interruption===point) {state.interruption="";throw Error("runner lost");}
  }
  const ref=()=>({pr:7,head:state.head,base,tree:state.tree,pathsHash:c.pathsHash,checks:state.ci});
  const io:ReleasePort={
    load:async()=>records.at(-1),
    append:async(old,record)=>{ expect(old).toEqual(records.at(-1));records.push(record);check(record.phase); },
    guard:async()=>({lock:state.locked,protectedMain:state.protected,automaticAlias:state.aliasAutomation,
      trusted:state.identity,publish:state.enabled,reportOnly:state.report}),
    policy:async()=>policy,main:async()=>state.branch,alias:async()=>state.owner,
    proposal:async()=>state.proposed?ref():null,
    propose:async()=>{writes.push("propose");state.proposed=true;check("propose");return ref();},
    merged:async()=>state.merged?{sha:merged,tree:state.tree,head:state.head,parent:base}:null,
    merge:async(pr,b,h)=>{
      expect([pr,b,h]).toEqual([7,state.branch,state.head]);
      writes.push("merge");state.merged=true;state.branch=merged;check("merge");
    },
    deployment:async()=>state.staged?{id:next,sha:merged,tree,production:state.preview,ready:true,ci:state.mainCi}:null,
    stage:async sha=>{expect(sha).toBe(merged);writes.push("stage");state.staged=true;check("stage");},
    assign:async(from,to)=>{expect(from).toBe(state.owner);state.owner=to;writes.push(to);check(to);},
    smoke:async(d,sha,key,version,live)=>{
      if(live) expect(d).toBe(state.owner);
      if(d===previous){
        expect([sha,key,version]).toEqual([base,last.key,prior]);
        return state.enabled||state.restoreOK;
      }
      expect([d,sha,key,version]).toEqual([next,merged,c.snapshot.key,c.snapshot.id]);
      check(live?"public":"artifact");
      if(live&&state.newer)state.owner="dpl_SomeoneNewer";
      return live?state.publicOK:state.stagedOK;
    },
    suspend:async()=>{state.enabled=false;},
  };
  return {c,writes,records,state,io,run:()=>release(c,last,io)};
}

describe("single decision for trusted public data",()=>{
  it("only accepts the independent provider policy, current week and full evidence",()=>{
    const c=proposal();
    expect(verdict(c,policy).decision).toBe("ready");
    expect(verdict(c).decision).toBe("hold");
    for (const invalid of [{partial:true},{origin:"fixture"},{approvedProviders:[]},{run:{...c.run,mode:"rehearsal"}},
      {run:{...c.run,friday:"2026-12-19"}},{run:{...c.run,collected:"2026-12-18T21:00:00Z"}},{reviewRequired:true},
      {review:{...c.review??{},snapshot:id,effort:"persistent"}},{checks:[...c.checks,c.checks[0]]},
      {previous:{...c.previous,date:"2026-12-21"}},{snapshot:{...c.snapshot,key:c.previous.key}}])
      expect(verdict({...c,...invalid},policy).decision).toBe("hold");
    for(const check of c.checks) {
      for(const problem of [{result:"failed"},{result:"timeout"},{result:"skipped"},{snapshot:prior},{tree:head}])
        expect(verdict({...c,checks:c.checks.map(x=>x===check?{...x,...problem}:x)},policy).decision).toBe("hold");
      expect(verdict({...c,checks:c.checks.filter(x=>x!==check)},policy).decision).toBe("hold");
    }
    const finding={step:"prices",source:"market",security:"APD",reason:"late",severity:"retry",retryable:true,old:100,next:null};
    expect(verdict({...c,findings:[finding]},policy).decision).toBe("retry");
    expect(verdict({...c,findings:[finding,{...finding,severity:"hold",retryable:false}]},policy).decision).toBe("hold");
  });
  it("requires a reason for an economic correction, and proof even for no change",async()=>{
    const {c,io,writes,state}=simulation();
    const same={...c,previous:{...c.snapshot,id:prior,key:last.key}};
    expect(verdict(same,policy).decision).toBe("hold");
    expect(verdict({...same,run:{...c.run,correction:"Revised close on bulletin 42"}},policy).decision).toBe("ready");
    c.previous={...c.snapshot};
    c.run.prior=id;
    // Prior-version smoke must verify the public content, not just a success status.
    io.smoke=async (d,sha,k,snapshot,live)=>d===previous&&sha===base&&k===c.snapshot.key&&snapshot===id&&live;
    const accepted={...last,key:c.snapshot.key,id,session:friday};
    expect(await release(c,accepted,io)).toBe("no-change");
    state.owner="dpl_ChangedOwner";
    await expect(release(c,accepted,io)).rejects.toThrow(Conflict);
    expect(writes).toEqual([]);
  });
});

describe("interrupted release reconciliation",()=>{
  it.each(["collected","validated","propose","proposed","merge","merged","stage","staged","promotion-pending",next,"promoted","verified"])(
    "queries state and never duplicates a write after interruption at %s",async point=>{
      const {state,writes,records,run}=simulation();
      state.interruption=point;
      await expect(run()).rejects.toThrow("runner lost");
      expect(await run()).toBe("verified");
      expect(await run()).toBe("verified");
      expect(writes).toEqual(["propose","merge","stage",next]);
      expect(records.map(r=>r.phase)).toEqual(["collected","validated","proposed","merged","staged","promotion-pending","promoted","verified"]);
      expect(records.at(-1)?.publicVerification).toMatch(/^[a-f0-9]{64}$/);
    });
  it.each(["proposed","artifact","promotion-pending"])("rechecks the kill switch at %s",async point=>{
    const {state,writes,run}=simulation();
    state.killAt=point;
    await expect(run()).rejects.toThrow("Interlock");
    expect(state.owner).toBe(previous);
    expect(writes).not.toContain(next);
    if(point==="proposed") expect(writes).not.toContain("merge");
  });
  it("rejects a moved head, changed base or altered tree before merge",async()=>{
    for(const patch of [{head:merged},{branch:head},{tree:base},{ci:"failed"}]) {
      const {state,run,writes}=simulation();
      state.ci="waiting";
      await expect(run()).rejects.toThrow(Pending);
      Object.assign(state,{ci:"passed"},patch);
      await expect(run()).rejects.toThrow(Conflict);
      expect(writes).toEqual(["propose"]);
    }
  });
  it("holds the alias on failed CI, failed staging and unsafe project settings",async()=>{
    for(const patch of [{stagedOK:false},{mainCi:"failed"},{preview:false},{locked:false},{identity:false},{protected:false},{report:true},{aliasAutomation:true}]) {
      const {state,run,writes}=simulation();
      Object.assign(state,patch);
      await expect(run()).rejects.toThrow(Conflict);
      expect(state.owner).toBe(previous);
      expect(writes).not.toContain(next);
    }
  });
  it("rejects failed financial or stale quote checks even if a proposal reports success",async()=>{
    for(const name of ["financials","prices","test"]) {
      const {c,run,writes}=simulation();
      c.checks.find(x=>x.step===name)!.result="failed";
      await expect(run()).rejects.toThrow(Conflict);
      expect(writes).toEqual([]);
    }
  });
  it.each(["",previous,"rollback-pending"])("restores the prior verified deployment and suspends on a failed public check (%s)",async point=>{
    const {state,writes,records,run}=simulation();
    state.publicOK=false;
    state.interruption=point;
    if (point) await expect(run()).rejects.toThrow("runner lost");
    await expect(run()).rejects.toThrow("Restored");
    expect(writes).toEqual(["propose","merge","stage",next,previous]);
    expect(records.at(-1)?.phase).toBe("rolled-back");
    expect(state.owner).toBe(previous);
    expect(state.enabled).toBe(false);
    await expect(run()).rejects.toThrow("Suspended");
  });
  it("never undoes a newer deployment or records an unverified restoration",async()=>{
    for (const newer of [false,true]) {
      const {state,writes,records,run}=simulation();
      Object.assign(state,{publicOK:false,newer,restoreOK:false});
      await expect(run()).rejects.toThrow("Restore unverified");
      expect(records.at(-1)?.phase).toBe("rollback-pending");
      if (newer) expect(writes).not.toContain(previous);
      expect(state.enabled).toBe(false);
    }
  });
});

describe("rollback is independent of new publication authority",()=>{
  it.each([next,"promoted"])("recovers an interrupted assignment at %s after the kill switch is engaged",async point=>{
    const {state,records,run,writes}=simulation();
    state.interruption=point;
    await expect(run()).rejects.toThrow("runner lost");
    expect(state.owner).toBe(next);
    state.enabled=false;
    state.publicOK=false;
    await expect(run()).rejects.toThrow("Restored");
    expect(records.at(-1)?.phase).toBe("rolled-back");
    expect(writes).toEqual(["propose","merge","stage",next,previous]);
  });
  it.each([next,"rollback-pending"])("restores a known bad public artifact despite rights revocation at %s",async point=>{
    const {state,records,io,run}=simulation();
    state.interruption=point;
    state.publicOK=false;
    await expect(run()).rejects.toThrow("runner lost");
    io.policy=async()=>({required:["Example"],approved:new Set()});
    await expect(run()).rejects.toThrow("Restored");
    expect(records.at(-1)?.phase).toBe("rolled-back");
    expect(state.owner).toBe(previous);
  });
  it("leaves pending work resumable if the release lock expires",async()=>{
    const {state,records,run}=simulation();
    state.interruption=next;
    await expect(run()).rejects.toThrow("runner lost");
    state.locked=false;
    await expect(run()).rejects.toThrow(Conflict);
    expect(records.at(-1)?.phase).toBe("promotion-pending");
    state.locked=true;
    expect(await run()).toBe("verified");
  });
});

it("rechecks the same preview after an interrupted merge and rejects a superseded receipt",async()=>{
  for(const ci of ["waiting","failed"] as const) {
    const {state,run,writes}=simulation();
    state.interruption="merge";
    await expect(run()).rejects.toThrow("runner lost");
    state.ci=ci;
    await expect(run()).rejects.toThrow(ci==="waiting"?Pending:Conflict);
    expect(writes).toEqual(["propose","merge"]);
    expect(state.owner).toBe(previous);
  }
  const {state,run}=simulation();
  expect(await run()).toBe("verified");
  state.branch=head;
  await expect(run()).rejects.toThrow(Conflict);
});
it("does not assign when preview checks change after staging",async()=>{
  const {io,state,run,writes}=simulation();
  const original=io.smoke;
  io.smoke=async(d,sha,key,snap,live)=>{
    const ok=await original(d,sha,key,snap,live);
    if(!live)state.ci="failed";
    return ok;
  };
  await expect(run()).rejects.toThrow(Conflict);
  expect(state.owner).toBe(previous);
  expect(writes).not.toContain(next);
});

describe("revalidate after promotion and before issuing the public receipt",()=>{
  it.each([next,"promoted"])("restores if a check or an identity changes after %s",async point=>{
    for(const change of [{ci:"failed"},{mainCi:"failed"},{ci:"waiting"},{preview:false},
      {proposed:false},{merged:false},{staged:false},{head:base},{tree:base}]) {
      const {state,records,run,writes}=simulation();
      state.interruption=point;
      await expect(run()).rejects.toThrow("runner lost");
      Object.assign(state,change);
      await expect(run()).rejects.toThrow("Restored");
      expect(records.at(-1)?.phase).toBe("rolled-back");
      expect(writes).toEqual(["propose","merge","stage",next,previous]);
    }
  });
  it("rejects a successful smoke if production CI turns red during that check",async()=>{
    const {io,state,run}=simulation();
    const original=io.smoke;
    io.smoke=async(d,sha,key,snap,live)=>{
      const ok=await original(d,sha,key,snap,live);
      if(live && d===next) state.mainCi="failed";
      return ok;
    };
    await expect(run()).rejects.toThrow("Restored");
    expect(state.owner).toBe(previous);
  });
});

import { proposalReview, type ReviewInput } from "../../scripts/refresh/proposalReview";
import { compareCoverage } from "../../scripts/refresh/moves";
import { overrideHolds, pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { readFileSync as readSaved } from "node:fs";

it("independently holds beta shocks, changed peer pools, incomplete math, upstream holds and expired bridges",()=>{
  const c=proposal();
  const periods:Record<string,string>=Object.fromEntries(Object.entries(pinnedPeriods).map(([t,[period]])=>[t,period]));
  const report:ReviewInput={rows:[{ticker:"NVDA",before:100,after:105,change:0.05,quote:0.01,reasons:[],
    contributions:{"quotes, actions and filings":1,rates:1,betas:3,"minority claims":0,residual:0}}],
    coverageChanges:[],withheld:[],holds:[]};
  const decide=()=>verdict({...c,reviewRequired:true,...proposalReview(report,periods,id,[digest("moves")])},policy);
  expect(decide().decision).toBe("ready");
  report.rows[0].contributions.betas=12;
  expect(decide().reasons.join()).toMatch(/attribution does not reconcile/);
  report.rows[0].after=114;
  expect(decide().reasons.join()).toMatch(/NVDA beta contribution/);
  report.rows[0].contributions.betas=3;
  report.rows[0].after=105;
  const peer={ticker:"A",warnings:[],unavailable:[],calculations:{},peerRiskPool:["A","B","C"]};
  report.coverageChanges=compareCoverage([peer],[{...peer,peerRiskPool:["B","C","D"]}],{},{});
  expect(decide().reasons.join()).toContain("peerRiskPool");
  report.coverageChanges=[{ticker:"A",field:"startingBeta",reason:"beta move over 10%",before:1,after:1.2,blocking:false}];
  expect(decide().reasons.join()).toContain("startingBeta");
  report.coverageChanges=[];
  report.holds=["unresolved filing"];
  expect(decide().reasons.join()).toContain("unresolved filing");
  report.holds=[];
  for(const t of Object.keys(periods)) {
    const original=periods[t];
    periods[t]=t==="NVDA"?"2027-01-31":"2026-12-31";
    expect(decide().decision).toBe("hold");
    expect(decide().reasons.join()).toContain(t==="NVDA"?"$65,528m":t+" override");
    periods[t]=original;
  }
});

it("pins every period-limited mapping rule to the saved filing and holds the next one",()=>{
  expect(Object.keys(pinnedPeriods).sort()).toEqual(["AMZN","APD","CIEN","CPRT","DELL","DUK","NVDA","SMCI","URI"]);
  const saved=Object.fromEntries(Object.keys(pinnedPeriods).map(t=>[t,
    JSON.parse(readSaved("src/data/demo/"+t+".json","utf8")).financials.source.latestFiledPeriod as string]));
  expect(overrideHolds(saved)).toEqual([]);
  for(const t of ["CPRT","CIEN","URI","DUK","DELL"]) {
    const next={...saved,[t]:t==="DELL"?"2027-01-29":t==="CPRT"||t==="CIEN"?"2027-01-31":"2026-12-31"};
    expect(overrideHolds(next)).toEqual([expect.stringMatching(new RegExp("^"+t+" override requires review for 20"))]);
  }
});
