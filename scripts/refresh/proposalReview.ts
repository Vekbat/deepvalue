import type { Candidate, Finding } from "./contract";
import type { compare, compareCoverage } from "./moves";
import { overrideHolds } from "./overrideGuards";
import { explainChanges } from "./liveStage";

export type ReviewInput = {
  rows: ReturnType<typeof compare>;
  coverageChanges: ReturnType<typeof compareCoverage>;
  withheld: string[];
  holds: string[];
};

export function proposalReview(report: ReviewInput, periods: Record<string,string | undefined>,
  snapshot: string, evidence: string[]): Pick<Candidate,"review"|"findings"> {
  const {rows,coverageChanges,withheld}=report;
  const findings: Finding[]=[];
  function add(step: Finding["step"], reason: string, security: string|null=null,
    old: Finding["old"]=null, next: Finding["next"]=null, severity: "hold"|"info"="hold") {
    findings.push({step,security,source:"proposal",reason:reason.slice(0,300),old,next,severity,retryable:false});
  }
  for(const reason of new Set([...report.holds,...explainChanges({moves:rows,coverageChanges},withheld)]))
    add("moves",reason);
  for(const reason of overrideHolds(periods)) add("financials",reason);
  for(const row of rows) {
    const {ticker,before,after,contributions:c}=row;
    if(before!==null && after!==null) {
      const parts=["quotes, actions and filings","rates","betas","minority claims","residual"].map(key=>c[key]);
      // Dollar-per-share rounding tolerance matches the collector's residual test.
      if(!parts.every(Number.isFinite) || Math.abs(after-before-parts.reduce((a,b)=>a+b,0))>1e-6)
        add("moves","attribution does not reconcile",ticker,before,after);
      if(Math.abs(c.betas)>Math.abs(before)*0.1)
        add("betas","beta contribution over 10% of prior valuation",ticker,before,before+c.betas);
      if(before*after<0 || (before===0 && after!==0)) add("moves","sign or zero baseline",ticker,before,after);
      if(Math.abs(after-before)>Math.abs(before)*0.1)
        add("moves","headline move over 10%",ticker,before,after,"info");
    } else if(before!==after && !(withheld.includes(ticker) && after===null))
      add("moves","unreviewed availability change",ticker,before,after);
  }
  for(const c of coverageChanges) {
    const {ticker,field,before,after,reason}=c;
    if(field==="peerRiskPool" || field==="peerBetaMedian" || field==="startingBeta" ||
        reason==="sign reversal" || reason==="beta move over 10%")
      add("betas",field+" "+reason,ticker,before,after);
  }
  const gaps=findings.filter(f=>f.severity==="hold").map(f=>[f.security,f.reason].filter(Boolean).join(" "));
  const material=gaps.length>0;
  return {findings,review:{snapshot,scope:"financial-reconciliation",evidence,
    expected:"Complete coverage, current mappings and reconciled valuation changes",
    actual:rows.length+" rows, "+coverageChanges.length+" coverage changes, "+gaps.length+" holds",
    recommendation:material?"hold":"accept",severity:material?"material":"info",gaps,
    effort:findings.length || coverageChanges.length?"high":"medium"}};
}
