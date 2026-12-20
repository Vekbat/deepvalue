// No application imports. Only the trusted default branch runs with write access.
// Never check out a proposal, run npm scripts with a token or persist credentials.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync,readFileSync,writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";

import { awaitMergeable, operatorGuard, latestCheck, requiredCi } from "./publishControls.mjs";
import { proposalBody, registerLines } from "./registerNote.mjs";
import { checkProposalPaths } from "./dataPaths.mjs";

const env=process.env;
const [command]=process.argv.slice(2);
const repo="Vekbat/deepvalue", origin="https://deepvalue-app.vercel.app";
const {GITHUB_SHA:base,RUNNER_TEMP:home,SNAPSHOT:id,TREE:tree,PRIOR:prior,SESSION:session}=env;
assert(env.GITHUB_REPOSITORY===repo && env.GITHUB_REF==="refs/heads/main" &&
  ["schedule","workflow_dispatch"].includes(env.GITHUB_EVENT_NAME) && env.GITHUB_ACTIONS==="true");
for(const sha of [base,tree])assert.match(sha,/^[a-f0-9]{40}$/);
for(const hash of command==="resume"?[id,prior]:[id,prior,env.PATCH,env.EVIDENCE])assert.match(hash,/^[a-f0-9]{64}$/);
assert.match(session,/^\d{4}-\d\d-\d\d$/);
const friday=env.TARGET_FRIDAY;
assert.match(friday,/^\d{4}-\d\d-\d\d$/);
assert.equal(new Date(friday).getUTCDay(),5,"Expected a Friday");
const resume="Set DEEPVALUE_PUBLISH=true and DEEPVALUE_STOP=false, then dispatch weekly on main with the original "+
  "Friday (friday="+friday+", session "+session+"). Check the resume and public receipt jobs (docs/market-refresh.md).";
const branch="codex/market-"+session+"-"+tree.slice(0,16);
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",timeout:120000}).trim();
const api=(path,body,method="POST")=>{
  const args=["api","repos/"+repo+"/"+path];
  if(body)args.push("--method",method,"--input","-");
  const result=execFileSync("gh",args,{encoding:"utf8",stdio:"pipe",input:body?JSON.stringify(body):undefined,maxBuffer:12e6,timeout:45000});
  return result.trim()?JSON.parse(result):null;
};
const note=s=>{console.log(s);appendFileSync(env.GITHUB_STEP_SUMMARY,s+"\n\n");};
const output=(k,v)=>appendFileSync(env.GITHUB_OUTPUT,k+"="+v+"\n");
const main=()=>api("commits/main").sha;
const status=async()=>{
  const res=await fetch(origin+"/api/market-status",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert(res.ok);
  return res.json();
};
let reportedFallback=false;
const controls=()=>operatorGuard(env,api,message=>{
  if(!reportedFallback) note(message);
  reportedFallback=true;
});
async function guard() {
  controls();
  assert.equal(main(),base,"Main has changed");
  const current=await status();
  assert(current.id===prior && current.revision===base && current.date<session,"Production has changed");
  const policy=api("rules/branches/main").find(r=>r.type==="required_status_checks")?.parameters;
  assert(policy?.strict_required_status_checks_policy);
  for(const [context,integration] of [["check",15368],["Vercel",8329]])
    assert(policy.required_status_checks.some(c=>c.context===context && c.integration_id===integration),"Protection changed");
  controls(); // The intervening network reads may have outlived an operator stop.
}
// Issuers this proposal withholds pending SEC review, at their held figures and with the exact row that clears each
// filing, and filings it publishes on the filed statements with a note, from the hash-bound evidence.
function evidenceRegister() {
  const bytes=readFileSync(join(home,"proposal","evidence.json"));
  assert.equal(createHash("sha256").update(bytes).digest("hex"),env.EVIDENCE);
  return JSON.parse(bytes).register;
}
const register=()=>registerLines(evidenceRegister());
const registerNote=lines=>lines.join("\n");
const refs=()=>api("git/matching-refs/heads/"+branch).find(x=>x.ref==="refs/heads/"+branch)?.object.sha;
function checkHead(head) {
  assert.match(head,/^[a-f0-9]{40}$/);
  const commit=api("git/commits/"+head);
  assert.equal(commit.tree.sha,tree);
  assert.deepEqual(commit.parents.map(p=>p.sha),[base]);
  assert.equal(refs(),head);
}
function checks(sha) {
  const page=api("commits/"+sha+"/check-runs?check_name=check&filter=all&per_page=100");
  assert.equal(page.total_count,page.check_runs.length,"Incomplete check history");
  const check=latestCheck(page.check_runs,sha);
  const preview=api("commits/"+sha+"/statuses").find(s=>s.context==="Vercel" && s.creator.login==="vercel[bot]");
  assert(!["failure","error"].includes(preview?.state),"Vercel failed");
  return check?.status==="completed" && check.conclusion==="success" && preview?.state==="success";
}
// One dispatched ci.yml run that passed at exactly sha on ref, re-dispatched once in this job after a failure
// (publishControls.mjs). The merge still needs the passing run's receipts at that head and the required check on it.
const test=(ref,sha)=>requiredCi({ref,sha,inputs:{snapshot:id,tree},api,controls,sleep,note});
assert.equal(git("rev-parse","HEAD"),base);
async function verifyMain(merged,previous){
  controls();
  await test("main",merged.sha);
  for(let n=0;n<40;n++){
    controls();
    const current=await status();
    if(current.revision===merged.sha){
      assert(current.date===session && current.id===id && current.key===env.KEY && current.status==="current");
      assert.equal(main(),merged.sha);
      assert(checks(merged.sha));
      note("Production serves "+id+". Anonymous journey checks pending.");
      process.exit(0);
    }
    assert(current.revision===previous && current.id===prior,"Unexpected alias owner");
    await sleep(15000);
  }
  const failure="Production assignment not verified after 10 minutes. Check Vercel deployment checks for "+merged.sha+
    " and the dispatched main CI check. Confirm main still points to that commit and the alias still serves "+previous+
    ". If all checks pass, promote only the verified deployment for "+merged.sha+" in Vercel. "+resume;
  note(failure);
  throw Error(failure);
}
if(command==="propose") {
  await guard();
  const file=join(home,"proposal","data.patch");
  assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"),env.PATCH);
  git("apply","--cached","--whitespace=nowarn",file);
  assert.equal(git("write-tree"),tree);
  // The data files the stage writes (dataPaths.mjs, shared with the candidate tree), carried values included.
  checkProposalPaths(git,JSON.parse(readFileSync("src/data/universe/manifest.json")).entries);
  let head=refs();
  if(!head){
    head=git("-c","user.name=github-actions[bot]","-c","user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit-tree",tree,"-p",base,"-m","Refresh DeepValue for "+session);
    await guard();
    git("-c","credential.helper=","-c","credential.helper=!gh auth git-credential","push","origin",head+":refs/heads/"+branch);
  }
  checkHead(head);
  // Assume the full register fits GitHub’s 1 MiB step summary; the committed register remains available if it overflows.
  note(registerNote(register()));
  const ci=await test(branch,head);
  const {jobs}=api("actions/runs/"+ci.id+"/attempts/"+ci.run_attempt+"/jobs");
  writeFileSync(join(home,"checked.json"),JSON.stringify({...ci,jobs}),{flag:"wx"});
  output("head",head);
  output("branch",branch);
} else if(command==="merge") {
  const ready=JSON.parse(readFileSync(join(home,"ready.json")));
  const head=env.HEAD_SHA;
  assert(ready.decision.decision==="ready" && ready.base===base && ready.head===head &&
    ready.tree===tree && ready.snapshot===id && ready.evidence===env.EVIDENCE);
  await guard();
  checkHead(head);
  const existing=api("pulls?state=all&base=main&head=Vekbat:"+branch);
  assert(existing.length<=1 && (!existing.length || existing[0].state==="open"),"Proposal no longer open");
  if(!existing.length) await guard();
  // The body stays under GitHub's limit (proposalBody): past about 200 withheld filings it lists what fits and links the
  // register committed at this exact head and this run's step summary, which carry every issuer and clearing row.
  assert.match(env.GITHUB_RUN_ID,/^\d+$/);
  const pr=existing[0]??api("pulls",{head:branch,base:"main",title:"Refresh DeepValue for "+session,
    body:proposalBody(evidenceRegister(),{
      before:"Data only. Snapshot "+id+". Automated CI https://github.com/"+repo+"/actions/runs/"+ready.ci+".\n\n",
      after:"\n\nEvidence SHA-256 "+env.EVIDENCE,
      full:["https://github.com/"+repo+"/blob/"+head+"/src/data/universe/pending-filings.json",
        "https://github.com/"+repo+"/actions/runs/"+env.GITHUB_RUN_ID]})});
  note("Proposal "+pr.html_url);
  const clean=()=>{
    const current=api("pulls/"+pr.number);
    assert(current.head.sha===head && current.base.sha===base && current.head.ref===branch &&
      current.head.repo.full_name===repo && current.base.ref==="main" && current.state==="open" &&
      current.user.login==="github-actions[bot]" && !current.draft);
    return current.mergeable && current.mergeable_state==="clean" && checks(head);
  };
  // The CI run `propose` dispatched never counts for the pull request, and GitHub holds the pull request's own ci.yml run
  // until it is approved: this job approves exactly that run and waits for it (publishControls.mjs). If it cannot, the
  // operator finishes the release as below, and the resume path checks the merge, CI on main and production.
  const recovery="Verify the intended open bot PR "+pr.html_url+" still targets main at "+base+" from "+branch+
    " at "+head+". Confirm the required pull_request check and Vercel both pass. Only then merge with a merge commit: "+
    "`gh api -X PUT repos/"+repo+"/pulls/"+pr.number+"/merge -f sha="+head+" -f merge_method=merge`. "+resume;
  try {
    await awaitMergeable({clean,sha:head,ref:branch,base,pr,recovery,api,controls,sleep,note});
  } catch(error) {
    note("Merge stopped. "+error.message+(error.message.includes(recovery)?"":" "+recovery));
    throw error;
  }
  await guard();
  checkHead(head);
  assert(checks(head));
  controls();
  const result=api("pulls/"+pr.number+"/merge",{sha:head,merge_method:"merge"},"PUT");
  assert(result.merged);
  const merged=api("git/commits/"+result.sha);
  assert.deepEqual(merged.parents.map(p=>p.sha),[base,head]);
  assert.equal(merged.tree.sha,tree);
  assert.equal(main(),merged.sha);
  note("Merged "+merged.sha+". Waiting for production checks.");
  output("merged",merged.sha);
  await verifyMain(merged,base);
} else if(command==="resume"){
  controls();
  assert.equal(main(),base,"Main has changed");
  const merged=api("git/commits/"+base);
  assert(merged.tree.sha===tree && merged.parents.length===2);
  const [previous,head]=merged.parents.map(p=>p.sha);
  const prs=api("commits/"+base+"/pulls").filter(p=>p.merge_commit_sha===base && p.merged_at &&
    p.base.ref==="main" && p.head.sha===head && p.head.ref===branch && p.head.repo?.full_name===repo &&
    p.user.login==="github-actions[bot]" && p.body?.includes("Snapshot "+id+"."));
  assert.equal(prs.length,1,"Not a recoverable weekly release");
  const proposal=api("git/commits/"+head);
  assert.deepEqual(proposal.parents.map(p=>p.sha),[previous]);
  assert(proposal.tree.sha===tree && checks(head));
  const current=await status();
  assert(current.revision===previous && current.id===prior && current.date<session);
  controls();
  output("merged",base);
  await verifyMain(merged,previous);
} else throw Error("Unknown release phase");
