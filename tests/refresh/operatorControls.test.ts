import { expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestCheck, memoGuard, operatorGuard } from "../../scripts/refresh/publishControls.mjs";
import { ReviewHold, recordHold } from "../../scripts/refresh/holds";
import { settle } from "../../scripts/refresh/verifyProposal";
import type { Verdict } from "../../scripts/refresh/contract";

const allowed={ALLOW:"true",STOP:"false"};
const workflow="actions/workflows/refresh.yml";
const denied=Object.assign(new Error("gh api failed"),{
  status:1,stderr:"gh: Resource not accessible by integration (HTTP 403)",
});

it("checks the live workflow every time, even with readable variables",()=>{
  const values:Record<string,string>={DEEPVALUE_PUBLISH:"true",DEEPVALUE_STOP:"false"};
  let state="active";
  const guard=()=>operatorGuard(allowed,(path:string)=>{
    if(path===workflow) return {state};
    const name=path.split("/").pop()!;
    return {name,value:values[name]};
  });
  guard();
  values.DEEPVALUE_STOP="true";
  expect(guard).toThrow(/STOP/);
  values.DEEPVALUE_STOP="false";
  values.DEEPVALUE_PUBLISH="false";
  expect(guard).toThrow(/PUBLISH/);
  values.DEEPVALUE_PUBLISH="true";
  for(state of ["disabled_manually","disabled_inactivity","deleted",""]) expect(guard).toThrow(/suspended/);
});

it("uses job-start controls plus live workflow state only on a variable permission denial",()=>{
  const notes:string[]=[];
  let state="active";
  const api=(path:string)=>{
    if(path===workflow)return {state};
    throw denied;
  };
  const guard=()=>operatorGuard(allowed,api,(msg:string)=>notes.push(msg));
  guard();
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatch(/Variables read.*Disable the weekly workflow/);
  state="disabled_manually";
  expect(guard).toThrow(/suspended/);
  for(const env of [{...allowed,ALLOW:"false"},{...allowed,STOP:"true"},{ALLOW:"true"},{STOP:"false"}])
    expect(()=>operatorGuard(env,api)).toThrow(/disabled/);
  expect(()=>operatorGuard(allowed,()=>{throw denied;})).toThrow("gh api failed");
});

it("enforces every readable control even if the other is denied",()=>{
  for(const [name,value] of [["DEEPVALUE_STOP","true"],["DEEPVALUE_PUBLISH","false"],["DEEPVALUE_STOP","False"]]){
    expect(()=>operatorGuard(allowed,(path:string)=>{
      if(path===workflow)return {state:"active"};
      if(path.endsWith(name))return {name,value};
      throw Object.assign(new Error("Forbidden"),{status:403});
    })).toThrow(name);
  }
});

it("rejects missing, malformed, rate-limited and unavailable controls",()=>{
  for(const invalid of [null,{}, {name:"DEEPVALUE_PUBLISH",value:true},{name:"other",value:"true"}])
    expect(()=>operatorGuard(allowed,(path:string)=>path===workflow?{state:"active"}:invalid)).toThrow(/PUBLISH/);
  for(const error of [new Error("403"),new Error("ETIMEDOUT"),
    Object.assign(new Error("API rate limit exceeded"),{status:403}),
    Object.assign(new Error("gh api failed"),{status:1,stderr:"gh: secondary rate limit (HTTP 403)"}),
    ...[401,404,429,503].map(status=>Object.assign(new Error("Unavailable"),{status}))])
    expect(()=>operatorGuard(allowed,(path:string)=>{
      if(path===workflow)return {state:"active"};
      throw error;
    })).toThrow(error.message);
});

it("checks the memo workflow and live memo switches even with a partial variable-read denial", () => {
  const env = { DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "false" };
  const notes: string[] = [];
  const guard = (state: string, values: Record<string, string>, failure = denied) =>
    memoGuard(env, (path: string) => {
      if (path === "actions/workflows/memos.yml") return { state };
      const name = path.split("/").pop()!;
      if (!(name in values)) throw failure;
      return { name, value: values[name] };
    }, (message: string) => notes.push(message));
  guard("active", env);
  expect(notes).toEqual([]);
  guard("active", {});
  expect(notes).toEqual([expect.stringMatching(/Variables read.*Disable the memo workflow/)]);
  expect(() => guard("disabled_manually", env)).toThrow("Memo workflow suspended");
  expect(() => guard("active", { DEEPVALUE_STOP: "true" })).toThrow("DEEPVALUE_STOP");
  expect(() => guard("active", { DEEPVALUE_MEMO_AI: "false" })).toThrow("DEEPVALUE_MEMO_AI");
  expect(() => guard("active", {}, Object.assign(new Error("quota"), { status: 1, stderr: "rate limit (HTTP 403)" }))).toThrow("quota");
  for (const blocked of [{ ...env, DEEPVALUE_MEMO_AI: "false" }, { ...env, DEEPVALUE_STOP: "true" }])
    expect(() => memoGuard(blocked, () => { throw denied; })).toThrow("disabled");
});

it("uses only the newest Actions check on this exact head, even when pending",()=>{
  const run={id:2,app:{id:15368},head_sha:"abc",name:"check",conclusion:"success"};
  const runs=[run,{...run,id:7,head_sha:"other"},{...run,id:8,app:{id:8329}},
    {...run,id:9,name:"other"},{...run,id:4,conclusion:null}];
  expect(latestCheck(runs,"abc").id).toBe(4);
  expect(latestCheck([...runs,{...run,id:5,conclusion:"failure"}],"abc").conclusion).toBe("failure");
});

it("records a proposal review hold as final for the week, leaving other publish failures retryable",()=>{
  const file=join(mkdtempSync(join(tmpdir(),"hold-")),"output");
  const run=(decision:Verdict)=>{ try { settle(decision); } catch(error) { recordHold(error,file); throw error; } };
  expect(()=>run({decision:"hold",reasons:["moves hold RTX peerBetaMedian"]})).toThrow(ReviewHold);
  expect(readFileSync(file,"utf8")).toBe("result=hold\n");
  for(const decision of ["retry","no-change"] as const) expect(()=>run({decision,reasons:[]})).toThrow();
  expect(readFileSync(file,"utf8")).toBe("result=hold\n");
  expect(()=>run({decision:"ready",reasons:[]})).not.toThrow();
  const publish=readFileSync(".github/workflows/refresh.yml","utf8").split("\n  publish:")[1].split("\n  receipt:")[0];
  expect(publish).toMatch(/id: verify\n[^]*verifyProposal\.ts\n {6}- name: Record non-retryable hold\n {8}if: failure\(\) && steps\.verify\.outputs\.result == 'hold'/);
  expect(readFileSync("scripts/refresh/verifyProposal.ts","utf8")).toContain("void main().catch(error=>{recordHold(error); throw error;})");
});

it("marks only adjudicated scheduled holds, leaving outages retryable",()=>{
  const file=join(mkdtempSync(join(tmpdir(),"hold-")),"output");
  recordHold(new Error("503"),file);
  recordHold(new ReviewHold("unresolved SEC event"),file);
  expect(readFileSync(file,"utf8")).toBe("result=hold\n");
  const collect=readFileSync(".github/workflows/refresh.yml","utf8").split("\n  collect:")[1].split("\n  publish:")[0];
  expect(collect).toContain("Record non-retryable hold");
  expect(collect).toContain("steps.filings.outputs.result == 'hold' || steps.stage.outputs.result == 'hold'");
});
