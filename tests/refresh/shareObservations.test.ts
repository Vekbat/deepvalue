import { expect, it } from "vitest";
import { latestShares, priorShares, reconcileShares, verifyCapture } from "../../scripts/refresh/liveInputs";
import { buildMinorities, LISTED_SUBSIDIARIES, validateMinorities } from "../../scripts/refresh/minorities";
import { minorityFixture } from "../../scripts/refresh/minoritiesFixture";

const session="2026-12-18", runId="57890123", stake=LISTED_SUBSIDIARIES[0];
const old={asOf:"2026-06-30",count:8093379566,published:"2026-12-09T08:32:45.000Z"};
const latest={asOf:"2026-09-30",count:8093379567};
function capture() {
  return {schema:1,provider:"Yahoo Finance",friday:session,runId,observedBy:"2026-12-17T16:15:20.000Z",
    rows:LISTED_SUBSIDIARIES.map(({parent,symbol},i)=>({parent,symbol,asOf:latest.asOf,count:latest.count+i}))};
}

it("requires a matching dated observation for a new period and retains the original observation on later weeks",()=>{
  const file=verifyCapture(capture(),session,runId);
  expect(reconcileShares(stake,old,old)).toEqual(old);
  expect(()=>reconcileShares(stake,old,latest)).toThrow(/dated evidence/);
  expect(()=>reconcileShares(stake,old,{...latest,count:latest.count+1},file)).toThrow(/changed after capture/);
  expect(()=>reconcileShares(stake,old,old,file)).toThrow(/changed after capture/);
  const evidence=minorityFixture(session);
  evidence.observations[0].shares=[reconcileShares(stake,old,latest,file)];
  const saved=buildMinorities(evidence,session);
  const row=saved.parents.LVS;
  expect(row).toMatchObject({shares:latest.count,sharesAsOf:latest.asOf,sharesObservedBy:file.observedBy,sharesObservationRun:runId});
  expect(row.sharesPublished).toBeUndefined();
  expect(row.minorityValueUsd).toEqual(Math.round(2520*latest.count*10.15512*0.12764015/10000));
  expect(reconcileShares(stake,priorShares(stake,row),latest)).toEqual(evidence.observations[0].shares[0]);
  for (const invalid of [{sharesObservationRun:undefined},{sharesPublished:file.observedBy},{sharesObservedBy:"2026-12-18T21:00:00Z"}]) {
    const changed=structuredClone(saved);
    Object.assign(changed.parents.LVS,invalid);
    expect(()=>validateMinorities(changed,session)).toThrow();
  }
});

it("rejects another week's artifact, a different run, duplicate symbols, premature periods and late or stale captures",()=>{
  const file=capture();
  expect(()=>verifyCapture(file,"2026-12-11",runId)).toThrow();
  expect(()=>verifyCapture(file,session,"1234")).toThrow();
  for (const observedBy of ["2026-12-10T16:15:00Z","2026-12-18T21:00:00Z"])
    expect(()=>verifyCapture({...file,observedBy},session,runId)).toThrow();
  file.rows[1].symbol=file.rows[0].symbol;
  expect(()=>verifyCapture(file,session,runId)).toThrow();
  const future=capture();
  future.rows[0].asOf=session;
  expect(()=>verifyCapture(future,session,runId)).toThrow();
});

it("applies Thursday's early close when Christmas falls on Friday",()=>{
  const file={...capture(),friday:"2026-12-25",observedBy:"2026-12-24T16:15:00Z"};
  expect(verifyCapture(file,"2026-12-24",runId)).toEqual(file);
  expect(()=>verifyCapture({...file,observedBy:"2026-12-24T18:00:00Z"},"2026-12-24",runId)).toThrow();
});

it("accepts agreeing annual and quarterly counts and rejects revisions, conflicts and ambiguous series",()=>{
  const annual="annualOrdinarySharesNumber", quarterly="quarterlyOrdinarySharesNumber";
  const amount=(asOfDate:string,raw:number)=>({asOfDate,reportedValue:{raw}});
  const prior=amount(old.asOf,old.count), next=amount(latest.asOf,latest.count);
  const series=(type:string,rows:unknown[])=>({meta:{symbol:[stake.symbol],type:[type]},[type]:rows});
  const read=(year:unknown[],quarter:unknown[])=>latestShares({timeseries:{error:null,
    result:[series(annual,year),series(quarterly,quarter)]}},stake.symbol,session,old);
  expect(read([prior],[next,prior])).toEqual(latest);
  expect(()=>read([prior],[amount(old.asOf,old.count+1),next])).toThrow(/ambiguous/);
  expect(()=>read([amount(old.asOf,old.count+1)],[next])).toThrow(/prior share count/);
  expect(()=>read([prior],[next,next])).toThrow(/ambiguous/);
  expect(()=>read([prior],[amount(latest.asOf,0)])).toThrow();
  expect(()=>read([prior],[next,null])).toThrow();
});
