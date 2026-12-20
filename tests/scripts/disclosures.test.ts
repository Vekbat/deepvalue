import { dec11Snapshot } from "../fixtures/dec11";
import reitLines from "../fixtures/dec11/reit-lines.json";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { LensFiguresFile } from "@/workspace/kinds/operating";
import { unresolvedStale, validateDisclosures, verifyAffiliates, verifyLens, verifyLensMultiples, verifyText } from "../../scripts/refresh/disclosures";
import { staleTextFigures, textFiguresIn } from "../../scripts/universe/refreshLib";

vi.mock("server-only",()=>({}));
const read = (file:string) => JSON.parse(readFileSync("src/data/"+file,"utf8"));
const lookup = (ticker:string):CompanyFinancials => read("demo/"+ticker+".json").financials;

describe("specialist filing review",()=>{
  it("checks every saved reading, including both Apollo issuers' same-day filings",()=>{
    const report = validateDisclosures();
    expect(report.checked).toBeGreaterThan(0);
    expect(report.lens).toBeGreaterThan(0);
    expect(report.affiliates).toBeGreaterThan(0);
  });

  it("holds APD affiliate evidence on an amendment even if previously tagged amounts appear unchanged",()=>{
    const apd=lookup("APD");
    apd.filings.push({accession:"0000002969-26-999998",form:"10-K/A",filed:"2026-12-18"});
    expect(()=>verifyAffiliates(read("reference/affiliateReview.json"),t=>t==="APD"?apd:lookup(t))).toThrow(/APD affiliate/);
  });

  it("retains June's HST event only when September's declared total matches the regular dividend",()=>{
    const rows = reitLines;
    const figures = textFiguresIn("reit-lines.json",rows).filter(f=>f.ticker==="HST");
    const c = dec11Snapshot("HST").financials;
    const snapshots = new Map([["HST",c]]);
    expect(staleTextFigures(figures,snapshots)).toMatchObject([{period:"2026-06-30",latest:"2026-09-30",figure:"specialDividend"}]);
    expect(unresolvedStale(figures,snapshots)).toEqual([]);
    if (c.sector?.kind !== "reit") throw Error("Expected a REIT");
    const q = c.sector.quarterly.at(-1)!;
    const total = q.dividendsDeclaredPerShare!;
    total.value = 0.92;
    expect(unresolvedStale(figures,snapshots)).toHaveLength(1);
    total.value = 0.20;
    q.dividendsDeclaredPerShare = null;
    expect(unresolvedStale(figures,snapshots)).toHaveLength(1);
    q.dividendsDeclaredPerShare = total;
    c.filings.push({form:"10-Q/A", accession:"0001070750-26-999999", filed:"2026-11-16"});
    expect(unresolvedStale(figures,snapshots)).toHaveLength(1);
    c.filings.pop();
    c.ltm.balanceSheet!.date="2026-12-31";
    expect(unresolvedStale(figures,snapshots)).toHaveLength(1);
  });

  it.each(["insurer-combined-ratio","parts-text","reit-affo","reit-ffo","reit-lines"])("holds changed %s words even at the same value",name=>{
    const data=read("sector/text/"+name+".json");
    const row=(Array.isArray(data)?data:data.figures??data.entries)[0];
    if(row.quote) row.quote+=" additional words";
    else (row.quotes[0]??row.quotes.ffo??row.quotes.affo).words+=" additional words";
    expect(()=>verifyText(name+".json",data)).toThrow(/evidence changed/);
  });

  it("holds stale affiliate supplements and changes to utility or captive evidence",()=>{
    const rows=read("reference/affiliateReview.json");
    const adm=lookup("ADM");
    adm.ltm.balanceSheet!.date="2026-12-31";
    expect(()=>verifyAffiliates(rows,t=>t==="ADM"?adm:lookup(t))).toThrow(/ADM/);
    const lens:LensFiguresFile=read("reference/lens-figures.json");
    lens.utilities.AEP.oneOffs![0].quote[0]+=" changed";
    expect(()=>verifyLens(lens,lookup)).toThrow(/Utilities/);
    lens.captives.DE.equity.quote+=" changed";
    expect(()=>verifyLens(lens,lookup)).toThrow(/Captive finance/);
  });

  it("checks GM against the carried Ford close and earnings",()=>{
    const file:LensFiguresFile=read("reference/lens-figures.json");
    const peers=read("reference/peer-multiples.json");
    const ford=peers.companies.F;
    // Ford carried beside whatever the committed release carries itself (the Dec 18 release carried DE, whose industrial
    // multiple this check reads from its carried entry).
    peers.carried={...peers.carried,F:peers.carried?.F ?? {...ford,carriedAsOf:ford.priceAsOf}};
    ford.price+=0.01;
    ford.ebitda*=2;
    expect(()=>verifyLensMultiples(file,peers)).not.toThrow();
    peers.carried.F.ebitda*=2;
    expect(()=>verifyLensMultiples(file,peers)).toThrow(/Ford industrial/);
  });

  it("uses the carried release's rate for Ford Credit",async()=>{
    const {exArmPeer}=await import("../../scripts/universe/lens-figures");
    const store=await import("@/data/universe/carried");
    const F=read("reference/peer-multiples.json").companies.F;
    const company=readFileSync("src/data/demo/F.json","utf8");
    const riskFree=read("reference/yields.json").USD;
    const carried=vi.spyOn(store,"loadCarried").mockResolvedValue({schema:1,asOf:F.priceAsOf,
      issuers:{F:{company,riskFree,row:{ticker:"F"}}}});
    try {
      const entry={...F,carriedAsOf:F.priceAsOf};
      const ke=async()=>Number(/ke ([0-9.]+)%/.exec((await exArmPeer(null,"F",entry))!.exArm!)?.[1]);
      const prior=await ke();
      riskFree.value+=0.01;
      expect(await ke()).toBeCloseTo(prior+1,2);
    } finally {carried.mockRestore();}
  });

  it("holds changed Ford Credit filing words and stale peer dates or multiples",()=>{
    const file:LensFiguresFile=read("reference/lens-figures.json");
    const peers=read("reference/peer-multiples.json");
    const comparator=file.captives.GM.multiple.eligible.find(r=>r.ticker==="F")!;
    comparator.exArm=comparator.exArm!.replace("StockholdersEquity","OtherEquity");
    expect(()=>verifyLensMultiples(file,peers)).toThrow(/Ford Credit/);
    file.captives.DE.multiple.eligible[0].evEbitda+=0.01;
    expect(()=>verifyLensMultiples(file,peers)).toThrow(/stale industrial peer/);
    file.captives.DE.multiple.priceDate=null;
    expect(()=>verifyLensMultiples(file,peers)).toThrow(/stale lens multiple date/);
  });

  it("rebuilds industrial multiples without network access and preserves the filed disclosures",async()=>{
    const {refreshLensMultiples}=await import("../../scripts/universe/lens-figures");
    const output=join(mkdtempSync(join(tmpdir(),"lens-replay-")),"test.json");
    const fetch=vi.spyOn(globalThis,"fetch").mockRejectedValue(Error("No network"));
    try {
      await refreshLensMultiples(output);
      expect(fetch).not.toHaveBeenCalled();
    } finally {fetch.mockRestore();}
    const file:LensFiguresFile=JSON.parse(readFileSync(output,"utf8"));
    const peers=read("reference/peer-multiples.json");
    expect(()=>verifyLens(file,lookup)).not.toThrow();
    expect(()=>verifyLensMultiples(file,peers)).not.toThrow();
    for(const {multiple} of Object.values(file.captives)) {
      expect(multiple.priceDate).toEqual(peers.priceDate);
      for(const row of multiple.eligible) {
        const peer=peers.carried?.[row.ticker] ?? peers.companies[row.ticker];
        if(row.exArm) {
          expect(row.exArm).toContain("("+peer.price+" × ");
          expect(row.exArm).toContain("0000038009-26-000095");
        } else expect(row.evEbitda).toBe(peer.multiples.evEbitda);
      }
    }
  });
});
