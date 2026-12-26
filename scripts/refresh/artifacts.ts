// Parse only approved data structures from a candidate. All code, paths and
// schemas here come from the trusted base. Cross-file/economic checks run too.
import { PendingFilings } from "./pendingFilings";
import { CarriedStore } from "./carried";
import { IndexChangeRecord } from "./membership";
import { requiredOutsidePeers } from "../capture-peers";
import { z } from "zod";
import { YieldTable } from "../../src/data/reference/yields";
import { periodEndSession, weekLabel } from "../../src/data/reference/closedPeriods";
import { isSession } from "../../src/data/reference/exchangeCalendar";
import { validateMinorities } from "./minorities";
import { STALE_CODES } from "../../src/workspace/datedMemo";

export const symbol = z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/);
const filingID = z.string().regex(/^\d{10}$/);
const day = z.iso.date(), session = day.refine(isSession);
// A historical listing is metadata. Never infer historical sessions from it.
// Actual observation endpoints must be covered by the pinned calendar.
const listing = day.refine(d=>d<"2019-01-01" || isSession(d));
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const record = z.record(z.string(),z.unknown()).refine(r=>Object.keys(r).length>0);
const label = z.string().trim().min(1).max(600);
const quote = z.strictObject({
  ticker:symbol,price:z.number().positive(),asOf:session,source:label,
  marketCap:z.number().nonnegative().nullable(),yearLow:z.number().positive(),yearHigh:z.number().positive(),
  marketEvidence:z.strictObject({provider:label,symbol,exchangeTimezone:z.literal("America/New_York"),
    currency:z.literal("USD"),adjustment:z.literal("split-adjusted-to-target+total-return"),firstSession:listing}).optional(),
}).refine(q=>q.yearLow<=q.price&&q.yearHigh>=q.price&&(!q.marketEvidence||
  (q.marketEvidence.provider===q.source && q.marketEvidence.symbol===q.ticker && q.marketEvidence.firstSession<=q.asOf)));
const company = z.strictObject({
  financials:z.strictObject({
    identity:z.object({ticker:symbol,cik:filingID,name:label}),currency:z.literal("USD"),
    filings:z.array(z.object({accession:z.string().regex(/^\d{10}-\d\d-\d{6}$/),filed:day})).min(1),
    annual:record,quarterly:record,ltm:record,warnings:z.array(z.unknown()),source:record,
    kind:z.string().optional(),sector:record.optional(),
  }), quote,
});
// Only a held outside peer can have an older close in companies. The manifest and split verifier check its basis.
// Every company's own figures are priced at the release's close. A carried issuer (carried.ts) is also listed as a peer
// in `carried`, at its last good release's close, earlier, and only a company the file lists as its own.
const priced = z.object({ticker:symbol,price:z.number().positive(),priceAsOf:session,carriedAsOf:session.optional()});
const dates = (members:ReadonlySet<string>) => z.strictObject({description:label,priceDate:session,written:day,
  companies:z.record(symbol,priced),carried:z.record(symbol,priced).optional(),
}).refine(r=>Object.keys(r.companies).length>0 && Object.entries(r.companies).every(([t,q])=>t===q.ticker&&
  (q.carriedAsOf===undefined ? q.priceAsOf===r.priceDate :
    !members.has(t) && q.priceAsOf===q.carriedAsOf && q.carriedAsOf<r.priceDate)) && (r.carried===undefined || Object.keys(r.carried).length>0) &&
  Object.entries(r.carried ?? {}).every(([t,q])=>t===q.ticker && t in r.companies && q.carriedAsOf!==undefined &&
    members.has(t) && q.priceAsOf===q.carriedAsOf && q.carriedAsOf<r.priceDate));
const membership = z.strictObject({description:label,asOf:day,source:z.string().optional(),indexChange:IndexChangeRecord.optional(),
  entries:z.array(z.object({ticker:symbol,cik:filingID,name:label})).min(1).max(700)});
const brief = z.union([
  z.strictObject({digest:hash,reviewDigest:hash}),
  z.strictObject({digest:hash,savedOn:day,model:z.null(),reviewReasons:z.array(label).optional(),
    // The reviewed memo this brief replaces, kept as dated research or withdrawn by rule (src/workspace/datedMemo.ts):
    // a withdrawal names its reasons and the first close it was made at, both or neither.
    // It names the issuer the memo is about (cik, and its name then): a page for another issuer never shows it.
    dated:z.strictObject({digest:hash,reviewDigest:hash,asOf:day,cik:filingID,company:label,stale:z.array(z.enum(STALE_CODES)).min(1).optional(),
      withdrawn:day.optional()}).refine(p=>(p.stale===undefined)===(p.withdrawn===undefined)&&(p.withdrawn===undefined||p.withdrawn>=p.asOf))
      .optional(),
    memo:z.strictObject({headline:label,
    summary:z.string().min(1),sections:z.array(z.strictObject({heading:label,paragraphs:z.array(z.string().min(1)).min(1)})),
    caveats:z.array(z.string().min(1))}).refine(m=>m.sections.length>0||
      m.summary.startsWith("The model cannot support a base case")&&m.caveats.length>0)}),
]);
const regression = z.strictObject({raw:z.number(),unlevered:z.number(),observations:z.number().int().min(36),
  end:z.string().regex(/^\d{4}-\d\d(?:-\d\d)?$/),sessionEnd:session});
const betas = z.strictObject({source:label,url:z.url({protocol:/^https$/}),method:label,windowEnd:day,
  windowSessionEnd:session,retrieved:day,betas:z.record(symbol,regression.extend({
    observations:z.number().int().min(52),debtToEquity:z.number().nonnegative(),taxRate:z.number().min(0).max(1),
    debtBasis:z.literal("net").optional(),monthly:regression.optional(),
    marketEvidence:z.strictObject({provider:label,symbol,benchmarkProvider:label,benchmarkSymbol:z.literal("^GSPC"),
      exchangeTimezone:z.literal("America/New_York"),currency:z.literal("USD"),adjustment:z.literal("split-adjusted-to-target+total-return"),
      firstSession:listing,from:day,through:session}),
  }))}).refine(v=>Object.keys(v.betas).length>0 && weekLabel(v.windowSessionEnd)===v.windowEnd &&
    periodEndSession(v.windowEnd)===v.windowSessionEnd && v.windowSessionEnd<=v.retrieved &&
    Object.entries(v.betas).every(([ticker,b])=>{
      const source=b.marketEvidence;
      return b.sessionEnd===v.windowSessionEnd && b.end===v.windowEnd && source.symbol===ticker &&
        source.from<=b.sessionEnd && source.through===v.windowSessionEnd && source.firstSession<=b.sessionEnd &&
        (!b.monthly || (b.monthly.end.length===7 && periodEndSession(b.monthly.end)===b.monthly.sessionEnd &&
          b.monthly.sessionEnd<=b.sessionEnd && b.monthly.sessionEnd>=source.firstSession));
    }));
const outside = z.strictObject({ savedOn:day,
  peers:z.record(symbol,z.strictObject({figures:z.object({ticker:symbol,name:label,period:label}),quote})),
}).refine(v=>Object.entries(v.peers).every(([t,p])=>p.figures.ticker===t&&p.quote.ticker===t&&p.quote.asOf<=v.savedOn));
const lens = z.strictObject({description:label,source:label,written:session,captives:record,utilities:record});
const image = z.strictObject({asOf:session,computed:z.number(),revenueMillions:z.number(),margin:z.number(),growth:z.number(),
  bars:z.array(z.strictObject({label,low:z.number(),high:z.number(),context:z.boolean().optional()}).refine(b=>b.low<=b.high)).length(4)});

export function parseArtifact(path:string,data:unknown, members:ReadonlySet<string>, ticker?:string) {
  if(ticker) {
    const row=company.parse(data);
    if(row.financials.identity.ticker!==ticker||row.quote.ticker!==ticker) throw Error("Incorrect company ID");
    return;
  }
  switch(path) {
    case "universe/pending-filings": PendingFilings.parse(data); break;
    case "universe/carried": CarriedStore.parse(data); break;
    case "reference/outside-filings": {
      const rows=z.record(symbol,company.shape.financials).parse(data);
      if(JSON.stringify(Object.keys(rows).sort())!==JSON.stringify(requiredOutsidePeers([...members]).sort()) ||
          Object.entries(rows).some(([t,f])=>f.identity.ticker!==t)) throw Error("Incorrect peer filing universe");
      break;
    }
    case "demo/peers": outside.parse(data);break;
    case "universe/manifest":case "universe/companies":{
      const {entries}=membership.parse(data);
      if(new Set(entries.map(x=>x.ticker)).size!==members.size || entries.length!==members.size ||
          entries.some(e=>!members.has(e.ticker))) throw Error("Unapproved membership");
      break;
    }
    case "reference/peer-multiples":case "reference/kind-peer-figures": dates(members).parse(data);break;
    case "reference/yields": YieldTable.parse(data);break;
    case "reference/listedMinorities": {
      const row=z.object({parents:z.object({MPC:z.object({priceDate:session})})}).parse(data);
      validateMinorities(data,row.parents.MPC.priceDate);
      break;
    }
    case "reference/betas": betas.parse(data);break;
    case "reference/lens-figures": lens.parse(data);break;
    case "briefs": {
      const rows=z.record(symbol,brief).parse(data);
      if(Object.keys(rows).length!==members.size||Object.keys(rows).some(t=>!members.has(t))) throw Error("Missing brief");
      break;
    }
    case "share-figures":image.parse(data);break;
    default:throw Error("Unexpected candidate path");
  }
}
