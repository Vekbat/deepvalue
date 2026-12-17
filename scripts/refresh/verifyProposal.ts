import { strict as assert } from "node:assert";
import { readFileSync,writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { sha,digest } from "../../src/data/contentDigest";
import { MarketManifest } from "../../src/data/marketStatus";
import { checks,commit,Run,verdict,type Verdict } from "./contract";
import { verifyTree } from "./tree";
import { weeklyPolicy } from "./policy";
import { ciReceipts,computationReceipts } from "./checkReceipts";
import { proposalReview } from "./proposalReview";
import { pinnedPeriods } from "./overrideGuards";
import { reviewsFor } from "./riskReviews";
import { readManifest } from "../universe/manifest";
import { ReviewHold,recordHold } from "./holds";
import { PendingFilings, publishedHeadlines, verifyRegister } from "./pendingFilings";
import { verifyCleared } from "./transactionReview";
import { statementBasis, type StatementBasis } from "../../src/data/universe/filingHolds";

// A review verdict is final for this Friday: record it so the catch-up crons
// skip the week. Integrity, CI and retry outcomes stay retryable.
export function settle(decision: Verdict) {
  if(decision.decision==="hold") throw new ReviewHold("Proposal review: "+decision.reasons.join(", "));
  assert.equal(decision.decision,"ready");
}

/**
 * The register against the release this checkout publishes (main, whose saved data and register are on disk; the
 * candidate is only in the index): every held value is rebuilt from main's own published Terminal rows, never from
 * values the proposal supplies, and every filing or note leaving the register must have been cleared by a reviewed
 * decision or reflected in the candidate's saved statements (`statements`: the issuer's own 10-Q or 10-K whose figures
 * run latest there, and the period they end, plan P3). The release is loaded only here, so the rest of this module stays importable without the
 * server workspace.
 */
export async function verifyHeld(register:PendingFilings,priorRegister:PendingFilings,
  statements:(ticker:string)=>Pick<StatementBasis,"covers">|null) {
  const { screenRows } = await import("../../src/components/landing/screenData");
  verifyRegister(register,priorRegister,publishedHeadlines(await screenRows()));
  verifyCleared(register,priorRegister,statements);
}

// Runs on the unmodified trusted main checkout, without a write token.
// The upstream job binds the evidence and the complete patch independently.
async function main() {
  const env=process.env;
  const home=env.RUNNER_TEMP;
  assert(home && !env.GH_TOKEN && !env.GITHUB_TOKEN && !env.SEC_CONTACT_EMAIL && env.GITHUB_REF==="refs/heads/main");
  const bytes=readFileSync(join(home,"proposal","evidence.json"));
  assert.equal(sha(bytes),env.EVIDENCE);
  const report=JSON.parse(bytes.toString());
  const run=Run.parse(report.run), snapshot=MarketManifest.parse(report.snapshot), previous=MarketManifest.parse(report.prior);
  assert.equal(snapshot.id,env.SNAPSHOT);
  assert.equal(run.base,env.GITHUB_SHA);
  assert.equal(run.runId,env.GITHUB_RUN_ID);
  const tree=commit.parse(env.TREE);
  assert.equal(report.tree,tree);
  const members=(await readManifest()).entries.map(e=>e.ticker);
  const pathsHash=verifyTree(process.cwd(),run.base,tree,members,report.changes);
  assert.equal(pathsHash,report.pathsHash);
  const files=report.changes as {path:string}[];
  assert(files.length>=members.length && members.every(t=>files.some(f=>f.path==="src/data/demo/"+t+".json")));
  const git=(...args:string[])=>execFileSync("git",args,{encoding:"utf8"}).trim();
  assert.equal(git("rev-parse","HEAD"),run.base);
  assert.equal(git("write-tree"),tree);
  assert.equal(report.financials.companies,members.length);
  assert.equal(report.regression.weekly+report.regression.shortWeekly,snapshot.companies+snapshot.outsidePeers);
  assert.equal(report.regression.monthly+report.regression.shortMonthly,report.regression.weekly);
  assert.equal(report.rates.observations.length,7);
  assert.equal(report.fx.length,2);
  const ci=JSON.parse(readFileSync(join(home,"checked.json"),"utf8"));
  assert(ci.head_sha===commit.parse(env.HEAD_SHA) && ci.conclusion==="success" && ci.event==="workflow_dispatch" &&
    ci.path===".github/workflows/ci.yml" && ci.repository.full_name==="Vekbat/deepvalue" && ci.head_branch===env.BRANCH);
  const checked=ciReceipts(ci.jobs,ci.head_sha);
  const processes=computationReceipts(report.completed);
  assert.equal(report.quotes,snapshot.companies+snapshot.outsidePeers);
  assert.equal(report.issuers,report.quotes+3);
  assert.equal(report.minorityClaims.length,6);
  assert.equal(report.details.counts.tied,report.counts.periodic);
  assert.equal(report.rows.length,snapshot.companies);
  assert.deepEqual(report.rows.map((r:{ticker:string})=>r.ticker).sort(),members.sort());
  // The withheld issuers in the evidence must be exactly the register the candidate publishes.
  const register=PendingFilings.parse(JSON.parse(execFileSync("git",["show",tree+":src/data/universe/pending-filings.json"],
    {encoding:"utf8",maxBuffer:4*1024*1024})));
  assert.deepEqual(register,PendingFilings.parse(report.register),"Withheld issuers differ from the evidence");
  assert.equal(register.asOf,snapshot.date);
  const priorRegister=PendingFilings.parse(JSON.parse(readFileSync("src/data/universe/pending-filings.json","utf8")));
  assert.equal(priorRegister.asOf,previous.date,"Published register is from another release");
  // Each issuer's statements as the candidate saves them: a member's workspace, or an outside peer's saved filings.
  const show=(path:string)=>JSON.parse(execFileSync("git",["show",tree+":"+path],{encoding:"utf8",maxBuffer:16*1024*1024}));
  let outside:Record<string,Parameters<typeof statementBasis>[0]>|undefined;
  await verifyHeld(register,priorRegister,ticker=>{
    if(members.includes(ticker)) return statementBasis(show("src/data/demo/"+ticker+".json").financials);
    outside??=show("src/data/reference/outside-filings.json") as Record<string,Parameters<typeof statementBasis>[0]>;
    const company=outside[ticker];
    return company ? statementBasis(company) : null;
  });
  // Read the actual candidate blobs, independent of the collector's expiry claims.
  const periods=Object.fromEntries(Object.keys(pinnedPeriods).map(ticker=>{
    const company=JSON.parse(execFileSync("git",["show",tree+":src/data/demo/"+ticker+".json"],
      {encoding:"utf8",maxBuffer:2*1024*1024}));
    return [ticker,company.financials.source.latestFiledPeriod];
  }));
  const records={
    lineage:[run.base,previous.id,snapshot.id],rights:report.providers,calendar:[run.session,run.close,run.cutoff],
    membership:[report.membership,report.issuers],filings:[report.sec,report.events,report.filings,report.counts,register],
    text:[processes,report.references],prices:[report.market,report.quotes],actions:[report.splits,report.market],
    peers:[processes,snapshot.outsidePeers],minorities:[report.fx,report.minorityClaims,report.inputs],rates:report.rates,
    betas:[report.regression,report.fallback],multiples:[processes,report.steps["universe/peer-multiples"]],
    lens:[processes,report.steps["universe/lens-figures"]],financials:[report.financialHash,report.financials],
    moves:[report.coverageChanges,report.rows,report.holds],memos:[processes,snapshot.local,snapshot.reviewed],
    tree:[tree,pathsHash]
  };
  const prepared=Object.fromEntries(Object.entries(records).map(([step,record])=>[step,{
    evidence:digest([env.EVIDENCE,step,record]),ms:report.durationMs}]));
  const receipts={...prepared,...checked};
  assert.deepEqual(Object.keys(receipts).sort(),[...checks].sort());
  const requiredProviders=[...weeklyPolicy.required];
  const decision=verdict({run,snapshot,previous,tree,pathsHash,origin:"live",partial:false,
    requiredProviders,approvedProviders:report.providers,reviewRequired:true,
    ...proposalReview({...report,priorRegister},periods,snapshot.id,[receipts.financials.evidence,receipts.moves.evidence,receipts.test.evidence],
      reviewsFor(snapshot.date)),
    checks:checks.map(step=>({step,snapshot:snapshot.id,tree,result:"passed",...receipts[step],
      attempts:step in checked?ci.run_attempt:1}))},weeklyPolicy);
  console.log(decision);
  settle(decision);
  writeFileSync(join(home,"ready.json"),JSON.stringify({decision,tree,base:run.base,head:ci.head_sha,
    snapshot:snapshot.id,evidence:env.EVIDENCE,ci:ci.id}),{flag:"wx"});
}
if(process.argv[1]===fileURLToPath(import.meta.url))void main().catch(error=>{recordHold(error); throw error;});
