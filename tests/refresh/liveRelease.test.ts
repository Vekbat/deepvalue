import { expect,it } from "vitest";
import { readFileSync } from "node:fs";
import { ciReceipts,computationReceipts } from "../../scripts/refresh/checkReceipts";
import { explainChanges,priorClose } from "../../scripts/refresh/liveStage";
import { observation } from "../../scripts/refresh/liveInputs";
import { citedNote,limitations } from "../../src/data/universe/transactionNotes";
import type { MarketHistory } from "../../scripts/refresh/marketData";

it("isolates collection, data-only push, exact checks and anonymous receipt",()=>{
  const workflow=readFileSync(".github/workflows/refresh.yml","utf8");
  const [reader,writer,receipt]=workflow.split(/\n  (?:publish|receipt):/);
  expect(reader).toContain("scripts/refresh/liveStage.ts");
  expect(reader).not.toMatch(/: write|pull_request_target/);
  expect(writer).toContain("needs.collect.result == 'success'");
  expect(writer).toContain("actions: write");
  expect(writer).toContain("scripts/refresh/verifyProposal.ts");
  expect(writer).not.toMatch(/secrets\.|npm ci\n|pull_request_target/);
  expect(receipt).toContain("needs.publish.outputs.merged");
  expect(receipt).toContain("--public --receipt");
  expect(receipt).not.toMatch(/: write|secrets\./);
  expect(workflow).not.toMatch(/persist-credentials: true|continue-on-error|pull_request_target/);
  for(const use of workflow.matchAll(/uses: [^@]+@(\S+)/g))expect(use[1]).toMatch(/^[a-f0-9]{40}$/);
});

it("binds share evidence to the scheduled main job, the target week and the original run",()=>{
  const capture=readFileSync(".github/workflows/share-observations.yml","utf8");
  const workflow=readFileSync(".github/workflows/refresh.yml","utf8");
  expect(capture).toContain('cron: "15 11 * * 4"');
  expect(capture).toContain('timezone: "America/New_York"');
  expect(capture).toContain("scripts/refresh/shareObservations.ts");
  expect(capture).toContain("subsidiary-shares-${{ steps.observe.outputs.friday }}");
  expect(capture).not.toMatch(/workflow_dispatch|: write|secrets\.|persist-credentials: true/);
  expect(workflow).toContain("share-observations.yml/runs?event=schedule&branch=main&status=success");
  expect(workflow).toContain('.head_repository.full_name == "Vekbat/deepvalue"');
  expect(workflow).toContain('.created_at[:10] == $day');
  expect(workflow).toContain('gh run download "$id" -n "subsidiary-shares-$TARGET_FRIDAY"');
  expect(workflow).toContain("SHARE_RUN_ID: ${{ steps.shares.outputs.run_id }}");
});

it("rejects missing, skipped, failed or unrelated CI evidence",()=>{
  const head="b".repeat(40);
  const names=["Run npm run lint","Run npm run typecheck","Run npm test","Run npm run build","Run npm run memos:check",
    "Install Chromium and WebKit","Verify browser journeys","Download and reconcile Excel workbooks",
    'Run npm run market:reconcile -- --out "$RUNNER_TEMP/financials.json"',
    "Bind dispatched CI to the reviewed snapshot and Git tree"];
  const steps=names.map(name=>({name,conclusion:"success",started_at:"2026-12-11T23:15:00Z",completed_at:"2026-12-11T23:15:10Z"}));
  const jobs=[{name:"check",head_sha:head,conclusion:"success",id:1,steps}];
  const receipts=ciReceipts(jobs,head);
  expect(receipts.browser.evidence).not.toEqual(receipts.exports.evidence);
  for (const index of [6,7]) {
    expect(()=>ciReceipts([{...jobs[0],steps:steps.filter((_,i)=>i!==index)}],head)).toThrow();
    expect(()=>ciReceipts([{...jobs[0],steps:[...steps,steps[index]]}],head)).toThrow();
  }
  expect(ciReceipts(jobs,head).test.ms).toBe(10000);
  expect(()=>ciReceipts(jobs,"a".repeat(40))).toThrow();
  for(const state of ["skipped","failure"]) {
    steps[2].conclusion=state;
    expect(()=>ciReceipts(jobs,head)).toThrow("npm test");
  }
  steps[2].conclusion="success";
  steps.pop();
  expect(()=>ciReceipts(jobs,head)).toThrow();
  expect(()=>computationReceipts([{script:"briefs",ms:4}])).toThrow();
});

it("only clears the reviewed valuation exclusion, never an unrelated failure",()=>{
  const note=limitations.STE;
  const moves=[{ticker:"STE",before:50,after:null,quote:0.1,change:null,reasons:["availability","method"],contributions:{}}];
  const issue={ticker:"STE",field:"valuation",reason:"availability or reason changed",before:null,blocking:true,
    after:citedNote(note)};
  expect(issue.after).toMatch(/\d{6}\)\.$/);
  const run=(field:string)=>explainChanges({moves,coverageChanges:[{...issue,field}]},["STE"]);
  expect(run("valuation")).toEqual([]);
  expect(run("currentShares")).toHaveLength(1);
  expect(explainChanges({moves,coverageChanges:[]},[])).not.toHaveLength(0);
});

it("rejects a changed earlier price and checks the original basis across splits",()=>{
  const h:MarketHistory={symbol:"TEST",currency:"USD",provider:"fixture",firstSession:"2020-01-01",exchangeTimezone:"America/New_York",adjustment:"split-adjusted-to-target+total-return",bars:[{date:"2026-12-04",close:50,open:50,high:51,low:49,adjustedClose:50}],splits:[{date:"2026-12-08",numerator:2,denominator:1}]};
  expect(()=>priorClose(h,"2026-12-04",100)).not.toThrow();
  expect(()=>priorClose(h,"2026-12-04",50)).toThrow();
});

it("rejects FX after the cutoff, a wrong currency and corporate actions",()=>{
  const frame={meta:{symbol:"AUDUSD=X",currency:"USD",exchangeTimezoneName:"Europe/London",dataGranularity:"5m"},
    timestamp:[Date.parse("2026-12-11T22:55Z")/1000],indicators:{quote:[{close:[0.65]}]}};
  const inspect=()=>observation({chart:{result:[frame],error:null}},"AUDUSD=X","FX","2026-12-11","2026-12-08");
  expect(inspect().price).toBe(0.65);
  frame.timestamp[0]+=300;
  expect(inspect).toThrow();
  frame.timestamp[0]-=300;
  frame.meta.currency="HKD";
  expect(inspect).toThrow();
  frame.meta.currency="USD";
  Object.assign(frame,{events:{splits:{s:{date:frame.timestamp[0]}}}});
  expect(inspect).toThrow();
});

it("marks material beta drift for review even with complete attribution",()=>{
  const move={ticker:"TEST",before:100,after:112,change:0.12,quote:0,reasons:[],
    contributions:{"quotes, actions and filings":0,rates:0,betas:12,"minority claims":0,residual:0}};
  const coverage={ticker:"TEST",field:"weekly.raw",before:1,after:1.25,reason:"beta move over 10%",blocking:true};
  expect(explainChanges({moves:[move],coverageChanges:[coverage]},[]))
    .toEqual(["TEST beta contribution over 10%","TEST weekly.raw beta move over 10%"]);
});

it("holds peer risk jumps and beta-driven headlines even when individual OLS checks pass", () => {
  const move={ticker:"RTX",before:114.45,after:136.54,change:.193,quote:0,reasons:["headline move over 10%"],
    contributions:{"quotes, actions and filings":0,rates:0,betas:22.09,"minority claims":0,residual:0}};
  const issue={ticker:"RTX",field:"peerBetaMedian",before:.7515,after:.4035,reason:"beta move over 10%",blocking:true};
  const review=(field:string,betas:number)=>explainChanges({moves:[{...move,contributions:{
    ...move.contributions,betas,"quotes, actions and filings":22.09-betas}}],coverageChanges:[{...issue,field}]},[]);
  expect(review("peerBetaMedian",0)).toEqual(["RTX headline move over 10%","RTX peerBetaMedian beta move over 10%"]);
  expect(review("startingBeta",0)).toContain("RTX startingBeta beta move over 10%");
  // Individual beta jumps now also trigger the independent Release 2 review.
  expect(review("weekly.raw",22.09)).toEqual(["RTX beta contribution over 10%","RTX headline move over 10%","RTX weekly.raw beta move over 10%"]);
  expect(review("weekly.raw",0)).toEqual(["RTX weekly.raw beta move over 10%"]);
  const headline=(betas:number)=>explainChanges({moves:[{...move,contributions:{
    ...move.contributions,betas,"quotes, actions and filings":22.09-betas}}],coverageChanges:[]},[]);
  expect(headline(0)).toEqual([]);
  expect(headline(11.1)).toEqual(["RTX headline move over 10%"]);
  expect(headline(22.09)).toEqual(["RTX beta contribution over 10%","RTX headline move over 10%"]);
});
