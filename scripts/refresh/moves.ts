import type { Snapshot } from "../../src/terminal/data";

type Row = Pick<Snapshot["rows"][number],"ticker"|"value"|"method"|"price"|"state">;
/** One issuer's headline from the published release to the candidate, with each input group's contribution. */
export type Move = {ticker:string;before:number|null;after:number|null;change:number|null;quote:number|null;
  /** The prior release's close: a headline far below it has its beta limit measured on a tenth of it (betaLimit). */
  priorPrice?:number|null;reasons:string[];contributions:Record<string,number>;
  /** The headline's method on each side, recorded only when it changed on a security present on both. */
  methods?:[string|null,string|null]};
/**
 * What a headline's move is measured against: the prior headline, or a tenth of the prior close where that is larger.
 * A headline far below its price (Freeport-McMoRan's $3.13 DCF against a $51.04 close on Dec 11, 2026) would otherwise
 * call a 40-cent step a move over 10%. Without a finite, positive prior close it is the headline alone. The headline
 * move over 10% (compare) and the beta step's limit (liveStage.ts, betaLimit) are both 10% of it, in the collector and
 * in the proposal review.
 */
export const PRICE_FLOOR=0.1, HEADLINE_MOVE=0.1;
export function moveBase(m:{before:number;priorPrice?:number|null}) {
  const close=m.priorPrice;
  const floor=typeof close==="number" && Number.isFinite(close) && close>0 ? PRICE_FLOOR*close : 0;
  return Math.max(Math.abs(m.before),floor);
}
/**
 * The reasons a move's own figures require (compare): availability, a method change, a zero baseline, a sign reversal and
 * a headline move over 10%. The proposal verifier and the review derive them from the comparison itself, never from the
 * reasons it was supplied with (verifyProposal.ts verifyComparison). Additions, removals and coverage states need the
 * releases themselves; attribution needs the contributions, which reviewChanges checks directly.
 */
export function requiredReasons(m:Pick<Move,"before"|"after"|"priorPrice"|"methods">):string[] {
  const a=m.before, b=m.after, reasons:string[]=[];
  if((a===null)!==(b===null)) reasons.push("availability");
  if(m.methods && m.methods[0]!==m.methods[1]) reasons.push("method");
  if(a===0 && b!==0) reasons.push("zero baseline");
  if(a!==null && b!==null) {
    if(a*b<0) reasons.push("sign reversal");
    if(a!==0 && Math.abs(b-a)>HEADLINE_MOVE*moveBase({before:a,priorPrice:m.priorPrice})) reasons.push("headline move over 10%");
  }
  return reasons;
}
/**
 * The reasons a coverage change's field and values allow (compareCoverage), each with whether it blocks. The proposal
 * verifier requires the comparison it is given to name one of them, so a change cannot be relabelled as one that holds
 * less (a newly failed check as resolved, a beta move as a short window).
 */
export function coverageReasons(c:Pick<Detail,"field"|"before"|"after">):{reason:string;blocking:boolean}[] {
  const {field,before:a,after:b}=c;
  const hold=(reason:string)=>[{reason,blocking:true}];
  // A short window is recorded every week it stays short; every other change has two different values.
  if(field==="weekly" || field==="monthly") {
    if(a===null || b===null) return a===b ? [] : hold("coverage changed");
    if(typeof a==="string" && typeof b==="string") return hold("window regressed");
    return typeof a==="number" && typeof b==="number" ? hold("short regression window") : [];
  }
  if(a===b) return [];
  if(field==="gate") {
    if(a===null && typeof b==="string") return hold("new failed check");
    return typeof a==="string" && b===null ? [{reason:"resolved check",blocking:false}] : [];
  }
  if(field==="peerRiskPool") return hold("peer membership changed");
  if(field==="debt basis") return hold("leverage basis changed");
  if(/^(peerBetaMedian|startingBeta|(weekly|monthly)\.(raw|unlevered))$/.test(field)) {
    if(a===null || b===null) return hold("coverage changed");
    if(typeof a!=="number" || typeof b!=="number") return [];
    if(!a) return hold("zero baseline");
    if(a*b<0) return hold("sign reversal");
    return Math.abs((b-a)/a)>.1+Number.EPSILON ? hold("beta move over 10%") : [];
  }
  return hold("availability or reason changed");
}
/**
 * The moves an operator reads (the stage's step summary, the evidence's and the rehearsal's `findings`): each move with a
 * reason, and for an issuer that is withheld or contained only its reasons, never a value this run computed for it
 * (audit N3). The unmasked comparison stays apart, in `moves` and the evidence's `rows`, for verification alone.
 */
export type OperatorFinding = Move | { ticker: string; reasons: string[]; withheld: true };
export function operatorFindings(moves: readonly Move[], withheld: ReadonlySet<string>): OperatorFinding[] {
  return moves.filter(m=>m.reasons.length).map(m=>withheld.has(m.ticker) ? {ticker:m.ticker,reasons:[...m.reasons],withheld:true as const} : m);
}
export function compare(before: Row[], after: Row[], intermediate: {group:string;rows:Row[]}[] = []): Move[] {
  const index = (rows:Row[]) => {
    const result = new Map(rows.map(x=>[x.ticker,x]));
    if (result.size !== rows.length || !result.size) throw Error("Duplicate or empty comparison");
    return result;
  };
  const from = index(before), to = index(after);
  if(new Set(intermediate.map(s=>s.group)).size!==intermediate.length || intermediate.some(s=>["residual","__proto__"].includes(s.group))) throw Error("Invalid attribution groups");
  const scenarios = intermediate.map(s=>({group:s.group,byId:index(s.rows)}));
  const ids = [...new Set([...from.keys(),...to.keys()])].sort();
  return ids.map(ticker=>{
    const old = from.get(ticker), current = to.get(ticker);
    const reasons:string[] = [];
    const contributions: Record<string,number> = {};
    if (!old || !current) reasons.push(!old?"addition":"removal");
    const a = old?.value ?? null, b = current?.value ?? null;
    if ((a==null)!==(b==null)) reasons.push("availability");
    if (old?.method!==current?.method) reasons.push("method");
    if (old?.state!==current?.state) reasons.push("coverage state");
    const change = a!==null && b!==null && a!==0 ? (b-a)/Math.abs(a) : null;
    if (a===0 && b!==0) reasons.push("zero baseline");
    if (a!==null && b!==null) {
      if (![a,b].every(Number.isFinite)) throw Error("Invalid valuation");
      if (a*b<0) reasons.push("sign reversal");
      if (change != null && Math.abs(b-a)>HEADLINE_MOVE*moveBase({before:a,priorPrice:old?.price})) reasons.push("headline move over 10%");
      let previous=a;
      for (const {group,byId} of scenarios) {
        const n = byId.get(ticker)?.value;
        if (n!=null && Number.isFinite(n)) { contributions[group]=n-previous;previous=n; }
        else reasons.push("missing attribution");
      }
      contributions.residual = b-a-Object.values(contributions).reduce((s,n)=>s+n,0);
    }
    const quote = old?.price && current?.price ? current.price/old.price-1 : null;
    if (quote!=null && Math.abs(quote)>0.1) reasons.push("price move over 10%");
    const methods:Move["methods"]=old && current && old.method!==current.method ? [old.method ?? null,current.method ?? null] : undefined;
    return {ticker,before:a,after:b,change,quote,priorPrice:old?.price ?? null,reasons,contributions,...(methods?{methods}:{})};
  }).sort((x,y)=>Math.abs(y.change??0)-Math.abs(x.change??0));
}

type Company = {ticker:string;peerRiskPool?:string[];warnings:string[];unavailable:{field:string;reason:string}[];calculations:Record<string,number|null>};
type Window = {raw:number;unlevered:number;end:string;observations:number;sessionEnd?:string};
type Regression = Window & {debtBasis?:"net";monthly?:Window};
type Betas = Record<string, Regression>;
type Detail = {ticker:string;field:string;before:string|number|null;after:string|number|null;reason:string;blocking:boolean};

// Totals can stay flat when one security disappears and another is added.
// Compare the same identifier and the same measurement for each change.
export function compareCoverage(before:Company[],after:Company[],previous:Betas,current:Betas) {
  const findings:Detail[] = [];
  const companies=(rows:Company[])=>{
    const byTicker=new Map(rows.map(r=>[r.ticker,r]));
    if(!rows.length || rows.length!==byTicker.size)throw Error("Incomplete financial comparison");
    return byTicker;
  };
  const prior=companies(before), next=companies(after);
  const tickers=[...new Set([...prior.keys(),...next.keys(),...Object.keys(previous),...Object.keys(current)])].sort();
  for(const ticker of tickers) {
    const record=(field:string,from:Detail["before"],to:Detail["after"],reason:string,blocking=true)=>{
      findings.push({ticker,field,before:from,after:to,reason,blocking});
    };
    const change=(field:string,a:number|null,b:number|null)=>{
      if(a===b) return;
      if(a===null || b===null) return record(field,a,b,"coverage changed");
      if(!Number.isFinite(a) || !Number.isFinite(b))throw Error("Invalid regression value");
      if(!a)record(field,a,b,"zero baseline");
      else if(a*b<0)record(field,a,b,"sign reversal");
      else if(Math.abs((b-a)/a)>.1+Number.EPSILON)record(field,a,b,"beta move over 10%");
    };
    const old=prior.get(ticker), now=next.get(ticker);
    if(old && now) {
      const pool=(row:Company)=>row.peerRiskPool?.slice().sort().join(",")??null;
      if(pool(old)!==pool(now)) record("peerRiskPool",pool(old),pool(now),"peer membership changed");
      for(const name of new Set([...old.warnings,...now.warnings])) {
        const had=old.warnings.includes(name),has=now.warnings.includes(name);
        if(had!==has)record("gate",had?name:null,has?name:null,has?"new failed check":"resolved check",has);
      }
      const unavailable=(r:Company)=>new Map(r.unavailable.map(f=>[f.field,f.reason]));
      const a=unavailable(old), b=unavailable(now);
      for(const name of new Set([...a.keys(),...b.keys()])) {
        if(a.get(name)!==b.get(name))record(name,a.get(name)??null,b.get(name)??null,"availability or reason changed");
      }
      for(const field of ["peerBetaMedian","startingBeta"])
        change(field,old.calculations[field]??null,now.calculations[field]??null);
    }
    const a=previous[ticker],b=current[ticker];
    if (!a || !b) {
      if(a || b)record("weekly",a?.end??null,b?.end??null,"coverage changed");
      continue;
    }
    if(a.debtBasis!==b.debtBasis)record("debt basis",a.debtBasis??"gross",b.debtBasis??"gross","leverage basis changed");
    for(const name of ["weekly","monthly"] as const) {
      const x=name==="weekly"?a:a.monthly,y=name==="weekly"?b:b.monthly;
      if(!x || !y) {
        if(x || y)record(name,x?.end??null,y?.end??null,"coverage changed");
        continue;
      }
      const from=x.sessionEnd??x.end,to=y.sessionEnd??y.end;
      if(y.end<x.end || (x.sessionEnd && (!y.sessionEnd || to<from)))record(name,from,to,"window regressed");
      if(y.observations<(name==="weekly"?52:36))record(name,x.observations,y.observations,"short regression window");
      for(const part of ["raw","unlevered"] as const)change(name+"."+part,x[part],y[part]);
    }
  }
  return findings;
}
