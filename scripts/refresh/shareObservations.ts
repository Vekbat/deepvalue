import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shift, target, ZONE } from "../../src/data/reference/exchangeCalendar";
import { fetchShares, verifyCapture } from "./liveInputs";
import { LISTED_SUBSIDIARIES } from "./minorities";

export function observationWeek(now:Date) {
  const day=now.toLocaleDateString("en-CA",{timeZone:ZONE});
  const week=target(shift(day,1));
  assert(now.getTime()<Date.parse(week.close),"Share observation missed market close");
  return {...week,day};
}

async function main() {
  const env=process.env;
  assert(env.GITHUB_ACTIONS==="true" && env.GITHUB_EVENT_NAME==="schedule" &&
    env.GITHUB_REPOSITORY==="Vekbat/deepvalue" && env.GITHUB_REF==="refs/heads/main" &&
    env.GITHUB_SHA===execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim() &&
    !execFileSync("git",["status","--porcelain"],{encoding:"utf8"}).trim() &&
    env.DATA_MODE==="demo" && env.RUNNER_TEMP && env.GITHUB_RUN_ID && env.GITHUB_OUTPUT &&
    !env.SEC_CONTACT_EMAIL && !env.GH_TOKEN && !env.GITHUB_TOKEN,"Untrusted share observation run");
  const {day,friday,session}=observationWeek(new Date());
  const rows=[];
  for (const {parent,symbol} of LISTED_SUBSIDIARIES) {
    rows.push({parent,symbol,...await fetchShares(symbol,day)});
  }
  // All six counts were available no later than completion of the last read.
  const file=verifyCapture({schema:1,provider:"Yahoo Finance",friday,runId:env.GITHUB_RUN_ID,
    observedBy:new Date().toISOString(),rows},session,env.GITHUB_RUN_ID);
  writeFileSync(join(env.RUNNER_TEMP,"shares.json"),JSON.stringify(file),{flag:"wx",mode:0o400});
  appendFileSync(env.GITHUB_OUTPUT,"friday="+friday+"\n");
}
if (process.argv[1]===fileURLToPath(import.meta.url)) void main();
