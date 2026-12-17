import { strict as assert } from "node:assert";
import { mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync } from "node:fs";
import { dirname,join } from "node:path";
import { randomUUID } from "node:crypto";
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
import { PendingFilings, pendingEvents, publishedHeadlines, verifyRegister } from "./pendingFilings";
import { reviewChanges } from "./liveStage";
import { type Unmapped, unmappedIssue, verifyContainment, verifyGates } from "./containment";
import { PeriodicEntry } from "./submissionWindow";
import { readableReports, reportTicker } from "./liveFilings";
import { type Activity, activityCounts, reportKey, reviewCounts } from "./secActivity";
import { SecProbeReport } from "./secProbe";
import { compare, compareCoverage, coverageReasons, type Move, requiredReasons } from "./moves";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { type ReaderReview, reviewTransactions, verifyCleared } from "./transactionReview";
import { EventEvidence } from "./eventEvidence";
import { type FilingCitation, filingReflected, statementBasis, type StatementBasis } from "../../src/data/universe/filingHolds";
import { noteKind } from "../../src/data/universe/filingRules";
import { decideAll, enterpriseValue, FilingDecisions, nextDecisions, readerEvidence, ReaderEvidence, readerForm, readerKey, readerOutcome,
  ReaderRequests, retryKeys, type SavedComparables, verifyReaderRegister } from "./filingReader";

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
  statements:(ticker:string)=>Pick<StatementBasis,"covers">|null,readerCleared:(symbol:string,event:{accession:string})=>boolean=()=>false) {
  const { screenRows } = await import("../../src/components/landing/screenData");
  verifyRegister(register,priorRegister,publishedHeadlines(await screenRows()));
  verifyCleared(register,priorRegister,statements,undefined,readerCleared);
}

/**
 * The AI filing reader's part of a proposal (plan Q1), recomputed here from the evidence it carries (filing-reads.json
 * and filing-documents.json, each bound by its hash in the evidence) and from main, never from the stage's outcomes: the
 * carried filings to read again, from main's decisions file and register (none with the reader off); this week's
 * candidates, from the SEC activity and the documents the stage screened (eventEvidence.ts), so a filing the screen did
 * not settle cannot go unread; every decision, from the saved documents, the recorded reads and main's enterprise values
 * (filingReader.ts decide, which recomputes each request and every quote check); the whole week's review replayed with
 * those decisions, which must be the review the evidence records; the decisions file the candidate tree saves; and the
 * register's treatment of each decision. With the reader off nothing may change: the decisions file is main's and no new
 * reader note appears. Returns which carried filings the reader published or noted, for verifyCleared.
 */
export function verifyReader(input:{evidence:{enabled:boolean;sha256:string;documents:string;decisions:string};bytes:Buffer;documents:Buffer;
  session:string;activity:Activity;priorRegister:PendingFilings;register:PendingFilings;published:unknown;candidate:unknown;
  comparables:SavedComparables;eventReviews:unknown;statements:(ticker:string)=>Pick<StatementBasis,"covers">|null}) {
  const {priorRegister,register,session}=input;
  assert.equal(sha(input.bytes),input.evidence.sha256,"The filing reads differ from the evidence");
  assert.equal(sha(input.documents),input.evidence.documents,"The screened filing documents differ from the evidence");
  const file=ReaderEvidence.parse(JSON.parse(input.bytes.toString()));
  const documents=EventEvidence.parse(JSON.parse(input.documents.toString()));
  assert(file.session===session && file.enabled===input.evidence.enabled,"The filing reads are for another run");
  const published=FilingDecisions.parse(input.published), saved=FilingDecisions.parse(input.candidate);
  const retry=file.enabled ? new Set(retryKeys(published,pendingEvents(priorRegister))) : new Set<string>();
  assert.deepEqual(file.retry,[...retry].sort(),"The filing reader's carried filings differ from main's decisions");
  const priorNotes=new Map(priorRegister.releases.map(r=>[readerKey(r.symbol,r.event.accession),r]));
  /** The week's review, replayed from the SEC activity, the screened documents and main's register: as JSON, as the evidence carries it. */
  const replay=(reader?:ReaderReview)=>JSON.parse(JSON.stringify(reviewTransactions(input.activity,documents,priorRegister,undefined,reader).reviews)) as unknown;
  if(!file.enabled) {
    assert(!file.packets.length && !file.reads.length && !file.skipped.length,"Filing reads recorded with the reader off");
    assert.deepEqual(saved,published,"The filing decisions changed with the reader off");
    for(const r of register.releases) if(r.reader) assert(isDeepStrictEqual(priorNotes.get(readerKey(r.symbol,r.event.accession))?.reader,r.reader),
      r.ticker+" "+r.event.accession+" carries a reader note with the reader off");
    assert.equal(digest([]),input.evidence.decisions);
    assert.deepEqual(replay(),input.eventReviews,"The week's filing review differs from the one its documents give");
    return {readerCleared:()=>false};
  }
  // This week's candidates, from the documents the stage screened: each has its packet, and each packet is one of them.
  const candidates=reviewTransactions(input.activity,documents,priorRegister,undefined,{retry}).candidates;
  const packets=new Set(file.packets.map(p=>readerKey(p.symbol,p.event.accession)));
  for(const c of candidates) assert(packets.has(readerKey(c.symbol,c.event.accession)),
    c.symbol+" "+c.event.accession+" is a filing the reader reads, and it was not read");
  const rebuilt=readerEvidence(ReaderRequests.parse({schema:1,session,enabled:true,reason:file.reason,retry:file.retry,
    packets:file.packets.filter(p=>candidates.some(c=>c.symbol===p.symbol && c.event.accession===p.event.accession))}),
    {schema:1,session,reads:file.reads,skipped:file.skipped,spend:{dollars:0,unknown:{requests:0,dollars:0}}},candidates);
  assert.deepEqual(rebuilt,file,"The filing reads name filings this week's review does not read");
  const decisions=decideAll(file,t=>enterpriseValue(t,input.comparables),session);
  assert.equal(digest(decisions),input.evidence.decisions,"The filing reader's decisions differ from the evidence");
  // The stage's review with those decisions: each published (no-impact), noted (filed-basis) or withheld, and every other
  // filing as the screen and the rules settle it.
  assert.deepEqual(replay({retry,outcomes:new Map(decisions.map(d=>[readerKey(d.symbol,d.accession),readerOutcome(d)]))}),input.eventReviews,
    "The week's filing review differs from the one its documents and the reader's decisions give");
  assert.deepEqual(saved,nextDecisions(session,decisions,published,register),"The saved filing decisions differ from the recomputed ones");
  verifyReaderRegister(saved.decisions,register,(t,e)=>filingReflected(e as FilingCitation,input.statements(t)));
  // With the reader on, every new note for a current report no rule covers is the reader's.
  for(const r of register.releases)
    if(!priorNotes.has(readerKey(r.symbol,r.event.accession)) && readerForm(r.event) && noteKind(r.event)==="filing")
      assert(r.reader,r.ticker+" "+r.event.accession+" is noted without the filing reader's decision");
  return {readerCleared:(symbol:string,event:{accession:string})=>decisions.some(d=>d.symbol===symbol && d.accession===event.accession &&
    d.outcome!=="withhold" && d.eventDigest===digest({symbol,event}))};
}

/**
 * The week's periodic reports, classified here from the SEC activity the evidence carries (its digest is the evidence's
 * `sec`), never from the stage's own classification: each report once, by accession; none interrupted or not requested;
 * each the mapping could read either read (`read`: in the candidate's saved statements) or among the mapping step's
 * failures (`failed`); every other one not read and not in the saved statements. Returns every report not read, from
 * which the containment is rebuilt. `saved` gives the accessions an issuer's candidate statements cite, or null for an
 * issuer the candidate saves no statements for.
 */
export function verifyReports(activity:Activity,read:readonly {cik:string;accession:string}[],failed:readonly Unmapped[],
  saved:(ticker:string)=>ReadonlySet<string>|null):Unmapped[] {
  const {counts}=reviewCounts(activity);
  assert(!counts.interrupted && !counts["not-requested"],"Unreconciled periodic reports: a review was interrupted or not requested");
  const {reports:readable,unmapped:untied,reviewed}=readableReports(activity.changes);
  const keys=reviewed.map(r=>r.ticker+"/"+r.accession);
  assert.equal(new Set(keys).size,keys.length,"Duplicate periodic report");
  assert.equal(reviewed.length,activityCounts(activity).periodic,"Periodic reports differ from the window");
  // Every report by its issuer and accession: co-registrants file one accession under each of their CIKs.
  const readableBy=new Map(readable.map(r=>[reportKey(r.reports[0].target),r]));
  // The mapping step's failures: each one of this window's readable reports, once.
  const failures=new Map<string,Unmapped>();
  for(const row of failed) {
    const id=reportKey(row.report), report=readableBy.get(id);
    assert(report && reportTicker(report)===row.ticker && row.subject==="mapping" && isDeepStrictEqual(row.report,report.reports[0].target) &&
      !failures.has(id),row.ticker+" "+row.report.accession+" is not a readable report of this window");
    failures.set(id,row);
  }
  // Read: exactly the readable reports that did not fail, each once.
  const reading=new Set(read.map(reportKey));
  assert.equal(reading.size,read.length,"A report is read twice");
  assert.deepEqual([...reading].sort(),[...readableBy.keys()].filter(a=>!failures.has(a)).sort(),"Reports read differ from the window's readable reports");
  for(const [id,report] of readableBy) {
    const ticker=reportTicker(report), {accession}=report.reports[0].target;
    const cites=saved(ticker)?.has(accession) ?? false;
    if(reading.has(id)) assert(cites,ticker+" "+accession+" read but not in the saved statements");
    else assert(!cites,ticker+" "+accession+" in the saved statements but not read");
  }
  for(const {ticker,report} of untied) assert(!saved(ticker)?.has(report.accession),ticker+" "+report.accession+" in the saved statements without tying");
  return [...untied,...failures.values()];
}

type Headline = Parameters<typeof compare>[0][number] & { gap?: number | null };
type Company = Parameters<typeof compareCoverage>[0][number];
/** A release's models as reconcile.ts audits them (each member's headline and checks), and its beta regressions. */
export type Models = { headlines: readonly Headline[]; companies: readonly Company[]; betas: Parameters<typeof compareCoverage>[2] };

const OFFLINE = join(dirname(fileURLToPath(import.meta.url)), "offline.cjs");
/**
 * reconcile.ts over the checkout at `root`, in its own process with the network off, as the stage runs it on each side
 * (stageData.ts): every member's unmasked headline and failing checks, and the beta regressions saved there.
 */
export function reconciledModels(root: string, scratch: string): Models {
  const out = join(scratch, "financials-" + randomUUID() + ".json");
  execFileSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/refresh/reconcile.ts", "--out", out], {
    cwd: root, stdio: ["ignore", "ignore", "inherit"], timeout: 10 * 60 * 1000,
    // Only what reconcile needs, as the stage runs it: no token or contact reaches it, and it reads no network.
    env: Object.fromEntries(Object.entries({ PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: process.env.NODE_ENV,
      DATA_MODE: "demo", NEXT_TELEMETRY_DISABLED: "1", NODE_OPTIONS: "--require " + OFFLINE }).filter(([, v]) => v !== undefined)) as unknown as NodeJS.ProcessEnv,
  });
  const report = JSON.parse(readFileSync(out, "utf8"));
  assert(report.ok, "The models do not reconcile");
  return { headlines: report.headlines, companies: report.companies,
    betas: JSON.parse(readFileSync(join(root, "src/data/reference/betas.json"), "utf8")).betas };
}

/**
 * The candidate tree, checked out on its own under `scratch` (here it is only in the index), with this checkout's
 * packages. verifyTree has already required that it changes data paths alone, so its code is this checkout's.
 */
export function checkoutTree(tree: string, scratch: string): string {
  const root = join(scratch, "candidate");
  const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "candidate.index") };
  execFileSync("git", ["read-tree", tree], { env });
  execFileSync("git", ["checkout-index", "--all", "--force", "--prefix=" + root + "/"], { env });
  symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir");
  return root;
}

/** The models main publishes from and the candidate tree computes, each reconciled on its own tree. */
export function releaseModels(tree: string, home: string): { prior: Models; candidate: Models } {
  const scratch = mkdtempSync(join(home, "models-"));
  try {
    return { prior: reconciledModels(process.cwd(), scratch), candidate: reconciledModels(checkoutTree(tree, scratch), scratch) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The comparison the evidence carries, rebuilt here from the models main and the candidate compute (`prior` and
 * `candidate`, releaseModels): every member is in it once; each move starts from main's own unmasked headline and price,
 * a held issuer's included, and ends at the candidate's, with each side's method, and names every reason those figures
 * require; the coverage comparison is the one their checks and betas give. Only the attribution is the stage's, and
 * reviewChanges and the proposal review check it. Returns each member's failing checks in the candidate, which
 * containment is measured against. (Review of 7290d3c3: a comparison that dropped GOOGL's change from DCF to peer
 * EV/EBITDA and its reason passed, and so did one that set 15 members unavailable.)
 */
export function verifyComparison(rows:readonly Move[],coverageChanges:readonly {ticker:string;field:string;before:unknown;after:unknown;reason:string;blocking:boolean}[],
  prior:Models,candidate:Models):Record<string,string[]> {
  const derived=new Map(compare([...prior.headlines],[...candidate.headlines]).map(m=>[m.ticker,m]));
  assert.deepEqual(rows.map(m=>m.ticker).sort(),[...derived.keys()].sort(),"The comparison's issuers differ from the models");
  for(const m of rows) {
    const d=derived.get(m.ticker)!;
    assert(m.before===d.before && (m.priorPrice ?? null)===d.priorPrice,m.ticker+" comparison does not start from main's model");
    assert(m.after===d.after && m.change===d.change && m.quote===d.quote && isDeepStrictEqual(m.methods,d.methods),
      m.ticker+" comparison does not end at the candidate's model");
    const missing=[...new Set([...d.reasons,...requiredReasons(m)])].filter(r=>!m.reasons.includes(r));
    assert(!missing.length,m.ticker+" comparison omits "+missing.join(", "));
  }
  for(const c of coverageChanges) {
    const allowed=coverageReasons(c as never);
    assert(allowed.some(a=>a.reason===c.reason && a.blocking===c.blocking),
      c.ticker+" "+c.field+" "+c.reason+" does not match its values");
  }
  assert.deepEqual(coverageChanges,compareCoverage([...prior.companies],[...candidate.companies],prior.betas,candidate.betas),
    "The coverage comparison differs from the models");
  return Object.fromEntries(candidate.companies.map(c=>[c.ticker,[...c.warnings]]));
}

/**
 * The issuers a reviewed decision withholds, from the SEC activity and the decisions on main (transactionReview.ts), never
 * the evidence's list (`listed`), which must agree: a listed issuer's availability and method changes are excused
 * (Gemini review of 7290d3c3: 15 members listed as withheld, with an empty register, set no value and passed).
 */
export function verifyWithheld(activity:Activity,prior:PendingFilings,listed:readonly string[]):string[] {
  const withheld=reviewTransactions(activity,[],prior).withheld;
  assert.deepEqual([...listed].sort(),withheld,"Withheld issuers differ from the decisions on record");
  return withheld;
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
  // Every periodic report this week, classified here from the SEC activity itself (plan P4).
  const unread=z.object({ticker:z.string(),subject:z.enum(["tie","mapping","multiple"]),report:PeriodicEntry});
  const containment=z.object({unmapped:z.array(unread),failed:z.array(unread),sec:z.unknown(),
    gates:z.record(z.string(),z.array(z.string()))}).parse(report.containment);
  assert.equal(digest(containment.sec),report.sec,"SEC activity differs from the evidence");
  const sec=SecProbeReport.parse(containment.sec);
  assert(sec.success && sec.activity && sec.activity.previous===previous.date && sec.activity.session===snapshot.date &&
    !sec.activity.interrupted && sec.activity.checked===sec.activity.expected && !sec.activity.failures.length,"Incomplete SEC submissions window");
  assert.deepEqual(activityCounts(sec.activity),report.counts,"SEC counts differ from the activity");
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
  const saved=(ticker:string)=>{
    if(members.includes(ticker)) return statementBasis(show("src/data/demo/"+ticker+".json").financials);
    outside??=show("src/data/reference/outside-filings.json") as Record<string,Parameters<typeof statementBasis>[0]>;
    const company=outside[ticker];
    return company ? statementBasis(company) : null;
  };
  // The AI filing reader's decisions, recomputed from the filing reads in the proposal and main's own data (plan Q1).
  const {readerCleared}=verifyReader({evidence:z.object({enabled:z.boolean(),sha256:z.string(),documents:z.string(),decisions:z.string()}).parse(report.reader),
    bytes:readFileSync(join(home,"proposal","filing-reads.json")),documents:readFileSync(join(home,"proposal","filing-documents.json")),
    session:snapshot.date,activity:sec.activity,priorRegister,register,
    published:JSON.parse(readFileSync("src/data/universe/filing-decisions.json","utf8")),candidate:show("src/data/universe/filing-decisions.json"),
    comparables:JSON.parse(readFileSync("src/data/reference/peer-multiples.json","utf8")),eventReviews:report.eventReviews,statements:saved});
  await verifyHeld(register,priorRegister,saved,readerCleared);
  // Each report read is in the candidate's saved statements and each one not read is not; the reports not read are
  // classified here, and the stage's list must agree.
  const company=(ticker:string):{filings:readonly {accession:string}[]}|undefined=>{
    if(members.includes(ticker)) return show("src/data/demo/"+ticker+".json").financials;
    outside??=show("src/data/reference/outside-filings.json") as Record<string,Parameters<typeof statementBasis>[0]>;
    return outside[ticker];
  };
  const unmapped=verifyReports(sec.activity,report.filings,containment.failed,ticker=>{
    const saved=company(ticker);
    return saved ? new Set(saved.filings.map(f=>f.accession)) : null;
  });
  assert.deepEqual(containment.unmapped,unmapped,"The reports not read differ from the SEC activity's");
  // The comparison, rebuilt from the models main and the candidate tree compute, each reconciled on its own tree; the
  // failing checks containment is measured against are the candidate's own.
  const models=releaseModels(tree,home);
  const gates=verifyComparison(report.rows,report.coverageChanges,models.prior,models.candidate);
  for(const [ticker,failing] of Object.entries(containment.gates))
    assert(isDeepStrictEqual(failing,gates[ticker] ?? []),ticker+" failed checks differ from the candidate's model");
  const withheld=verifyWithheld(sec.activity,priorRegister,report.withheld);
  // Containment, rebuilt from that comparison: a reason for every issuer entering, staying in and leaving it, the limit,
  // and no shared failure (containment.ts).
  const statements=(ticker:string)=>members.includes(ticker) ? statementBasis(show("src/data/demo/"+ticker+".json").financials) : null;
  verifyGates(priorRegister,register,gates,report.coverageChanges);
  verifyContainment(register,priorRegister,[...reviewChanges({moves:report.rows,coverageChanges:report.coverageChanges},
    withheld,reviewsFor(snapshot.date)),...unmapped.map(unmappedIssue)],{gates,statements},members.length);
  // Read the actual candidate blobs, independent of the collector's expiry claims.
  const periods=Object.fromEntries(Object.keys(pinnedPeriods).map(ticker=>{
    const company=JSON.parse(execFileSync("git",["show",tree+":src/data/demo/"+ticker+".json"],
      {encoding:"utf8",maxBuffer:2*1024*1024}));
    return [ticker,company.financials.source.latestFiledPeriod];
  }));
  const records={
    lineage:[run.base,previous.id,snapshot.id],rights:report.providers,calendar:[run.session,run.close,run.cutoff],
    membership:[report.membership,report.issuers],filings:[report.sec,report.events,report.filings,report.counts,register,report.reader],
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
    ...proposalReview({...report,withheld,priorRegister},periods,snapshot.id,[receipts.financials.evidence,receipts.moves.evidence,receipts.test.evidence],
      reviewsFor(snapshot.date)),
    checks:checks.map(step=>({step,snapshot:snapshot.id,tree,result:"passed",...receipts[step],
      attempts:step in checked?ci.run_attempt:1}))},weeklyPolicy);
  console.log(decision);
  settle(decision);
  writeFileSync(join(home,"ready.json"),JSON.stringify({decision,tree,base:run.base,head:ci.head_sha,
    snapshot:snapshot.id,evidence:env.EVIDENCE,ci:ci.id}),{flag:"wx"});
}
if(process.argv[1]===fileURLToPath(import.meta.url))void main().catch(error=>{recordHold(error); throw error;});
