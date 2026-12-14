import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { scheduledTarget, target } from "../../src/data/reference/exchangeCalendar";
import { commit } from "./contract";

const run = z.object({id:z.number().int().positive(),workflow_id:z.number().int().positive(),created_at:z.iso.datetime(),
  head_sha:commit,head_branch:z.literal("main"),event:z.enum(["schedule","workflow_dispatch"]),status:z.string(),
  conclusion:z.string().nullable()});
type Meta = z.infer<typeof run>;
export function plan(current:Meta, other:Meta[], head:string, held:(id:number)=>boolean, friday?:string) {
  if (current.head_sha!==commit.parse(head)) throw Error("Superseded workflow revision");
  if (current.event==="workflow_dispatch") {
    if (!friday) throw Error("Provide the intended Friday");
    return {...target(friday),skip:false,reason:"manual"};
  }
  const week = scheduledTarget(new Date(current.created_at));
  for (const old of other) {
    if (old.event!=="schedule" || old.id >= current.id || old.workflow_id!==current.workflow_id ||
      Date.parse(old.created_at) < Date.parse(week.cutoff)) continue;
    if (scheduledTarget(new Date(old.created_at)).friday!==week.friday) continue;
    if (old.status!=="completed") return {...week,skip:true,reason:"active"};
    if (held(old.id)) return {...week,skip:true,reason:"held"};
    if (old.conclusion==="success") return {...week,skip:true,reason:"duplicate"};
  }
  return {...week,skip:false,reason:"due"};
}
function main() {
  const {GITHUB_RUN_ID,GITHUB_SHA,GITHUB_OUTPUT,GITHUB_REPOSITORY,REQUESTED_FRIDAY,GITHUB_REF} = process.env;
  if (!GITHUB_OUTPUT || GITHUB_REPOSITORY !== "Vekbat/deepvalue" || GITHUB_REF!=="refs/heads/main") throw Error("Untrusted source");
  const api = (path:string) => JSON.parse(execFileSync("gh",["api","repos/Vekbat/deepvalue/"+path],{encoding:"utf8",timeout:30000,maxBuffer:8e6}));
  const current = run.parse(api("actions/runs/"+z.string().regex(/^\d+$/).parse(GITHUB_RUN_ID)));
  if (current.head_sha!==GITHUB_SHA) throw Error("Workflow SHA mismatch");
  const history = z.object({workflow_runs:z.array(run)}).parse(api("actions/workflows/"+current.workflow_id+"/runs?event=schedule&branch=main&per_page=30"));
  const held = (id:number) => {
    const jobs = z.array(z.object({steps:z.array(z.object({name:z.string(),conclusion:z.string().nullable()}))})).parse(api("actions/runs/"+id+"/jobs").jobs);
    return jobs.some(j=>j.steps.some(s=>s.name==="Record non-retryable hold" && s.conclusion==="success"));
  };
  const week = plan(current,history.workflow_runs,api("commits/main").sha,held,REQUESTED_FRIDAY);
  appendFileSync(GITHUB_OUTPUT,"friday="+week.friday+"\nskip="+week.skip+"\nreason="+week.reason+"\n");
  console.log(week.friday,week.session,week.close,week.cutoff,week.skip?"Duplicate or held":"Scheduled check");
}
if (fileURLToPath(import.meta.url) === process.argv[1]) main();
