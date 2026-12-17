import type { Candidate, Finding } from "./contract";
import { type compare, type compareCoverage, HEADLINE_MOVE, moveBase } from "./moves";
import { overrideHolds } from "./overrideGuards";
import { betaLimit, explainChanges, isRiskField, riskNoise, slopeNoise } from "./liveStage";
import { type RiskReview, reviewed } from "./riskReviews";
import { PendingFilings, withheldAnomaly } from "./pendingFilings";
import { filingLabel, filingLink, heldValuation, noteTitle } from "../../src/data/universe/filingHolds";

export type ReviewInput = {
  rows: ReturnType<typeof compare>;
  coverageChanges: ReturnType<typeof compareCoverage>;
  withheld: string[];
  holds: string[];
  /** Issuers withheld pending SEC review. Their model rows above are still checked. */
  register?: unknown;
  /** The register the published release carries, for the week-over-week anomaly line. */
  priorRegister?: unknown;
};

/** `reviews` must already be limited to this snapshot's session (reviewsFor). */
export function proposalReview(report: ReviewInput, periods: Record<string,string | undefined>,
  snapshot: string, evidence: string[], reviews: readonly RiskReview[] = []): Pick<Candidate,"review"|"findings"> {
  const {rows,coverageChanges,withheld}=report;
  const findings: Finding[]=[];
  function add(step: Finding["step"], reason: string, security: string|null=null,
    old: Finding["old"]=null, next: Finding["next"]=null, severity: "hold"|"info"="hold") {
    findings.push({step,security,source:"proposal",reason:reason.slice(0,300),old,next,severity,retryable:false});
  }
  for(const reason of new Set([...report.holds,...explainChanges({moves:rows,coverageChanges},withheld,reviews)]))
    add("moves",reason);
  for(const reason of overrideHolds(periods)) add("financials",reason);
  // Name every withheld issuer, the value it is held at and each filing that
  // holds it, one finding per filing so no citation is cut, with the SEC symbol
  // its clearing row in reviewedEvents.ts uses (NWS for News Corp's NWSA page).
  const register=report.register===undefined ? undefined : PendingFilings.parse(report.register);
  for(const {ticker,held,events} of register?.issuers ?? []) {
    add("filings","withheld pending SEC review. "+heldValuation(held),ticker,held?.value ?? null,null,"info");
    for(const {symbol,event} of events) {
      const clear="; clear with a "+symbol+" row";
      const full="pending SEC review: "+filingLabel(event)+" "+filingLink(event)+clear;
      // A long item list gives way before the accession and its link do.
      add("filings",full.length<=300 ? full : "pending SEC review: "+filingLabel({...event,items:[]})+" "+filingLink(event)+clear,
        ticker,null,null,"info");
    }
  }
  // Published normally, with a cited note until a periodic report reflects the filing.
  for(const {ticker,event} of register?.releases ?? [])
    add("filings",noteTitle(event).toLowerCase()+" on the filed statements: "+filingLabel(event)+" "+filingLink(event),ticker,null,null,"info");
  const anomaly=register && report.priorRegister!==undefined ? withheldAnomaly(register,PendingFilings.parse(report.priorRegister)) : null;
  if(anomaly) add("filings",anomaly,null,null,null,"info");
  for(const row of rows) {
    const {ticker,before,after,contributions:c}=row;
    if(before!==null && after!==null) {
      const parts=["quotes, actions and filings","rates","betas","minority claims","residual"].map(key=>c[key]);
      // Dollar-per-share rounding tolerance matches the collector's residual test.
      if(!parts.every(Number.isFinite) || Math.abs(after-before-parts.reduce((a,b)=>a+b,0))>1e-6)
        add("moves","attribution does not reconcile",ticker,before,after);
      if(Math.abs(c.betas)>betaLimit({before,priorPrice:row.priorPrice}))
        add("betas","beta contribution over 10% of prior valuation",ticker,before,before+c.betas,
          reviewed(reviews,ticker,"valuation",before,after,c.betas)?"info":"hold");
      if(before*after<0 || (before===0 && after!==0)) add("moves","sign or zero baseline",ticker,before,after);
      if(Math.abs(after-before)>HEADLINE_MOVE*moveBase({before,priorPrice:row.priorPrice}))
        add("moves","headline move over 10%",ticker,before,after,"info");
    } else if(before!==after && !(withheld.includes(ticker) && after===null))
      add("moves","unreviewed availability change",ticker,before,after);
  }
  for(const c of coverageChanges) {
    const {ticker,field,before,after,reason}=c;
    // Risk-pool inputs hold unless reviewed at exactly these values or the
    // move leaves the headline within 2% (riskNoise). A single security's
    // slope is recorded for the audit trail only (see slopeNoise).
    if(isRiskField(field))
      add("betas",field+" "+reason,ticker,before,after,
        reviewed(reviews,ticker,field,before,after) || riskNoise(c,rows)?"info":"hold");
    else if(slopeNoise(c)) add("betas",field+" "+reason,ticker,before,after,"info");
  }
  const gaps=findings.filter(f=>f.severity==="hold").map(f=>[f.security,f.reason].filter(Boolean).join(" "));
  const material=gaps.length>0;
  return {findings,review:{snapshot,scope:"financial-reconciliation",evidence,
    expected:"Complete coverage, current mappings and reconciled valuation changes",
    actual:rows.length+" rows, "+coverageChanges.length+" coverage changes, "+gaps.length+" holds",
    recommendation:material?"hold":"accept",severity:material?"material":"info",gaps,
    effort:findings.length || coverageChanges.length?"high":"medium"}};
}
