import { expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestCheck, operatorGuard } from "../../scripts/refresh/publishControls.mjs";
import { ReviewHold, recordHold } from "../../scripts/refresh/holds";

it("re-reads live variables and fails closed on changes, missing values and API failures",()=>{
  const env={ALLOW:"true",STOP:"false"};
  const values:Record<string,string>={DEEPVALUE_PUBLISH:"true",DEEPVALUE_STOP:"false"};
  const guard=()=>operatorGuard(env,(path:string)=>{
    const name=path.split("/").pop()!;
    return {name,value:values[name]};
  });
  guard();
  values.DEEPVALUE_STOP="true";
  expect(guard).toThrow(/STOP/);
  values.DEEPVALUE_STOP="false";
  values.DEEPVALUE_PUBLISH="false";
  expect(guard).toThrow(/PUBLISH/);
  expect(()=>operatorGuard(env,()=>null)).toThrow();
  expect(()=>operatorGuard(env,()=>{throw Error("403");})).toThrow("403");
  expect(()=>operatorGuard({...env,STOP:"true"},()=>null)).toThrow(/disabled/);
});

it("uses only the newest Actions check on this exact head, even when pending",()=>{
  const run={id:2,app:{id:15368},head_sha:"abc",name:"check",conclusion:"success"};
  const runs=[run,{...run,id:7,head_sha:"other"},{...run,id:8,app:{id:8329}},
    {...run,id:9,name:"other"},{...run,id:4,conclusion:null}];
  expect(latestCheck(runs,"abc").id).toBe(4);
  expect(latestCheck([...runs,{...run,id:5,conclusion:"failure"}],"abc").conclusion).toBe("failure");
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
