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

import { observationWeek } from "../../scripts/refresh/shareObservations";
import { observation } from "../../scripts/refresh/liveInputs";
import { foreignClosures } from "../../scripts/refresh/foreignCalendar";
import { REVIEWED_OWNERSHIP } from "../../scripts/refresh/minorities";
import { LISTED_MINORITIES } from "@/data/reference/listedMinorities";

it.each([["2026-12-25","2026-12-24","18"],["2027-01-01","2026-12-31","21"]])(
  "uses Thursday's actual close for %s",(friday,session,hour)=>{
    const observedBy=session+"T16:15:00Z";
    expect(observationWeek(new Date(observedBy))).toMatchObject({friday,session});
    expect(verifyCapture({...capture(),friday,observedBy},session,runId).friday).toBe(friday);
    expect(()=>observationWeek(new Date(session+"T"+hour+":00:00Z"))).toThrow(/missed/);
  });

it("accepts semiannual June counts on Feb 12 while retaining quarterly and legacy controls",()=>{
  const day="2027-02-12";
  const file=buildMinorities(minorityFixture(day),day);
  expect(validateMinorities(file,day).parents.LVS.sharesAsOf).toBe("2026-06-30");
  file.parents.MPC.sharesAsOf="2026-06-30";
  expect(()=>validateMinorities(file,day)).toThrow(/share basis/);
  expect(()=>buildMinorities(minorityFixture("2027-03-19"),"2027-03-19")).toThrow(/share basis/);
  // Current data rolls each week. Exercise the dated migration separately.
  validateMinorities(LISTED_MINORITIES,LISTED_MINORITIES.parents.MPC.priceDate);
  const legacy=minorityFixture("2026-12-11");
  const lvs=legacy.observations.find(row=>row.parent==="LVS")!;
  lvs.shares=[{asOf:"2026-06-30",count:8093379566,observedBy:"2026-12-09T08:32:45.000Z",observationRun:"legacy-2026-12-11"}];
  const saved=buildMinorities(legacy,"2026-12-11");
  expect(saved.parents.LVS.sharesPublished).toBeUndefined();
  saved.parents.LVS.sharesObservedBy="2026-12-10T00:00:00Z";
  expect(()=>validateMinorities(saved,"2026-12-11")).toThrow(/legacy/);
});

it.each([["2027-10-01","2027-09-30"],["2027-10-08","2027-10-07"]])(
  "requires the actual prior HKEX close on %s and converts it with US-session FX",(day,local)=>{
    const evidence=minorityFixture(day);
    evidence.provider="Yahoo Finance";
    // Simulate an independently reviewed FY26 Imperial ownership filing.
    // Never roll the 2025 annual stake forward past the 460-day limit.
    const previous={...REVIEWED_OWNERSHIP.XOM};
    try {
      Object.assign(REVIEWED_OWNERSHIP.XOM,{period:"2026-12-31",filed:"2027-02-18T21:00:00Z",accession:"0000049938-27-999999"});
      for(const row of evidence.observations) {
        row.ownership={...REVIEWED_OWNERSHIP[row.parent as keyof typeof REVIEWED_OWNERSHIP]};
        row.shares=[{asOf:"2027-06-30",observedBy:"2027-09-23T15:00:00Z",observationRun:runId,count:row.shares[0].count}];
        if(row.currency!=="HKD") continue;
        const frame={meta:{symbol:row.symbol,currency:"HKD",exchangeTimezoneName:"Asia/Hong_Kong",dataGranularity:"1d"},
          timestamp:[Date.parse(local+"T01:30Z")/1000],indicators:{quote:[{close:[row.price]}]}};
        const read=()=>observation({chart:{result:[frame],error:null}},row.symbol,"HKD",day,"2027-09-24");
        expect(read().closure).toContain("HKEX");
        row.priceDate=read().priceDate;
        frame.timestamp[0]+=86400;
        expect(read).toThrow(/holiday/);
      }
      const saved=buildMinorities(evidence,day);
      expect(saved.parents.LVS).toMatchObject({priceDate:local,fxDate:day,closure:expect.stringContaining("HKEX")});
      expect(saved.parents.NWSA.priceDate).toBe(day);
      expect(validateMinorities(saved,day)).toEqual(saved);
    } finally { Object.assign(REVIEWED_OWNERSHIP.XOM,previous); }
  });

it("skips the weekend and the preceding closed day on ASX and HKEX",()=>{
  expect(foreignClosures("2027-12-28").AUD?.previous).toBe("2027-12-24");
  expect(foreignClosures("2028-01-28").HKD?.previous).toBe("2028-01-25");
  expect(foreignClosures("2026-12-24")).toEqual({});
});
