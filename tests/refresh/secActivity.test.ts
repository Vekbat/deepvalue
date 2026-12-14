import { expect, it, vi } from "vitest";
import { Activity, activityCounts, inspectActivity } from "../../scripts/refresh/secActivity";
import { probeActivity } from "../../scripts/refresh/secProbe";
import { Transient } from "../../scripts/refresh/sources";
import directory from "../../scripts/refresh/issuer-baseline.json";

const previous = "2026-12-08", session = "2026-12-11";
const issuer = String(directory[0].cik_str).padStart(10,"0");
function page(cik:string, form="4") {
  return Buffer.from(JSON.stringify({cik, name:"do not print this", filings:{files:[],recent:{
    form:[form],filingDate:[session],acceptanceDateTime:[session+"T20:59:00Z"],reportDate:["2026-09-30"],
    accessionNumber:[cik+"-26-123456"], items:[""],
  }}}));
}

it("checks all issuers once, including outside peers, omitting raw data from the digest report",async()=>{
  const load=vi.fn(async(cik:string)=>page(cik,cik===issuer?"10-Q/A":"4"));
  const report=await inspectActivity(previous,session,load);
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
  const report=await inspectActivity(previous,session,async cik=>{
    if(++reads===1) return page("0000000000");
    if(reads===2) return page(cik,"8-K");
    throw new Transient("private response");
  });
  expect(report).toMatchObject({checked:1,interrupted:true,failures:[directory[0].ticker]});
  expect(activityCounts(report).events).toBe(1);
  expect(reads).toBe(3);
  expect(JSON.stringify(report)).not.toContain("private response");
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
