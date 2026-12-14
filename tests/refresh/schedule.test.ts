import { expect, it, vi } from "vitest";
import { plan } from "../../scripts/refresh/schedule";
import { controls } from "../../scripts/refresh/policy";
vi.mock("server-only",()=>({}));
const sha="c".repeat(40);
const friday={id:1,event:"schedule" as const,head_branch:"main" as const,workflow_id:77,head_sha:sha,
  created_at:"2026-12-18T23:04:17Z",status:"completed",conclusion:"failure"};
const saturday={...friday,id:2,created_at:"2026-12-19T14:18:04Z",status:"in_progress",conclusion:null};
it("pins a late retry to the same event and stops overlapping and concluded work",()=>{
  const run=(old:typeof friday,held=false)=>plan(saturday,[old],sha,()=>held);
  expect(run(friday)).toMatchObject({skip:false,friday:"2026-12-18",session:"2026-12-18"});
  expect(run({...friday,status:"in_progress"}).reason).toBe("active");
  expect(run({...friday,conclusion:"cancelled"}).skip).toBe(false);
  expect(run({...friday,conclusion:"success"}).reason).toBe("duplicate");
  expect(run(friday,true).reason).toBe("held");
  expect(run({...friday,created_at:"2026-12-11T23:02:05Z"},true).skip).toBe(false);
  expect(()=>plan(saturday,[],"a".repeat(40),()=>false)).toThrow("Superseded");
  const manual={...saturday,event:"workflow_dispatch" as const};
  expect(()=>plan(manual,[],sha,()=>false)).toThrow();
  expect(plan(manual,[],sha,()=>false,"2026-12-25")).toMatchObject({session:"2026-12-24",skip:false});
});
it("cannot opt into publication, AI or unlicensed data by toggling a variable",()=>{
  const cfg=controls({...process.env,REFRESH_PUBLISH:"true",REFRESH_KILL:"false",REFRESH_AI:"true",REFRESH_COLLECT:"true"});
  expect(cfg).toMatchObject({live:true,reportOnly:true,paidAI:false,publish:false,externalNotifications:false});
  expect(cfg.missing).not.toContain("Yahoo Finance");
  expect(cfg.missing).toContain("Index membership");
});
