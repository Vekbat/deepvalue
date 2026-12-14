import type { Snapshot } from "../../src/terminal/data";

type Row = Pick<Snapshot["rows"][number],"ticker"|"value"|"method"|"price"|"state">;
export function compare(before: Row[], after: Row[], intermediate: {group:string;rows:Row[]}[] = []) {
  const index = (rows:Row[]) => {
    const result = new Map(rows.map(x=>[x.ticker,x]));
    if (result.size !== rows.length || !result.size) throw Error("Duplicate or empty comparison");
    return result;
  };
  const from = index(before), to = index(after);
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
      if (change != null && Math.abs(change)>0.1) reasons.push("headline move over 10%");
      for (const {group,byId} of scenarios) {
        const n = byId.get(ticker)?.value;
        if (n!=null && Number.isFinite(n)) contributions[group]=n-a;
        else reasons.push("missing attribution");
      }
      contributions.residual = b-a-Object.values(contributions).reduce((s,n)=>s+n,0);
    }
    const quote = old?.price && current?.price ? current.price/old.price-1 : null;
    if (quote!=null && Math.abs(quote)>0.1) reasons.push("price move over 10%");
    return {ticker,before:a,after:b,change,quote,reasons,contributions};
  }).sort((x,y)=>Math.abs(y.change??0)-Math.abs(x.change??0));
}
