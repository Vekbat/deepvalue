import { strict as assert } from "node:assert";
import { mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync } from "node:fs";
import { dirname,join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { canonical,sha,digest } from "../../src/data/contentDigest";
import { MarketManifest } from "../../src/data/marketStatus";
import { checks,commit,Run,verdict,type Verdict } from "./contract";
import { verifyTree } from "./tree";
import { weeklyPolicy } from "./policy";
import { ciReceipts,computationReceipts } from "./checkReceipts";
import { proposalReview } from "./proposalReview";
import { pastRule, pinnedPeriods } from "./overrideGuards";
import { pastReviewText } from "./reviewedFigures";
import { reviewsFor } from "./riskReviews";
import { type Manifest, readManifest } from "../universe/manifest";
import { target } from "../../src/data/reference/exchangeCalendar";
import { YieldTable } from "../../src/data/reference/yields";
import type { ListedMinorityFile } from "../../src/data/reference/listedMinorities";
import { verifyRates } from "./lateRates";
import { verifyMembership } from "./membership";
import { verifyShareCounts } from "./minorities";
import { ReviewHold,recordHold } from "./holds";
import { type Carry, carryKey, type CarryReason, Check, Reconciliation, checkKey, nextRegister, PendingFilings, type PublishedHeadline, publishedHeadlines, verifyRegister } from "./pendingFilings";
import { requiredOutsidePeers } from "../capture-peers";
import { containmentEvidence, type Issue, reviewChanges } from "./liveStage";
import { type Decision, type Unmapped, savedSourceIssue, unmappedIssue, verifyContainment, verifyGates } from "./containment";
import { PeriodicEntry, type PeriodicTarget } from "./submissionWindow";
import type { CompanyFinancials } from "../../src/data/model";
import { applyMarketSplits } from "../universe/prices";
import { betaHistoryRequest, measureBeta, snapshotLeverage } from "../universe/betas";
import { marketQuote, usMarketSecurity, validateMarketHistory, type MarketHistory } from "./marketData";
import { auditMapped } from "./mappingAudit";
import { applyReports, readableReports, reportTicker, type Updates } from "./liveFilings";
import { backedStatements, type Coverage } from "./coverage";
import { type Activity, activityCounts, reportKey, reviewCounts, windowComplete } from "./secActivity";
import { carryReasons, type CarrySources, filingCarries, verifyCarried } from "./carried";
import { IDENTITY_EVIDENCE, IdentityEvidence, replayIdentities, SecProbeReport } from "./secProbe";
import { compare, compareCoverage, coverageReasons, type Move, operatorFindings, requiredReasons } from "./moves";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { reviewTransactions, verifyCleared } from "./transactionReview";
import { EventEvidence } from "./eventEvidence";
import { type SavedStatements, type StatementBasis } from "../../src/data/universe/filingHolds";
import { splitsToApply, type StockSplit } from "../../src/data/mapping/splits";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import { sameSplit } from "./splitDecisions";
import { outsideSeed } from "../universe/peer-multiples";
import { savedSplits } from "../universe/refreshLib";
import { peerEntryAt } from "../capture-peers";
import { heldDue, unresolvedBasis, type Release, reviewHistory, peerBasisIssue, splitIssue, type SplitReview } from "./splitReview";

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
 * decision or reflected in coverage backed by main or a periodic report read this week. The release is loaded only
 * here, so the rest of this module stays importable without the server workspace.
 */
export async function verifyHeld(register:PendingFilings,priorRegister:PendingFilings,
  statements:(ticker:string)=>Pick<StatementBasis,"covers">|null) {
  const { screenRows } = await import("../../src/components/landing/screenData");
  verifyRegister(register,priorRegister,publishedHeadlines(await screenRows()));
  verifyCleared(register,priorRegister,statements);
}

/**
 * The carried issuers (carried.ts), rebuilt here from the SEC comparison and the candidate's saved periods against main's
 * register and store, and, for an issuer newly carried, main's own release: its company file as main commits it and its
 * Terminal row as main's code builds it, never values the proposal supplies. The candidate must carry exactly those
 * issuers, and store exactly those bytes. Returns the issuers newly carried, which count toward the containment limit.
 */
export async function verifyCarriedRelease(input:{tree:string;session:string;register:PendingFilings;priorRegister:PendingFilings;
  sec:SecProbeReport;periods:Readonly<Record<string,string|undefined>>;contained:Readonly<Record<string,readonly CarryReason[]>>}):
  Promise<ReturnType<typeof verifyCarried>> {
  const show=(rev:string,path:string)=>execFileSync("git",["show",rev+":"+path],{encoding:"utf8",maxBuffer:16*1024*1024});
  const {reasons}=carryReasons(input.sec,input.periods,input.contained);
  const starting=Object.keys(reasons).filter(t=>!input.priorRegister.issuers.find(i=>i.ticker===t)?.carry);
  // Main's Terminal rows are built only when a carry starts: they are what that issuer keeps.
  const rows=starting.length ? (await (await import("../../src/terminal/data")).buildSnapshot()).rows : [];
  const kinds=starting.length ? JSON.parse(show("HEAD","src/data/reference/kind-peer-figures.json")).companies : {};
  const sources:CarrySources={
    partsFigures:t=>kinds[t]?.kind==="parts" ? kinds[t].figures : undefined,
    company:t=>show("HEAD","src/data/demo/"+t+".json"),
    row:t=>{ const row=rows.find(r=>r.ticker===t); assert(row,t+" missing from main's Terminal"); return row; },
    riskFree:()=>JSON.parse(show("HEAD","src/data/reference/yields.json")).USD,
  };
  return verifyCarried({session:input.session,register:input.register,prior:input.priorRegister,sec:input.sec,periods:input.periods,
    contained:input.contained,store:JSON.parse(show(input.tree,"src/data/universe/carried.json")),priorStore:JSON.parse(show("HEAD","src/data/universe/carried.json")),
    sources});
}

/**
 * The week's filing review, replayed here from the SEC activity, the documents the stage screened (eventEvidence.ts;
 * filing-documents.json in the proposal, bound by its hash in the evidence) and main's register, never from the stage's
 * outcomes: it must be the review the evidence records (its reviews, and its digest, `events`), so every filing is
 * settled by the screen and the standing rules exactly as the stage settled it. A review that holds the whole release
 * (`site`: an unresolved filing for the receipt issuer, a periodic report's amendment, a decision on record that no
 * longer matches, incomplete coverage) fails here, as it stops the stage (liveFilings.ts checkActivity), whatever the
 * register says (review of cc4e8ed3: an HCA Item 2.01 filing left the replayed register empty, and it passed).
 */
export function verifyReview(input:{digest:string;documents:Buffer;activity:Activity;priorRegister:PendingFilings;eventReviews:unknown;
  events:string}) {
  assert.equal(sha(input.documents),input.digest,"The screened filing documents differ from the evidence");
  const documents=EventEvidence.parse(JSON.parse(input.documents.toString()));
  const review=reviewTransactions(input.activity,documents,input.priorRegister);
  assert(!review.site.length,"The week's filing review holds the release: "+review.site.join("; "));
  const replayed=JSON.parse(JSON.stringify(review.reviews)) as unknown;
  assert.deepEqual(replayed,input.eventReviews,"The week's filing review differs from the one its documents give");
  assert.equal(review.digest,input.events,"The week's filing review digest differs from the evidence");
  // The replayed review, from which the register is derived (verifyDerivedRegister).
  return review;
}

/** What the register takes from the week's review: its unresolved filings and its notes (reviewTransactions). */
export type ReviewedFilings = Pick<ReturnType<typeof reviewTransactions>,"pending"|"filedBasis">;
/** Each issuer's coverage, backed independently of the candidate (coverage.ts backedStatements). */
type Statements = (ticker:string)=>Coverage|null;

/**
 * The register this proposal must publish, written here by the stage's own function (stageData.ts nextRegister) from
 * what the verifier rebuilds itself, never from the proposal's register: the replayed review's unresolved filings and
 * notes (`review`, verifyReview), main's register, each issuer's coverage (`statements`, backed by main's statements or
 * a report this week's SEC activity lists, coverage.ts), which retires a hold or a note it reflects, the headlines the
 * release main serves published (`headlines`), which a new hold keeps, this run's containment (`checks`,
 * verifyContainment) and this run's carries (`carries`, carried.ts verifyCarried).
 */
export function derivedRegister(session:string,review:ReviewedFilings,priorRegister:PendingFilings,
  headlines:readonly PublishedHeadline[],statements:Statements,checks:Readonly<Record<string,readonly Check[]>>,
  carries:Readonly<Record<string,Carry>>={}):PendingFilings {
  // Every issuer whose filing or note the register could retire, with the statements the candidate saves for it.
  const tickers=new Set([...review.pending,...review.filedBasis,...priorRegister.releases].map(row=>row.ticker));
  const covers=Object.fromEntries([...tickers].flatMap(ticker=>{
    const basis=statements(ticker);
    return basis ? [[ticker,basis]] : [];
  }));
  return nextRegister(session,{pending:review.pending,releases:review.filedBasis,statements:covers},priorRegister,
    {date:priorRegister.asOf,rows:headlines},checks,carries);
}

const entryKey=(row:{symbol:string;event:{accession:string}})=>row.symbol+"/"+row.event.accession;
const filingName=(ticker:string,event:{accession:string;form:string})=>ticker+" "+event.accession+" ("+event.form+")";
/** The fields of a register entry, or of its filing, that differ from the derived one. */
function changedFields(have:Record<string,unknown>,want:Record<string,unknown>):string[] {
  return [...new Set([...Object.keys(have),...Object.keys(want)])].sort().flatMap(field=>{
    const a=have[field], b=want[field];
    if(isDeepStrictEqual(a,b)) return [];
    if(field==="event" && a && b && typeof a==="object" && typeof b==="object")
      return changedFields(a as Record<string,unknown>,b as Record<string,unknown>).map(f=>"event."+f);
    return [field];
  });
}
/**
 * Every way the proposed register differs from the derived one, each naming its issuer and, for a filing, its
 * accession: a note or a hold missing, extra or altered, a held value or a containment changed, or (when every entry
 * agrees) its order or date.
 */
export function registerDifferences(register:PendingFilings,expected:PendingFilings):string[] {
  const out:string[]=[];
  // Notes on the filed statements (D6, earnings releases, pending deals).
  const noted=new Map(register.releases.map(row=>[entryKey(row),row]));
  const notes=new Map(expected.releases.map(row=>[entryKey(row),row]));
  for(const [id,want] of notes) {
    const have=noted.get(id);
    if(!have) out.push(filingName(want.ticker,want.event)+" must be noted on the filed statements, but the proposed register omits the note");
    else if(!isDeepStrictEqual(have,want)) out.push(filingName(want.ticker,want.event)+" note differs from the review's filing: "+
      changedFields(have,want).join(", "));
  }
  for(const [id,have] of noted) if(!notes.has(id))
    out.push(filingName(have.ticker,have.event)+" is noted on the filed statements, but the derived register has no current note for it");
  // Withheld issuers: each one's unresolved filings, its held values and its containment.
  const reasons=(issuer:PendingFilings["issuers"][number])=>[...issuer.events.map(e=>e.event.accession+" ("+e.event.form+")"),
    ...(issuer.checks ?? []).map(c=>"check "+checkKey(c)),...(issuer.carry?.reasons ?? []).map(r=>"carry "+carryKey(r))].join(", ");
  const withheld=new Map(register.issuers.map(i=>[i.ticker,i]));
  const holds=new Map(expected.issuers.map(i=>[i.ticker,i]));
  for(const [ticker,want] of holds) {
    const have=withheld.get(ticker);
    if(!have) {
      out.push(ticker+" must be withheld for "+reasons(want)+", but the proposed register omits the hold");
      continue;
    }
    const listed=new Map(have.events.map(row=>[entryKey(row),row]));
    const pending=new Map(want.events.map(row=>[entryKey(row),row]));
    for(const [id,row] of pending) {
      const kept=listed.get(id);
      if(!kept) out.push(filingName(ticker,row.event)+" awaits review and must withhold "+ticker+", but the proposed register omits it");
      else if(!isDeepStrictEqual(kept,row)) out.push(filingName(ticker,row.event)+" differs from the filing the review leaves unresolved: "+
        changedFields(kept,row).join(", "));
    }
    for(const [id,row] of listed) if(!pending.has(id))
      out.push(filingName(ticker,row.event)+" is listed as awaiting review, but the review leaves no such filing unresolved");
    // The same filings in another order: the stage lists them by symbol and accession.
    const order=(rows:readonly {symbol:string;event:{accession:string}}[])=>rows.map(entryKey);
    if(order(have.events).join()!==order(want.events).join() && [...order(have.events)].sort().join()===[...order(want.events)].sort().join())
      out.push(ticker+" lists its filings as "+order(have.events).join(", ")+", the derived register as "+
        order(want.events).join(", "));
    if(!isDeepStrictEqual(have.held,want.held)) out.push(ticker+" held values differ from the ones last published");
    if(!isDeepStrictEqual(have.checks ?? [],want.checks ?? []))
      out.push(ticker+" containment differs from this run's checks: "+(have.checks ?? []).map(checkKey).join(", ")+" against "+
        (want.checks ?? []).map(checkKey).join(", "));
    // Carried forward (carried.ts): its reasons, first run and the release its values come from.
    if(!isDeepStrictEqual(have.carry,want.carry))
      out.push(ticker+" carry differs from this run's: "+(have.carry ? have.carry.reasons.map(carryKey).join(", ")+" since "+have.carry.since : "none")+
        " against "+(want.carry ? want.carry.reasons.map(carryKey).join(", ")+" since "+want.carry.since : "none"));
  }
  for(const [ticker,have] of withheld) if(!holds.has(ticker))
    out.push(ticker+" is withheld for "+reasons(have)+", but no unresolved filing or failed check withholds it");
  if(register.asOf!==expected.asOf) out.push("The proposed register is dated "+register.asOf+", the derived one "+expected.asOf);
  // Canonical equality, so nothing the differences above do not name can differ. The schema sorts the issuers, the notes
  // and each issuer's checks, so this names only what it cannot: it is not expected to be reached.
  const exact=(r:PendingFilings)=>canonical(JSON.parse(JSON.stringify(r)));
  if(!out.length && exact(register)!==exact(expected)) out.push("The proposed register differs from the derived one outside its entries and date");
  return out;
}

/**
 * The proposed register must be exactly the one derived here (derivedRegister): every note and hold the review, main's
 * register, the candidate's statements and this run's containment require, and nothing else. verifyHeld, verifyCleared
 * and verifyContainment check the entries the register keeps; this checks the ones it leaves out or adds. (Review of
 * 9fd1a964: a register that omitted a member's generic note (D6), or an Item 2.01 issuer hold, passed every other check.)
 * A new hold keeps the headline the release main serves published, read here as verifyHeld reads it. Returns the
 * derived register.
 */
export async function verifyDerivedRegister(register:PendingFilings,input:{session:string;review:ReviewedFilings;
  priorRegister:PendingFilings;statements:Statements;checks:Readonly<Record<string,readonly Check[]>>;
  carries?:Readonly<Record<string,Carry>>}):Promise<PendingFilings> {
  const { screenRows } = await import("../../src/components/landing/screenData");
  const expected=derivedRegister(input.session,input.review,input.priorRegister,publishedHeadlines(await screenRows()),
    input.statements,input.checks,input.carries);
  const differences=registerDifferences(PendingFilings.parse(register),expected);
  assert(!differences.length,"The proposed register differs from the one the week's review, main's register, the saved statements "+
    "and this run's containment give: "+differences.join("; "));
  return expected;
}

/**
 * The week's periodic reports, classified here from the SEC activity the evidence carries (its digest is the evidence's
 * `sec`), never from the stage's own classification: each report once, by accession; none interrupted or not requested;
 * each the mapping could read either read (`read`: in the candidate's saved statements) or among the mapping step's
 * failures (`failed`); every other one not read and not in the saved statements. Returns every report not read, from
 * which the containment is rebuilt. `saved` gives the accessions an issuer's candidate statements cite, or null for an
 * issuer the candidate saves no statements for.
 */
export function verifyReports(activity:Activity,read:readonly PeriodicTarget[],failed:readonly Unmapped[],
  saved:(ticker:string)=>ReadonlySet<string>|null,company?:(ticker:string)=>SavedStatements|null):Unmapped[] {
  const {counts}=reviewCounts(activity);
  const filings=z.array(PeriodicEntry).parse(read);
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
  // A reviewed mapping rule applies through one period (overrideGuards.ts pastRule), and hand-reviewed figures through the
  // period they were reviewed against (reviewedFigures.ts pastReview): a report past either is never read, whatever the
  // candidate's statements cite. Checked here on its own, not taken from the stage.
  for(const [id,report] of readableBy) {
    const past=pastRule(reportTicker(report),report.reports[0].target) ?? pastReviewText(reportTicker(report),report.reports[0].target,
      !failures.has(id) ? company?.(reportTicker(report)) as CompanyFinancials|undefined : undefined);
    assert(!past || failures.has(id),past+", but the candidate reads it");
  }
  // Read: exactly the readable reports that did not fail, each once.
  const reading=new Set(filings.map(reportKey));
  assert.equal(reading.size,filings.length,"A report is read twice");
  assert.deepEqual([...reading].sort(),[...readableBy.keys()].filter(a=>!failures.has(a)).sort(),"Reports read differ from the window's readable reports");
  for(const filing of filings) {
    const expected=readableBy.get(reportKey(filing))!;
    assert.deepEqual(filing,expected.reports[0].target,reportTicker(expected)+" "+filing.accession+" metadata differs from SEC activity");
  }
  for(const [id,report] of readableBy) {
    const ticker=reportTicker(report), {accession}=report.reports[0].target;
    const cites=saved(ticker)?.has(accession) ?? false;
    if(reading.has(id)) assert(cites,ticker+" "+accession+" read but not in the saved statements");
    else assert(!cites,ticker+" "+accession+" in the saved statements but not read");
  }
  for(const {ticker,report} of untied) assert(!saved(ticker)?.has(report.accession),ticker+" "+report.accession+" in the saved statements without tying");
  return [...untied,...failures.values()];
}

/**
 * The reports read into each issuer's statements this week, by workspace ticker, as the SEC activity lists them: each
 * report verifyReports accepted as read (`read`, by issuer and accession), with the SEC's own metadata, never the
 * evidence's copy. What a candidate's coverage may advance to (coverage.ts backedCoverage).
 */
export function reportsRead(activity:Activity,read:readonly {cik:string;accession:string}[],
  company?:(ticker:string)=>SavedStatements|null):Map<string,PeriodicTarget[]> {
  const reading=new Set(read.map(reportKey));
  const byTicker=new Map<string,PeriodicTarget[]>();
  for(const report of readableReports(activity.changes).reports) {
    const target=report.reports[0].target;
    if(!reading.has(reportKey(target))) continue;
    // Coverage never advances on a report past a reviewed mapping rule (pastRule) or reviewed figures (pastReview),
    // however it got here.
    const past=pastRule(reportTicker(report),target) ?? pastReviewText(reportTicker(report),target,company?.(reportTicker(report)) as CompanyFinancials|undefined);
    assert(!past,past+", but the candidate reads it");
    byTicker.set(reportTicker(report),[...byTicker.get(reportTicker(report)) ?? [],target]);
  }
  return byTicker;
}

/**
 * Each issuer's coverage in this proposal, which every hold, note and unread report's containment may expire on
 * (coverage.ts backedStatements): the candidate's statements (`candidate`) only where main's (`published`) or a report
 * read this week (`read`, accepted by verifyReports, with the SEC activity's metadata) back them, and every figure's
 * dates possible. Check every workspace and peer before any register lookup, including a quiet week.
 */
export function proposalCoverage(input:{activity:Activity;read:readonly {cik:string;accession:string}[];
  candidate:(ticker:string)=>SavedStatements|null;published:(ticker:string)=>SavedStatements|null;session:string;
  tickers:readonly string[];savedIssues?:Issue[]}):Statements {
  const read=reportsRead(input.activity,input.read,input.candidate);
  const coverage=backedStatements({candidate:input.candidate,published:input.published,read:ticker=>read.get(ticker) ?? [],
    session:input.session,invalidSaved:input.savedIssues ? (ticker,reason)=>input.savedIssues!.push(savedSourceIssue(ticker,reason)) : undefined});
  for(const ticker of [...new Set([...input.tickers,...read.keys()])].sort()) coverage(ticker);
  return coverage;
}

/**
 * The stage's record of this run's carries (the evidence's `carried`), against what this verifier derived: the issuers
 * newly carried, carried and contained, and each member's saved period read from the candidate's own statements
 * (`company`), never from the record itself (on a81ec276 the periods were compared with themselves).
 */
export function verifyCarriedEvidence(recorded:unknown,members:readonly string[],company:(ticker:string)=>unknown,
  derived:{newly:string[];issuers:string[];contained:string[]}) {
  const periods=Object.fromEntries(members.flatMap(t=>{
    const period=(company(t) as {source?:{latestFiledPeriod?:string}}|null)?.source?.latestFiledPeriod;
    return period===undefined ? [] : [[t,period]];
  }));
  assert.deepEqual(recorded,{periods,...derived},"Carried issuers differ from the evidence");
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

const unread=z.strictObject({ticker:z.string(),subject:z.enum(["tie","mapping","multiple","form"]),report:PeriodicEntry,
  reconciliation:Reconciliation.optional()});
const entered=z.strictObject({ticker:z.string(),check:Check});
const explained=entered.extend({reason:z.string()});
export const ContainmentEvidence=z.strictObject({
  unmapped:z.array(unread),failed:z.array(unread),sec:SecProbeReport,gates:z.record(z.string(),z.array(z.string())),
  newly:z.array(z.string()),entered:z.array(entered),kept:z.array(explained),released:z.array(explained),
});

// Keep the envelope closed. The step-specific checks below verify the contents of the other receipts.
const hash=z.string().regex(/^[0-9a-f]{64}$/);
const strings=z.array(z.string());
const security=z.string().regex(/^(?:[A-Z][A-Z0-9-]{0,9}|\^GSPC)$/);
const MappingEvidence=z.strictObject({
  failed:z.array(z.strictObject({ticker:security,subject:z.literal("mapping"),report:PeriodicEntry})),
  rejected:z.record(security,z.custom<CompanyFinancials>(v=>!!v && typeof v==="object")),
  hashes:z.record(security,hash),histories:z.record(security,z.custom<MarketHistory>(v=>!!v && typeof v==="object")),
});
export const ProposalEvidence=z.strictObject({
  mapping:MappingEvidence,
  durationMs:z.int().nonnegative(),run:Run,snapshot:MarketManifest,prior:MarketManifest,tree:commit,pathsHash:hash,
  changes:z.array(z.strictObject({path:z.string(),sha256:hash})),counts:z.unknown(),details:z.unknown(),regression:z.unknown(),
  withheld:strings,events:hash,eventReviews:z.array(z.unknown()),inputs:hash,market:hash,sec:hash,rates:z.unknown(),
  fx:z.array(z.unknown()),references:z.unknown(),filings:z.array(PeriodicEntry),fallback:z.unknown(),membership:z.unknown(),
  issuers:z.int(),quotes:z.int(),minorityClaims:strings,splits:z.array(z.unknown()),providers:strings,completed:z.unknown(),
  rows:z.array(z.unknown()),financialHash:hash,financials:z.unknown(),limitations:z.int(),coverageChanges:z.array(z.unknown()),
  findings:z.array(z.unknown()),steps:z.unknown(),holds:strings,register:PendingFilings,released:strings,documents:hash,
  containment:ContainmentEvidence,
  // What the stage carried (carried.ts), for the operator; the carries themselves are derived again below.
  carried:z.strictObject({periods:z.record(z.string(),z.string()),newly:strings,issuers:strings,contained:strings}),
});

/** The operator-facing summaries must agree with the verified comparison, SEC activity and both registers. */
export function verifySummaries(report:{details:unknown;released:unknown;findings:unknown;rows:Move[];containment:unknown;holds:unknown},
  {activity,priorRegister,register,contained,unmapped,gates}:{activity:Activity;priorRegister:PendingFilings;register:PendingFilings;
    contained:Decision;unmapped:Unmapped[];gates:Record<string,string[]>}) {
  const held=new Set(register.issuers.map(i=>i.ticker));
  assert.deepEqual(report.details,reviewCounts(activity),"Review details differ from the SEC activity");
  assert.deepEqual(report.released,priorRegister.issuers.map(i=>i.ticker).filter(t=>!held.has(t)).sort(),"Released issuers differ");
  assert.deepEqual(report.findings,operatorFindings(report.rows,held),"Operator findings differ from the comparison");
  assert.deepEqual(report.holds,contained.release,"Release holds differ");
  // The caller already verified the SEC window and mapping failures, the inputs to this reconstruction.
  const {newly,entered,kept,released,unmapped:listed,gates:named}=ContainmentEvidence.parse(report.containment);
  assert.deepEqual({newly,entered,kept,released,unmapped:listed,gates:named},
    containmentEvidence(contained,unmapped,gates,priorRegister,register),"Containment summary differs");
}

const shareSplit=(s:StockSplit)=>s.numerator+"-for-"+s.denominator+" share split effective "+s.date;
const json=(value:unknown)=>JSON.parse(JSON.stringify(value)) as unknown;
/** Rebuild the complete universe from main. Neither the stage's event summary nor a subset of
 * histories proves that the remaining securities had no events. */
export function verifyMarketProof(histories:Record<string,MarketHistory>, hashes:Record<string,string>,
  members:readonly string[], session:string) {
  const expected=[...members,...requiredOutsidePeers(members),"^GSPC"].sort();
  assert.deepEqual(Object.keys(hashes).sort(),expected,"Incomplete market hashes");
  assert.deepEqual(Object.keys(histories).sort(),expected,"Incomplete market histories");
  for(const [t,h] of Object.entries(histories)) {
    assert.equal(digest(h),hashes[t],t+" history differs from the mapping evidence");
    validateMarketHistory(betaHistoryRequest(usMarketSecurity(t),session),h);
  }
}

export function verifySplits(input:{histories:Readonly<Record<string,MarketHistory>>;previous:string;session:string;
  prior:PendingFilings;release:Release;members:readonly string[];candidate:(ticker:string)=>SavedStatements|null;
  peers:()=>Readonly<SavedPeers["peers"]>}) {
  const reviews=new Map<string,SplitReview>();
  const issues:Issue[]=[];
  const release={...input.release,prior:input.prior};
  const outside=Object.keys(release.peers).sort();
  assert.deepEqual(Object.keys(input.peers()).sort(),outside,"Outside peer coverage differs from main");
  const unknown:string[]=[];
  for(const t of [...input.members,...outside].sort()) {
    const history=input.histories[t];
    assert(history,t+" missing market history");
    const review=reviewHistory(t,history,input.previous,release);
    reviews.set(t,review);
    const statements=input.candidate(t) as CompanyFinancials|null;
    assert(statements,t+" missing candidate statements");
    const due=heldDue(statements,review.held,input.session);
    if(input.members.includes(t)) {
      const main=savedSplits(release.company(t));
      for(const split of savedSplits(statements)) {
        const same=(s:StockSplit)=>sameSplit(s,split);
        if(main.some(same)) continue;
        assert(!review.held.some(same),t+" is restated for the "+shareSplit(split)+", which this run cannot confirm");
        assert(review.confirmed.some(same),t+" is restated for the "+shareSplit(split)+", which no history in the evidence confirms");
      }
      assert(!splitsToApply(statements,review.confirmed,input.session).length,t+" missing confirmed split");
    } else {
      const entry=input.peers()[t];
      const unmatched=unresolvedBasis(review,statements,release.outside[t]);
      if(due.length || unmatched) {
        assert.deepEqual(entry,release.peers[t],t+" held outside peer differs from its last published entry");
        if(!due.length) unknown.push(t);
      } else {
        const quote=marketQuote(betaHistoryRequest(usMarketSecurity(t),input.session),history);
        const financials=structuredClone(statements);
        applyMarketSplits({financials,quote:null},review.confirmed,input.session);
        assert.deepEqual(json(entry),json({figures:peerEntryAt(financials,quote.price),quote}),
          t+" outside peer is not priced on the splits this run confirms");
      }
    }
    for(const split of due) issues.push(splitIssue(t,split,input.prior));
  }
  issues.push(...unknown.map(peerBasisIssue));
  return {confirmed:(t:string):StockSplit[]=>reviews.get(t)?.confirmed ?? [],
    held:(t:string)=>reviews.get(t)?.held ?? [],issues};
}

/** Replay the same rejected mappings in isolation. Only the SEC reader's own failures lack a
 * mapped statement. Neither a claimed gate nor the register supplies the result of this check. */
export function verifyRejected(activity:Activity,unmapped:Unmapped[],rejected:Updates,session:string,
  options:NonNullable<Parameters<typeof applyReports>[7]>) {
  const {reports}=readableReports(activity.changes);
  const failed=unmapped.filter(u=>u.subject==="mapping" && Object.hasOwn(rejected,u.ticker));
  for(const row of unmapped) if(row.reconciliation)
    assert(failed.includes(row),row.ticker+" reconciliation without a retained mapping");
  const selected=reports.filter(r=>Object.hasOwn(rejected,reportTicker(r)));
  const snapshots:Updates={},outside:Updates=JSON.parse(readFileSync("src/data/reference/outside-filings.json","utf8"));
  for(const report of selected) {
    const t=reportTicker(report);
    if(!Object.hasOwn(outside,t)) snapshots[t]=JSON.parse(readFileSync("src/data/demo/"+t+".json","utf8")).financials;
  }
  const replay=applyReports(selected,rejected,[],[],snapshots,outside,session,options);
  assert.deepEqual(replay,{reports:[],unmapped:failed},"Rejected mappings differ from their reconciliation evidence");
}

type SavedInputs={manifest:Manifest;yields:unknown;minorities:ListedMinorityFile};
/** The rates, the covered list and the subsidiary share counts: what is late, changed or kept is worked out here from
 * main's own files, the publishers' calendars and the recorded index changes, and the candidate must say the same. */
export function verifyInputs({week,rates,membership,main,candidate}:{week:ReturnType<typeof target>;rates:unknown;membership:unknown;
  main:SavedInputs;candidate:SavedInputs & {index:Pick<Manifest,"asOf"|"description"|"indexChange">}}) {
  verifyRates(rates,week,YieldTable.parse(main.yields),YieldTable.parse(candidate.yields));
  verifyMembership(candidate.manifest,main.manifest,week.session);
  const {asOf,description,source,indexChange=null}=candidate.manifest;
  assert.deepEqual(membership,{asOf,source,indexChange},"Membership evidence differs from the covered list");
  assert.deepEqual([candidate.index.asOf,candidate.index.description,candidate.index.indexChange ?? null],[asOf,description,indexChange],
    "The app's index differs from the covered list");
  verifyShareCounts(candidate.minorities,main.minorities,week);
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
  const {run,snapshot,prior:previous,containment,mapping}=ProposalEvidence.parse(report);
  const {rejected,histories,hashes}=mapping;
  assert.equal(digest(hashes),report.market,"Mapping market differs from the captured market");
  const mainMembers=await readManifest();
  const members=mainMembers.entries.map(e=>e.ticker);
  verifyMarketProof(histories,hashes,members,snapshot.date);
  const splits=Object.entries(histories).map(([ticker,h])=>({ticker,events:h.splits.filter(e=>e.date>previous.date)}))
    .filter(s=>s.events.length);
  assert.deepEqual(splits,report.splits,"Share splits differ from the captured histories");
  assert.equal(snapshot.id,env.SNAPSHOT);
  assert.equal(run.base,env.GITHUB_SHA);
  assert.equal(run.runId,env.GITHUB_RUN_ID);
  const tree=commit.parse(env.TREE);
  assert.equal(report.tree,tree);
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
  assert.equal(digest(containment.sec),report.sec,"SEC activity differs from the evidence");
  const sec=containment.sec;
  assert(sec.success && sec.activity && sec.activity.previous===previous.date && sec.activity.session===snapshot.date &&
    windowComplete(sec.activity),"Incomplete SEC submissions window");
  // Which pinned symbols the directory confirms, replayed from the directory bytes the report's digest binds and the
  // successor pages the notes cite (secProbe.ts IdentityEvidence), never taken from the report's own claim.
  replayIdentities(sec,IdentityEvidence.parse(JSON.parse(readFileSync(join(home,"proposal",IDENTITY_EVIDENCE),"utf8"))));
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
  // Each issuer's statements as the candidate saves them (a member's workspace, or an outside peer's saved filings), and
  // as main publishes them, from this checkout.
  const show=(path:string)=>JSON.parse(execFileSync("git",["show",tree+":"+path],{encoding:"utf8",maxBuffer:16*1024*1024}));
  verifyInputs({week:target(run.friday),rates:report.rates,membership:report.membership,main:{manifest:mainMembers,
    yields:JSON.parse(readFileSync("src/data/reference/yields.json","utf8")),
    minorities:JSON.parse(readFileSync("src/data/reference/listedMinorities.json","utf8"))},
    candidate:{manifest:show("src/data/universe/manifest.json"),index:show("src/data/universe/companies.json"),
      yields:show("src/data/reference/yields.json"),minorities:show("src/data/reference/listedMinorities.json")}});
  let outside:Record<string,SavedStatements>|undefined, published:Record<string,SavedStatements>|undefined;
  const candidates=new Map<string,SavedStatements>();
  const company=(ticker:string):SavedStatements|null=>{
    if(members.includes(ticker)) {
      if(!candidates.has(ticker)) candidates.set(ticker,show("src/data/demo/"+ticker+".json").financials);
      return candidates.get(ticker)!;
    }
    outside??=show("src/data/reference/outside-filings.json") as Record<string,SavedStatements>;
    return outside[ticker] ?? null;
  };
  // Main's release as this checkout commits it, against which every split the evidence's histories list is decided again
  // (verifySplits): the run restates main's statements only for the splits it confirms, and contains an issuer for a split
  // it holds.
  const mainCompanies=new Map<string,CompanySnapshot>();
  const release:Release={
    company:t=>{
      if(!members.includes(t)) return null;
      if(!mainCompanies.has(t)) mainCompanies.set(t,JSON.parse(readFileSync("src/data/demo/"+t+".json","utf8")));
      return mainCompanies.get(t)!.financials;
    },
    price:t=>mainCompanies.get(t)?.quote?.price ?? release.peers[t]?.quote?.price,
    outside:JSON.parse(readFileSync("src/data/reference/outside-filings.json","utf8")),
    peers:(JSON.parse(readFileSync("src/data/demo/peers.json","utf8")) as SavedPeers).peers,
  };
  const candidateFile=show("src/data/demo/peers.json") as SavedPeers;
  assert.equal(candidateFile.savedOn,snapshot.date,"Outside peer file belongs to a different release");
  const candidatePeers=candidateFile.peers;
  const splitCheck=verifySplits({histories,previous:previous.date,session:snapshot.date,prior:priorRegister,release,members,
    candidate:company,peers:()=>candidatePeers});
  const seeds=show("src/data/reference/peer-multiples.json");
  for(const [t,entry] of Object.entries(candidatePeers)) {
    assert(!seeds.carried?.[t],t+" outside peer has an unexpected second basis");
    assert.deepEqual(seeds.companies[t],json(outsideSeed(t,entry,snapshot.date)),t+" seeded peer differs from the verified entry");
  }
  const onMain=(ticker:string):SavedStatements|null=>{
    if(members.includes(ticker)) {
      const old=JSON.parse(readFileSync("src/data/demo/"+ticker+".json","utf8"));
      applyMarketSplits(old,splitCheck.confirmed(ticker),snapshot.date);
      return old.financials;
    }
    published??=JSON.parse(readFileSync("src/data/reference/outside-filings.json","utf8")) as Record<string,SavedStatements>;
    return published[ticker] ?? null;
  };
  const review=verifyReview({digest:z.string().parse(report.documents),documents:readFileSync(join(home,"proposal","filing-documents.json")),
    activity:sec.activity,priorRegister,eventReviews:report.eventReviews,events:z.string().parse(report.events)});
  // Each report read is in the candidate's saved statements and each one not read is not; the reports not read are
  // classified here, and the stage's list must agree.
  const unmapped=verifyReports(sec.activity,report.filings,containment.failed,ticker=>{
    const saved=company(ticker);
    return saved ? new Set(saved.filings.map(f=>f.accession)) : null;
  },company);
  assert.deepEqual(containment.unmapped,unmapped,"The reports not read differ from the SEC activity's");
  // A provider failure has no mapped statements. Every other rejection must be replayable.
  const readable=new Set(readableReports(sec.activity.changes).reports.map(r=>reportKey(r.reports[0].target)));
  assert.deepEqual(unmapped.filter(u=>readable.has(reportKey(u.report)) && !Object.hasOwn(rejected,u.ticker)),
    mapping.failed,"Missing rejected mapping or changed provider failure");
  verifyRejected(sec.activity,unmapped,rejected,snapshot.date,{
    splits:t=>splitCheck.confirmed(t),
    held:(t,f)=>heldDue(f,splitCheck.held(t),snapshot.date),
    audit:trial=>{
      if(!Object.keys(trial).length) return new Map();
      const scratch=mkdtempSync(join(home,"mapping-"));
      try {
        const root=checkoutTree(tree,scratch);
        // Restore the pre-decision register. Regenerate hypothetical betas from the rejected
        // statements, since the committed candidate uses the last good leverage for these issuers.
        for(const path of ["universe/pending-filings","universe/carried"])
          writeFileSync(join(root,"src/data/"+path+".json"),readFileSync("src/data/"+path+".json"));
        const path=join(root,"src/data/reference/betas.json");
        const data=JSON.parse(readFileSync(path,"utf8"));
        for(const [t,financials] of Object.entries(trial)) {
          const request=betaHistoryRequest(usMarketSecurity(t),snapshot.date);
          const quote=marketQuote(request,histories[t]);
          assert.deepEqual(quote,show("src/data/demo/"+t+".json").quote);
          const measured=measureBeta(request,histories[t],histories["^GSPC"],snapshotLeverage({financials,quote}));
          if(measured.status==="measured") data.betas[t]=measured.beta;
          else delete data.betas[t];
        }
        writeFileSync(path,JSON.stringify(data));
        return auditMapped(trial,undefined,root);
      } finally { rmSync(scratch,{recursive:true,force:true}); }
    },
  });
  for(const issuer of register.issuers) if(issuer.carry)
    assert(JSON.stringify(company(issuer.ticker))===JSON.stringify(onMain(issuer.ticker)),
      issuer.ticker+" carried with changed statements");
  // What every hold, note and unread report's containment may expire on: the candidate's coverage only where main's
  // statements or a report read this week, as the SEC activity lists it, back it, and every figure's dates possible.
  const savedIssues:Issue[]=[];
  const coverage=proposalCoverage({activity:sec.activity,read:report.filings,candidate:company,published:onMain,session:snapshot.date,
    tickers:[...members,...requiredOutsidePeers(members)],savedIssues});
  await verifyHeld(register,priorRegister,coverage);
  // The comparison, rebuilt from the models main and the candidate tree compute, each reconciled on its own tree; the
  // failing checks containment is measured against are the candidate's own.
  const models=releaseModels(tree,home);
  const gates=verifyComparison(report.rows,report.coverageChanges,models.prior,models.candidate);
  for(const [ticker,failing] of Object.entries(containment.gates))
    assert(isDeepStrictEqual(failing,gates[ticker] ?? []),ticker+" failed checks differ from the candidate's model");
  const withheld=verifyWithheld(sec.activity,priorRegister,report.withheld);
  // Containment, rebuilt from that comparison: a reason for every issuer entering, staying in and leaving it, the limit,
  // and no shared failure (containment.ts).
  // Read the actual candidate blobs, independent of the collector's expiry claims.
  const periods=Object.fromEntries(Object.keys(pinnedPeriods).map(ticker=>{
    const company=JSON.parse(execFileSync("git",["show",tree+":src/data/demo/"+ticker+".json"],
      {encoding:"utf8",maxBuffer:2*1024*1024}));
    return [ticker,company.financials.source.latestFiledPeriod];
  }));
  // Carried issuers (carried.ts), rebuilt from the evidence and main's release: the carries go through nextRegister with
  // the rest of the register, and the issuers newly carried count toward the containment limit with the newly contained.
  // A member contained for its own filing data is carried too (carried.ts filingCarries), derived here from the reports
  // not read, the source dates of the statements and the splits held (verifySplits), as this verifier finds them, with the
  // backed coverage.
  const filingContained=filingCarries(snapshot.date,[...unmapped.map(unmappedIssue),...savedIssues,...splitCheck.issues],priorRegister,coverage,rejected);
  const carried=await verifyCarriedRelease({tree,session:snapshot.date,register,priorRegister,sec,periods,contained:filingContained});
  verifyCarriedEvidence(report.carried,members,company,{newly:carried.newly,issuers:Object.keys(carried.carries),
    contained:Object.keys(filingContained)});
  verifyGates(priorRegister,register,gates,report.coverageChanges);
  const contained=verifyContainment(register,priorRegister,[...reviewChanges({moves:report.rows,coverageChanges:report.coverageChanges},
    withheld,reviewsFor(snapshot.date)),...unmapped.map(unmappedIssue),...savedIssues,...splitCheck.issues],
    {gates,statements:coverage},members.length,carried.newly);
  // The whole register, derived as the stage writes it from the review replayed above, main's register, the backed
  // coverage, that containment and the carries: no note, hold or carry may be missing, added or altered.
  await verifyDerivedRegister(register,{session:snapshot.date,review,priorRegister,statements:coverage,checks:contained.checks,
    carries:carried.carries});
  verifySummaries(report,{activity:sec.activity,priorRegister,register,contained,unmapped,gates});
  const records={
    lineage:[run.base,previous.id,snapshot.id],rights:report.providers,calendar:[run.session,run.close,run.cutoff],
    membership:[report.membership,report.issuers],filings:[report.sec,report.events,report.filings,report.counts,register,report.documents],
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
