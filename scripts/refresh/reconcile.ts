import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { modelRows } from "@/components/landing/screenData";
import { filingHold, publishedRow } from "@/data/universe/filingHolds";
import { carriedRow } from "@/data/universe/carried";
import { enrich } from "@/terminal/facts";
import { resolveDataSources } from "@/data/sources";
import { SAVED_TICKERS, universeEntry } from "@/data/universe";
import { buildSnapshot, type Snapshot } from "@/terminal/data";
import { loadCompany } from "@/workspace/load";
import { Audit, statements } from "./reconcileStatements";
import { operating } from "./reconcileOperating";
import { specialist } from "./reconcileSpecialist";

export async function reconcile(screen: Snapshot) {
  const saved = resolveDataSources({ DATA_MODE:"demo" });
  const rows = new Map(screen.rows.map(row => [row.ticker,row]));
  const issues: Audit["issues"] = [], limitations: Audit["limitations"] = [];
  const companies = [];
  // Every issuer's model is audited, a withheld one's too, so the attribution
  // and coverage comparison stay continuous on entry to and exit from a hold.
  const models = new Map((await modelRows()).map(row => [row.ticker,row]));
  const headlines: {ticker:string;value:number|null;method:string|null;price:number|null;state:string;gap:number|null}[] = [];
  const counts: Record<string,number> = {companies:0,dcf:0,lbo:0};
  if (!screen.date || !screen.key || !SAVED_TICKERS.length || new Set(SAVED_TICKERS).size !== SAVED_TICKERS.length ||
      rows.size !== screen.rows.length) throw Error("Empty or duplicate Terminal or universe data");
  for (const ticker of SAVED_TICKERS) {
    let row = rows.get(ticker);
    const a = new Audit(ticker,row?.periodEnd ?? screen.date);
    let warnings: string[] = [];
    try {
      const loaded = await loadCompany(ticker,saved,{holds:false});
      if (!loaded.ok || !row || row.state === "closed") throw Error("Missing covered company or Terminal row");
      const {company:c,quote:q} = loaded.data;
      const model = models.get(ticker);
      if (!model) throw Error("Missing model row");
      const hold = filingHold(ticker);
      // The published row is the model's, for a withheld issuer exactly its masked form, and for a carried one exactly the
      // row its last good release published, flagged (carried.ts). The audit below then reads the model's own values.
      const published = (await carriedRow<typeof row>(hold)) ?? enrich(publishedRow(model,hold),c,c.identity.cik);
      if (!isDeepStrictEqual(row,published)) a.fail("filing hold","Published row differs from the model");
      if (hold) row = enrich(model,c,c.identity.cik);
      if (c.identity.cik !== universeEntry(ticker)?.cik || c.identity.ticker !== ticker || row.cik !== c.identity.cik ||
          row.kind !== loaded.kind || row.periodEnd !== c.ltm.incomeStatement?.date) a.fail("identity","Issuer, kind or reporting period differs");
      if (!q || q.ticker !== ticker || q.asOf !== screen.date || q.price !== row.price || !(q.price > 0) ||
          !Number.isFinite(q.price) || !q.source?.trim() || q.manual) throw Error("Missing, stale or inconsistent quote");
      headlines.push({ticker,value:row.value,method:row.method,price:row.price,state:row.state,gap:row.gap});
      a.compare("gap",row.gap,row.value == null ? null : row.value/q.price-1);
      statements(a,c);
      warnings = loaded.kind === "operating" ? operating(a,loaded.data,row) : specialist(a,loaded.data,row);
      counts[loaded.kind] = (counts[loaded.kind] ?? 0) + 1;
      counts.companies++;
      counts.dcf += Object.keys(a.calculations).filter(k => k.endsWith("DcfUSD")).length;
      counts.lbo += Object.keys(a.calculations).filter(k => k.endsWith("LboUsesUSD")).length;
    } catch (error) {
      a.fail("company",error instanceof Error ? error.message.slice(0,200) : "Failed company reconciliation");
    }
    issues.push(...a.issues);
    limitations.push(...a.limitations);
    companies.push({ticker,kind:row?.kind,period:a.period,peerRiskPool:a.peerRiskPool,calculations:a.calculations,unavailable:a.unavailable,warnings});
  }
  return {schema:1,ok:issues.length===0 && counts.companies===SAVED_TICKERS.length,snapshot:screen.key,date:screen.date,
    counts,issues,limitations,companies,headlines};
}

async function main() {
  const {values:{out}} = parseArgs({options:{out:{type:"string"}}});
  // Rebuild from staged sources even if a previous production build is present.
  const report = await reconcile(await buildSnapshot());
  if (out) writeFileSync(out,JSON.stringify(report)+"\n",{mode:0o600});
  console.log({ok:report.ok,snapshot:report.snapshot,counts:report.counts,issues:report.issues.length,limitations:report.limitations.length});
  if (!report.ok) process.exitCode=1;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) void main();
