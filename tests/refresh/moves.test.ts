import { expect,it,vi } from "vitest";
import { compare,compareCoverage,operatorFindings,type Move } from "../../scripts/refresh/moves";
import { applySplit } from "@/data/mapping/splits";
import { loadSnapshot } from "@/data/providers/demo";
vi.mock("server-only",()=>({}));

it("attributes each cumulative group once and shows residual value and independent price moves",()=>{
  const row=(value:number|null,price=100)=>({ticker:"HCA",price,value,state:"open" as const,method:"DCF" as const});
  const [move]=compare([row(100)],[row(112,80)],[
    {group:"quotes",rows:[row(102)]},{group:"rates",rows:[row(98)]},
    {group:"betas",rows:[row(113)]},{group:"minorities",rows:[row(111)]}]);
  expect(move.contributions).toEqual({quotes:2,rates:-4,betas:15,minorities:-2,residual:1});
  expect(move.reasons).toEqual(["headline move over 10%","price move over 10%"]);
  expect(compare([row(0)],[row(20)])[0]).toMatchObject({change:null,reasons:["zero baseline"]});
  expect(compare([row(-1)],[row(1)])[0].reasons).toContain("sign reversal");
  expect(compare([row(null)],[row(1)])[0].reasons).toContain("availability");
  expect(compare([row(100)],[row(110)])[0].reasons).toEqual([]);
  expect(()=>compare([row(100),row(101)],[row(110)])).toThrow();
  expect(()=>compare([row(100)],[row(102)],[{group:"residual",rows:[row(102)]}])).toThrow();
});

it("detects a new gate on an already flagged company and a lost issuer at constant beta count",()=>{
  const a={ticker:"HCA",warnings:["one"],unavailable:[],calculations:{startingBeta:1,peerBetaMedian:0}};
  const b={...a,warnings:["one","two"],calculations:{startingBeta:1.2,peerBetaMedian:.1},
    unavailable:[{field:"DCF",reason:"withheld"}]};
  const r={raw:1,unlevered:.8,observations:103,end:"2026-11-30"};
  const next={...r,end:"2026-12-14",raw:-1,unlevered:.7};
  const old={A:r,HCA:{...r,monthly:{...r,end:"2026-11"}}};
  expect(compareCoverage([a],[a],old,old)).toEqual([]);
  const changes=compareCoverage([a],[b],old,{B:r,HCA:next});
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({field:"gate",after:"two",blocking:true}),
    expect.objectContaining({field:"startingBeta",reason:"beta move over 10%"}),
    expect.objectContaining({field:"DCF",after:"withheld"}),
    expect.objectContaining({field:"peerBetaMedian",reason:"zero baseline"}),
    expect.objectContaining({field:"weekly.raw",reason:"sign reversal"}),
    expect.objectContaining({field:"weekly.unlevered",reason:"beta move over 10%"}),
    expect.objectContaining({field:"monthly",after:null}),
    expect.objectContaining({ticker:"A",field:"weekly",after:null}),
    expect.objectContaining({ticker:"B",field:"weekly",before:null}),
  ]));
});

it("withholds a specialist split before mutating any historical or sector share count",async()=>{
  // HST cover shares on Nov 4 2026 in 0001070750-26-000156.
  expect(1370312126*13.02).toBeCloseTo(17841463880.52,2);
  const company=(await loadSnapshot("HST")).financials;
  const previous=structuredClone(company);
  expect(()=>applySplit(company,{date:"2026-12-18",numerator:2,denominator:1})).toThrow("specialist split");
  expect(company).toEqual(previous);
});

it("names a withheld or contained issuer's reasons in the operator's findings, never a value this run computed (review 7)",()=>{
  const move=(ticker:string,before:number,after:number,reasons:string[]):Move=>({ticker,before,after,change:(after-before)/before,quote:0,
    priorPrice:null,reasons,contributions:{"quotes, actions and filings":0,rates:0,betas:after-before,"minority claims":0,residual:0}});
  // The Dec 18 rehearsal printed Freeport's and Alphabet's current values in the findings.
  const moves=[move("FCX",3.13135761324,5.3891113066,["headline move over 10%"]),move("GOOGL",310.2,264.6696462261,["method"]),
    move("ITW",250,280,["headline move over 10%"]),move("MSFT",400,401,[])];
  const findings=operatorFindings(moves,new Set(["FCX","GOOGL"]));
  expect(findings).toEqual([{ticker:"FCX",reasons:["headline move over 10%"],withheld:true},{ticker:"GOOGL",reasons:["method"],withheld:true},moves[2]]);
  const text=JSON.stringify(findings);
  for(const value of ["5.389","3.131","264.66","310.2"]) expect(text).not.toContain(value);
  // The unmasked comparison stays whole, for the proposal verifier.
  expect(moves[0].after).toBe(5.3891113066);
});
