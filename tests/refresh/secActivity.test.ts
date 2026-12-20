import { expect, it, vi } from "vitest";
import { Activity, activityCounts, inspectActivity, reviewCounts } from "../../scripts/refresh/secActivity";
import { probeActivity } from "../../scripts/refresh/secProbe";
import { checkActivity } from "../../scripts/refresh/liveFilings";
import { Transient } from "../../scripts/refresh/sources";
import directory from "../../scripts/refresh/issuer-baseline.json";

const previous = "2026-12-08", session = "2026-12-11";
const issuer = String(directory[0].cik_str).padStart(10,"0");
/**
 * The window from the Dec 8 release to Dec 11, read against that release's register, which held nothing: no report left
 * unread and no identity carry to read again. Left to their defaults, the two read the committed register (the Dec 18
 * release carries SYY for its identity and reads its submissions again from Dec 11, past this window).
 */
const inspect = (from: string, to: string, load: Parameters<typeof inspectActivity>[2], loadFacts?: Parameters<typeof inspectActivity>[3],
  mapped?: Parameters<typeof inspectActivity>[4], unread: ReadonlySet<string> = new Set()) =>
  inspectActivity(from, to, load, loadFacts, mapped, unread, new Set(), []);
function page(cik:string, form="4") {
  return Buffer.from(JSON.stringify({cik, name:"do not print this", filings:{files:[],recent:{
    form:[form],filingDate:[session],acceptanceDateTime:[session+"T20:59:00Z"],reportDate:["2026-09-30"],
    accessionNumber:[cik+"-26-123456"], items:[""],
  }}}));
}

it("checks all issuers once, including outside peers, omitting raw data from the digest report",async()=>{
  const load=vi.fn(async(cik:string)=>page(cik,cik===issuer?"10-Q/A":"4"));
  const report=await inspect(previous,session,load);
  expect(report.expected).toBe(new Set(directory.map(row=>row.cik_str)).size);
  expect(new Set(load.mock.calls.map(([cik])=>cik)).size).toEqual(report.expected);
  expect(load).toHaveBeenCalledTimes(report.expected);
  expect(report.checked).toBe(report.expected);
  expect(activityCounts(report)).toEqual({periodic:1,events:0,deferred:0});
  expect(report.changes[0].periodic.example).toBe(issuer+"-26-123456");
  expect(JSON.stringify(report)).not.toContain("do not print");
  for (const invalid of [{checked:report.expected-1},{interrupted:true},{changes:[...report.changes,...report.changes]},
    {changes:[{...report.changes[0],symbol:"unreviewed"}]},{failures:["A"]}])
    expect(Activity.safeParse({...report,...invalid}).success).toBe(false);
});

it("reports invalid issuers and stops after an exhausted source retry budget",async()=>{
  let reads=0;
  const report=await inspect(previous,session,async cik=>{
    if(++reads===1) return page("0000000000");
    if(reads===2) return page(cik,"8-K");
    throw new Transient("private response");
  });
  expect(report).toMatchObject({checked:1,interrupted:true,failures:[directory[0].ticker]});
  expect(activityCounts(report).events).toBe(1);
  expect(reads).toBe(3);
  expect(JSON.stringify(report)).not.toContain("private response");
});

it("checks each new accession separately using one issuer response, excluding the later amendment",async()=>{
  const ids = [1,2,3].map(n=>issuer+"-26-12345"+n);
  const next = Buffer.from(JSON.stringify({cik:issuer,filings:{files:[],recent:{
    form:["10-Q","10-Q/A","10-Q/A"], filingDate:ids.map(()=>session), reportDate:ids.map(()=>"2026-09-30"),
    accessionNumber:ids, acceptanceDateTime:["20:30","21:00","21:01"].map(t=>session+"T"+t+":00Z"),
  }}}));
  const rows = (amounts:number[]) => ({units:{USD:amounts.map((val,i)=>({val,accn:ids[i],
    filed:session,form:i?"10-Q/A":"10-Q",end:"2026-09-30"}))}});
  const loadFacts=vi.fn(async()=>Buffer.from(JSON.stringify({cik:Number(issuer),facts:{"us-gaap":{
    Assets:rows([1234567,2234567,3234567]),LiabilitiesAndStockholdersEquity:rows([1234567,1234567,3234567]),
  }}})));
  const result=await inspect(previous,session,async cik=>cik===issuer?next:page(cik),loadFacts);
  expect(loadFacts).toHaveBeenCalledExactlyOnceWith(issuer);
  expect(activityCounts(result)).toEqual({periodic:2,events:0,deferred:1});
  expect(reviewCounts(result).counts).toMatchObject({tied:1,failed:1});
  expect(JSON.stringify(result)).not.toContain('"val"');
  const swapped=structuredClone(result);
  swapped.changes[0].reports.reverse();
  expect(Activity.safeParse(swapped).success).toBe(false);
  const tampered=structuredClone(result);
  tampered.changes[0].reports[0].review=result.changes[0].reports[1].review;
  expect(Activity.safeParse(tampered).success).toBe(false);
  expect(Activity.safeParse({...result,session:"2032-10-01"}).success).toBe(false);
});

it("keeps source interruption distinct from a completed balance check and halts further calls",async()=>{
  const loadFacts=vi.fn(async()=>{throw new Transient("private response");});
  const result=await inspect(previous,session,async cik=>page(cik,"10-Q"),loadFacts);
  expect(loadFacts).toHaveBeenCalledTimes(1);
  expect(result.checked).toEqual(result.expected);
  expect(reviewCounts(result).counts).toMatchObject({tied:0,interrupted:result.expected});
  expect(JSON.stringify(result)).not.toContain("private response");
});

it("never reads a response that is not the issuer's Company Facts as its invalid facts (review of 7290d3c3)",async()=>{
  const submissions=async(cik:string)=>cik===issuer?page(cik,"10-Q"):page(cik);
  const probe=(activity:Activity)=>({schema:1,success:true,invalid:false,retryable:false,retrieved:"2026-12-11T22:00:00.000Z",
    digest:"b".repeat(64),expected:directory.length,matched:directory.length,blockers:[],error:null,activity});
  // An HTML service page served with a 200, another issuer's facts, or a response the reader refused (secProbe.ts
  // readJsonBytes): the review stays interrupted, which stops the stage to be retried, never "invalid", which contains it.
  for (const loadFacts of [async()=>Buffer.from("<html>Service unavailable</html>"),
    async()=>Buffer.from(JSON.stringify({cik:1,facts:{}})),
    async()=>{throw Error("Invalid SEC ticker directory response");}]) {
    const result=await inspect(previous,session,submissions,loadFacts);
    expect(reviewCounts(result).counts).toMatchObject({interrupted:1,invalid:0});
    expect(()=>checkActivity(probe(result),previous,session,[],undefined,{schema:1,asOf:previous,issuers:[],releases:[]}))
      .toThrow("Unreconciled periodic reports");
  }
  // A malformed section of the issuer's own facts is its own condition: invalid, and its issuer is contained.
  const own=await inspect(previous,session,submissions,async()=>Buffer.from(JSON.stringify({cik:Number(issuer),facts:{"us-gaap":[]}})));
  expect(reviewCounts(own).counts).toMatchObject({interrupted:0,invalid:1});
});

it("retains both issuer reviews for a shared transaction filing but counts the accession once", async()=>{
  const shared = "0001104659-26-135665";
  let remaining = 2;
  const report = await inspect(previous,session,async cik => {
    if (remaining-- <= 0) return page(cik);
    const data = JSON.parse(page(cik,"425").toString());
    data.filings.recent.accessionNumber = [shared];
    return Buffer.from(JSON.stringify(data));
  });
  expect(activityCounts(report).events).toBe(2);
  expect(reviewCounts(report)).toMatchObject({ events: { transaction:2 }, distinctFilings:1, transactionFilings:1 });
});

it("uses a fixed SEC host and stops across the source for a long retry request", async()=>{
  for(const key of ["CI","GITHUB_ACTIONS","GITHUB_REF","GITHUB_REPOSITORY","GITHUB_EVENT_NAME"]) vi.stubEnv(key,undefined);
  vi.stubEnv("MODE","dry-run");
  vi.stubEnv("SEC_CONTACT_EMAIL","fixture@example.invalid");
  const get = vi.fn<typeof fetch>(async()=>new Response(null,{status:429,headers:{"retry-after":"3600"}}));
  try {
    await expect(probeActivity(session,previous,get)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    const result=await probeActivity(previous,session,get);
    expect(get).toHaveBeenCalledTimes(1);
    const [url,init]=get.mock.calls[0];
    expect(url).toEqual("https://data.sec.gov/submissions/CIK"+issuer+".json");
    expect(init).toMatchObject({redirect:"manual",cache:"no-store"});
    expect(result).toMatchObject({checked:0,failures:[],interrupted:true});
    expect(JSON.stringify(result)).not.toContain("fixture@");
  } finally { vi.unstubAllEnvs(); }
});

it("holds a lagged original until its mapped period catches up without reopening the old window",async()=>{
  const cik = "0000745732";
  const input = JSON.parse(page(cik,"10-Q").toString());
  Object.assign(input.filings.recent,{ accessionNumber:["0000745732-26-000050"],reportDate:["2026-10-31"],
    filingDate:["2026-12-07"],acceptanceDateTime:["2026-12-07T21:43:33Z"] });
  const load=async (id:string)=>id===cik?Buffer.from(JSON.stringify(input)):page(id);
  const periods=new Map(directory.map(r=>[String(r.cik_str).padStart(10,"0"),"2026-08-01"]));
  const lagged=await inspect(previous,session,load,undefined,periods);
  expect(lagged.failures).toEqual(["ROST"]);
  expect(lagged.changes).toEqual([]);
  periods.set(cik,"2026-10-31");
  expect((await inspect(previous,session,load,undefined,periods)).failures).toEqual([]);
});

it("does not hold an issuer contained for the report it lags on (plan P4), only one it is not contained for",async()=>{
  const cik = "0000745732";
  const input = JSON.parse(page(cik,"10-Q").toString());
  Object.assign(input.filings.recent,{ accessionNumber:["0000745732-26-000050"],reportDate:["2026-10-31"],
    filingDate:["2026-12-07"],acceptanceDateTime:["2026-12-07T21:43:33Z"] });
  const load=async (id:string)=>id===cik?Buffer.from(JSON.stringify(input)):page(id);
  const periods=new Map(directory.map(r=>[String(r.cik_str).padStart(10,"0"),"2026-08-01"]));
  // The published register contains ROST for this report, which its statements never read: the lag is that hold's.
  const contained=await inspect(previous,session,load,undefined,periods,new Set([cik+"/0000745732-26-000050"]));
  expect(contained.failures).toEqual([]);
  // A contained report that is not the one it lags on is still a gap in this week's coverage.
  expect((await inspect(previous,session,load,undefined,periods,new Set([cik+"/0000745732-26-000049"]))).failures).toEqual(["ROST"]);
});
