import { expect,it } from "vitest";
import { readFileSync } from "node:fs";
import { ciReceipts,computationReceipts } from "../../scripts/refresh/checkReceipts";
import { explainChanges,priorClose,reviewChanges,RISK_MATERIALITY,slopeNoise } from "../../scripts/refresh/liveStage";
import { contain } from "../../scripts/refresh/containment";
import { containmentText } from "../../src/data/universe/filingHolds";
import { compareCoverage } from "../../scripts/refresh/moves";
import { proposalReview } from "../../scripts/refresh/proposalReview";
import { pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { RiskReview,reviewsFor } from "../../scripts/refresh/riskReviews";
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

it("holds a material beta contribution but not the single slope that caused it",()=>{
  // A 12% headline move is labelled one by the comparison (moves.ts compare), and the review requires the label anyway.
  const move={ticker:"TEST",before:100,after:112,change:0.12,quote:0,reasons:["headline move over 10%"],
    contributions:{"quotes, actions and filings":0,rates:0,betas:12,"minority claims":0,residual:0}};
  const coverage={ticker:"TEST",field:"weekly.raw",before:1,after:1.25,reason:"beta move over 10%",blocking:true};
  const held=["TEST beta contribution over 10% (100 -> 112) betas 12","TEST headline move over 10% (100 -> 112) betas 12"];
  expect(explainChanges({moves:[move],coverageChanges:[coverage]},[])).toEqual(held);
  expect(explainChanges({moves:[{...move,reasons:[]}],coverageChanges:[coverage]},[])).toEqual(held);
  const quiet={...move,after:101,reasons:[],contributions:{...move.contributions,betas:1}};
  for(const field of ["weekly.raw","weekly.unlevered","monthly.raw","monthly.unlevered"])
    for(const reason of ["beta move over 10%","sign reversal","zero baseline"])
      expect(explainChanges({moves:[quiet],coverageChanges:[{...coverage,field,reason}]},[])).toEqual([]);
  // Regression windows that shrink or go backwards, and lost coverage, still hold.
  for(const [field,reason] of [["weekly","window regressed"],["monthly","short regression window"],["weekly","coverage changed"]])
    expect(explainChanges({moves:[quiet],coverageChanges:[{...coverage,field,reason,after:null}]},[])).toHaveLength(1);
});

it("holds peer risk jumps and beta-driven headlines even when individual OLS checks pass", () => {
  const move={ticker:"RTX",before:114.45,after:136.54,change:.193,quote:0,reasons:["headline move over 10%"],
    contributions:{"quotes, actions and filings":0,rates:0,betas:22.09,"minority claims":0,residual:0}};
  const issue={ticker:"RTX",field:"peerBetaMedian",before:.7515,after:.4035,reason:"beta move over 10%",blocking:true};
  const review=(field:string,betas:number,reason=issue.reason)=>explainChanges({moves:[{...move,contributions:{
    ...move.contributions,betas,"quotes, actions and filings":22.09-betas}}],coverageChanges:[{...issue,field,reason}]},[]);
  // A peer or starting median that moves the headline more than 2% holds,
  // and so does the headline it drives.
  expect(RISK_MATERIALITY).toBe(0.02);
  expect(review("peerBetaMedian",3)).toEqual(["RTX headline move over 10% (114.45 -> 136.54) betas 3",
    "RTX peerBetaMedian beta move over 10% (0.7515 -> 0.4035)"]);
  expect(review("startingBeta",3)).toContain("RTX startingBeta beta move over 10% (0.7515 -> 0.4035)");
  // Within 2% of the prior headline (2.289 here) the move is recorded, not held.
  expect(review("peerBetaMedian",2.28)).toEqual([]);
  expect(review("startingBeta",-2.28)).toEqual([]);
  expect(review("peerBetaMedian",-2.3)).toContain("RTX peerBetaMedian beta move over 10% (0.7515 -> 0.4035)");
  // Other risk reasons hold whatever the contribution.
  expect(review("startingBeta",0,"sign reversal")).toContain("RTX startingBeta sign reversal (0.7515 -> 0.4035)");
  expect(review("peerBetaMedian",0,"zero baseline")).toContain("RTX peerBetaMedian zero baseline (0.7515 -> 0.4035)");
  // A single slope does not hold. The beta step it drives still does.
  expect(review("weekly.raw",22.09)).toEqual(["RTX beta contribution over 10% (114.45 -> 136.54) betas 22.09",
    "RTX headline move over 10% (114.45 -> 136.54) betas 22.09"]);
  expect(review("weekly.raw",0)).toEqual([]);
  const headline=(betas:number)=>explainChanges({moves:[{...move,contributions:{
    ...move.contributions,betas,"quotes, actions and filings":22.09-betas}}],coverageChanges:[]},[]);
  expect(headline(0)).toEqual([]);
  expect(headline(11.1)).toEqual(["RTX headline move over 10% (114.45 -> 136.54) betas 11.1"]);
  expect(headline(22.09)).toEqual(["RTX beta contribution over 10% (114.45 -> 136.54) betas 22.09",
    "RTX headline move over 10% (114.45 -> 136.54) betas 22.09"]);
  // Membership changes hold even when the headline barely moves.
  const pool=compareCoverage([{ticker:"RTX",warnings:[],unavailable:[],calculations:{},peerRiskPool:["GD","LMT","NOC"]}],
    [{ticker:"RTX",warnings:[],unavailable:[],calculations:{},peerRiskPool:["BA","GD","LMT","NOC"]}],{},{});
  const membership="RTX peerRiskPool peer membership changed (GD,LMT,NOC -> BA,GD,LMT,NOC)";
  expect(explainChanges({moves:[],coverageChanges:pool},[])).toEqual([membership]);
  const still={...move,after:114.45,change:0,reasons:[],contributions:{...move.contributions,betas:0}};
  expect(explainChanges({moves:[still],coverageChanges:pool},[])).toEqual([membership]);
  // Without a measured headline on both sides, or a finite beta step, a median move holds.
  const median=[{...issue}];
  const held=["RTX peerBetaMedian beta move over 10% (0.7515 -> 0.4035)"];
  expect(explainChanges({moves:[],coverageChanges:median},[])).toEqual(held);
  for(const m of [{...still,after:null,change:null,contributions:{}},{...still,before:null,change:null,contributions:{}},
    {...still,contributions:{...still.contributions,betas:Number.NaN}}])
    expect(explainChanges({moves:[m],coverageChanges:median},[])).toContain(held[0]);
  expect(proposalReview({rows:[],coverageChanges:median,withheld:[],holds:[]},{},"id",[]).review!.gaps)
    .toContain("RTX peerBetaMedian beta move over 10%");
});

it("clears a reviewed beta hold only at the exact session, ticker, field and values", () => {
  const move={ticker:"RTX",before:114.45,after:136.54,change:.193,quote:0,reasons:["headline move over 10%"],
    contributions:{"quotes, actions and filings":0,rates:0,betas:22.09,"minority claims":0,residual:0}};
  const issue={ticker:"RTX",field:"peerBetaMedian",before:.7515,after:.4035,reason:"beta move over 10%",blocking:true};
  const stage={moves:[move],coverageChanges:[issue]};
  const base={session:"2026-12-18",ticker:"RTX",reviewer:"lead",evidence:"Peer median reviewed against the filed peer list"};
  const risk=RiskReview.parse({...base,field:"peerBetaMedian",before:.7515,after:.4035});
  const value=RiskReview.parse({...base,field:"valuation",before:114.45,after:136.54,contribution:22.09});
  expect(explainChanges(stage,[],reviewsFor("2026-12-18",[risk,value]))).toEqual([]);
  // Each hold needs its own review.
  expect(explainChanges(stage,[],[risk])).toEqual(["RTX beta contribution over 10% (114.45 -> 136.54) betas 22.09",
    "RTX headline move over 10% (114.45 -> 136.54) betas 22.09"]);
  expect(explainChanges(stage,[],[value])).toEqual(["RTX headline move over 10% (114.45 -> 136.54) betas 22.09",
    "RTX peerBetaMedian beta move over 10% (0.7515 -> 0.4035)"]);
  // A valuation review names the beta contribution it saw. The same headline
  // values reached by a different beta step hold again.
  const shifted={...stage,moves:[{...move,contributions:{...move.contributions,betas:20,"quotes, actions and filings":2.09}}]};
  const again=["RTX beta contribution over 10% (114.45 -> 136.54) betas 20","RTX headline move over 10% (114.45 -> 136.54) betas 20"];
  expect(explainChanges(shifted,[],[risk,value])).toEqual(again);
  expect(explainChanges(shifted,[],[risk,{...value,contribution:20}])).toEqual([]);
  const periods=Object.fromEntries(Object.entries(pinnedPeriods).map(([t,[period]])=>[t,period]));
  const review=proposalReview({rows:shifted.moves,coverageChanges:[issue],withheld:[],holds:[]},periods,"id",[],[risk,value]);
  expect(review.review!.gaps).toEqual([...again,"RTX beta contribution over 10% of prior valuation"]);
  // A different value, ticker, field or week does not clear anything.
  for(const other of [{...risk,after:.4036},{...risk,ticker:"GD"},{...risk,field:"startingBeta" as const}])
    expect(explainChanges(stage,[],[other,value])).toContain("RTX peerBetaMedian beta move over 10% (0.7515 -> 0.4035)");
  expect(explainChanges(stage,[],reviewsFor("2026-12-25",[risk,value]))).toHaveLength(3);
  // Never a non-beta hold, even for the same ticker and values.
  const lost={moves:[{...move,reasons:["availability"]}],coverageChanges:[{...issue,field:"currentShares",reason:"availability or reason changed"}]};
  expect(explainChanges(lost,[],[risk,value])).toEqual(["RTX availability","RTX currentShares availability or reason changed"]);
  expect(()=>RiskReview.parse({...base,field:"currentShares",before:1,after:2})).toThrow();
  // A valuation review must name its contribution, and only a valuation review may.
  expect(()=>RiskReview.parse({...base,field:"valuation",before:114.45,after:136.54})).toThrow();
  expect(()=>RiskReview.parse({...base,field:"peerBetaMedian",before:.7515,after:.4035,contribution:22.09})).toThrow();
  expect(()=>RiskReview.parse({...base,field:"valuation",before:114.45,after:136.54,contribution:Number.NaN})).toThrow();
});

it("replays the real December beta week with no holds from single-security slopes", () => {
  const week=JSON.parse(readFileSync("tests/refresh/fixtures/betaWeek-2026-12.json","utf8"));
  const rows=[{ticker:"AAPL",warnings:[],unavailable:[],calculations:{}}];
  const coverageChanges=compareCoverage(rows,rows,week.before,week.after);
  // 272 slope moves across 127 securities, each held by the previous release.
  expect(coverageChanges).toHaveLength(272);
  expect(new Set(coverageChanges.map(c=>c.ticker)).size).toBe(127);
  expect(coverageChanges.every(slopeNoise)).toBe(true);
  expect(explainChanges({moves:[],coverageChanges},[])).toEqual([]);
  const review=proposalReview({rows:[],coverageChanges,withheld:[],holds:[]},
    Object.fromEntries(Object.entries(pinnedPeriods).map(([t,[period]])=>[t,period])),"id",[]);
  expect(review.review!.gaps).toEqual([]);
  expect(review.findings).toHaveLength(272);
  expect(review.findings.every(f=>f.severity==="info" && f.step==="betas")).toBe(true);
});

it("replays the real December peer-median week: twelve 10% median moves, no material headline effect", () => {
  const week=JSON.parse(readFileSync("tests/refresh/fixtures/riskWeek-2026-12.json","utf8"));
  expect(week.coverageChanges).toHaveLength(12);
  expect(week.coverageChanges.every((c:{field:string,reason:string})=>
    c.field==="peerBetaMedian" && c.reason==="beta move over 10%")).toBe(true);
  // The largest beta step is VRTX: -6.78 on 489.85, 1.38%.
  const share=Math.max(...week.moves.map((m:{before:number,contributions:{betas:number}})=>
    Math.abs(m.contributions.betas)/m.before));
  expect(share).toBeCloseTo(0.01384,5);
  expect(explainChanges(week,[])).toEqual([]);
  const review=proposalReview({rows:week.moves,coverageChanges:week.coverageChanges,withheld:[],holds:[]},
    Object.fromEntries(Object.entries(pinnedPeriods).map(([t,[period]])=>[t,period])),"id",[]);
  expect(review.review!.gaps).toEqual([]);
  expect(review.findings.filter(f=>f.step==="betas")).toHaveLength(12);
  expect(review.findings.every(f=>f.severity==="info")).toBe(true);
  // The same medians with a beta step past 2% of the prior headline hold.
  // The headline moves by the same amount; only its attribution shifts to betas.
  const vrtx=week.moves.map((m:{ticker:string,contributions:Record<string,number>})=>m.ticker!=="VRTX"?m:
    {...m,contributions:{...m.contributions,betas:-9.8,
      "quotes, actions and filings":m.contributions["quotes, actions and filings"]+m.contributions.betas+9.8}});
  expect(explainChanges({...week,moves:vrtx},[])).toEqual(["VRTX peerBetaMedian beta move over 10% (0.255 -> 0.281)"]);
  const held=proposalReview({rows:vrtx,coverageChanges:week.coverageChanges,withheld:[],holds:[]},
    Object.fromEntries(Object.entries(pinnedPeriods).map(([t,[period]])=>[t,period])),"id",[]);
  expect(held.review!.gaps).toEqual(["VRTX peerBetaMedian beta move over 10% (0.255 -> 0.281)","VRTX peerBetaMedian beta move over 10%"]);
  // 2% of 489.85 is 9.797: a balanced step of 9.79 is recorded, 9.80 holds.
  const at=(betas:number)=>explainChanges({...week,moves:week.moves.map((m:{ticker:string,contributions:Record<string,number>})=>
    m.ticker!=="VRTX"?m:{...m,contributions:{...m.contributions,betas,
      "quotes, actions and filings":m.contributions["quotes, actions and filings"]+m.contributions.betas-betas}})},[]);
  expect(at(-9.79)).toEqual([]);
  expect(at(-9.8)).toHaveLength(1);
});

it("words a beta step over its limit apart from a move over 10% its beta inputs drove (review 8)",()=>{
  const register={schema:1 as const,asOf:"2026-12-11",issuers:[],releases:[]};
  const levels={gates:{},statements:()=>null};
  const move=(betas:number,after=112)=>({ticker:"ITW",before:100,after,change:(after-100)/100,quote:0,priorPrice:null,
    reasons:["headline move over 10%"],contributions:{"quotes, actions and filings":after-100-betas,rates:0,betas,"minority claims":0,residual:0}});
  const checks=(betas:number,coverageChanges:Parameters<typeof reviewChanges>[0]["coverageChanges"]=[])=>
    contain("2026-12-18",reviewChanges({moves:[move(betas)],coverageChanges},[]),register,levels,500).checks.ITW;
  // $100 to $112 with a $7 beta step: within the step's $10 limit, but the beta inputs drove most of the move.
  expect(reviewChanges({moves:[move(7)],coverageChanges:[]},[])).toEqual([{ticker:"ITW",
    text:"ITW headline move over 10% (100 -> 112) betas 7",containment:{kind:"beta",subject:"headline"}}]);
  const [headline]=checks(7);
  expect(containmentText(headline)).toBe("The model's value per share moved more than 10%, driven mainly by its beta inputs at the Dec 18, 2026 run.");
  // A $12 step is over its limit: one check, the step's, though the release reviews both holds.
  expect(explainChanges({moves:[move(12)],coverageChanges:[]},[])).toHaveLength(2);
  const [step]=checks(12);
  expect(step).toEqual({kind:"beta",subject:"valuation",since:"2026-12-18"});
  expect(containmentText(step)).toBe("The beta inputs alone moved the model's value per share by more than 10% of the prior value at the Dec 18, 2026 run.");
  // A $3 step with an open peer median change: the move is held for that change, one check named for it.
  const peer={ticker:"ITW",field:"peerBetaMedian",before:.75,after:.4,reason:"beta move over 10%",blocking:true};
  expect(checks(3,[peer])).toEqual([{kind:"beta",subject:"peerBetaMedian",since:"2026-12-18"}]);
  // A move the beta inputs did not drive, with nothing open, holds nothing.
  expect(reviewChanges({moves:[move(3)],coverageChanges:[]},[])).toEqual([]);
  // A beta step against the move offset it rather than drove it (review of 7290d3c3): $100 to $112 with +$19 from
  // other inputs and -$7 from the betas holds nothing, while the same -$7 step in a fall to $88 drove most of it.
  expect(move(-7).contributions["quotes, actions and filings"]).toBe(19);
  expect(reviewChanges({moves:[move(-7)],coverageChanges:[]},[])).toEqual([]);
  expect(reviewChanges({moves:[move(-7,88)],coverageChanges:[]},[])).toEqual([{ticker:"ITW",
    text:"ITW headline move over 10% (100 -> 88) betas -7",containment:{kind:"beta",subject:"headline"}}]);
});
