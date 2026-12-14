import { expect, it } from "vitest";
import { target } from "@/data/reference/exchangeCalendar";
import { filingInterval, publicComparison, rateSummary } from "../../scripts/refresh/diagnostics";

it("identifies windows with no eligible new session before requesting or judging submissions",()=>{
  const week=target("2026-12-25");
  expect(filingInterval("2026-12-18",week,Date.parse("2026-12-24T17:59Z"))).toMatch(/yet to close/);
  expect(filingInterval("2026-12-18",week,Date.parse(week.close))).toBeNull();
  expect(filingInterval("2026-12-24",week,Date.parse(week.cutoff))).toMatch(/No new session/);
  expect(filingInterval("2026-12-28",week,Date.parse(week.cutoff))).toMatch(/Earlier session/);
});
it("labels saved values as checkout data if the public build differs, is missing or was never checked",()=>{
  const saved={schema:1 as const,id:"a".repeat(64),key:"d".repeat(16),companies:500,outsidePeers:34,
    date:"2026-12-11",treasury:"2026-12-07",membership:"2026-12-09",betaWeek:"2026-11-30",
    reviewed:499,local:1,pointInTime:false as const};
  const base="c".repeat(40), now=new Date("2026-12-14T01:00Z");
  const same={...saved,expected:saved.date,status:"current" as const,revision:base};
  const older=publicComparison(saved,base,true,{...same,key:"e".repeat(16),date:"2026-12-08",status:"overdue"},now);
  expect(older.verified).toBe(false);
  expect(older.hold).toMatch(/differs/);
  expect(older.checkout).toContain("Checkout close 2026-12-11");
  expect(older.summary).toContain("Public close 2026-12-08");
  expect(older.summary).not.toContain(saved.key);
  expect(publicComparison(saved,base,true,null,now)).toMatchObject({verified:false,summary:"Public status unavailable"});
  expect(publicComparison(saved,base,false,null,now)).toMatchObject({verified:false,hold:null,summary:"Public status not requested"});
  expect(publicComparison(saved,base,true,{...same,expected:"2026-12-04"},now).verified).toBe(false);
  expect(publicComparison(saved,base,true,{...same,status:"unknown"},now).verified).toBe(false);
  expect(publicComparison(saved,base,true,same,now)).toMatchObject({verified:true,hold:null});
  expect(rateSummary(true,false)).toBe("Treasury on · overseas diagnostics off");
  expect(rateSummary(false,true)).toBe("Treasury off · overseas diagnostics off");
});
