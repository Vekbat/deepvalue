import { it, expect, vi } from "vitest";
import { checkQuote, checkMultiples, digest, economicHash } from "../../scripts/refresh/manifest";
import { savedMultiples } from "@/data/reference/peerMultiples";
import { loadSavedPeers } from "@/data/providers/demo";
vi.mock("server-only",()=>({}));

it("excludes retrieval stamps while preserving nulls, dates, arrays and economic values",()=>{
  expect(economicHash('{"retrieved":"x","v":1,"date":"2026-12-08"}')).toBe(digest({date:"2026-12-08",v:1}));
  expect(digest({value:null})).not.toBe(digest({}));
  expect(digest([1,2])).not.toBe(digest([2,1]));
  expect(digest({asOf:"2026-12-08"})).not.toBe(digest({asOf:"2026-12-11"}));
  expect(()=>digest({price:NaN})).toThrow();
});
it("reconciles ACHC's treasury shares with the price the peer table actually displays", async () => {
  // 0001193125-26-447412, cover shares as of Nov 3, options and strike at Sep 30.
  // Check the fixed case forever and the rolling case while it uses those statements.
  const diluted = (price:number) => 92966685 + 1569176 * Math.max(0, 1-24.73/price);
  expect(diluted(35.73)).toBeCloseTo(93449778.6467954,6);
  expect(diluted(37.02)).toBeCloseTo(93487624.30415991,6);
  const {figures,quote} = (await loadSavedPeers()).peers.ACHC;
  const p = savedMultiples("ACHC")!;
  expect(quote?.price).toBe(p.price);
  if (figures.period === "LTM Sep 2026") expect(figures.dilutedShares).toBeCloseTo(diluted(p.price!),6);
  expect(p.dilutedShares).toBe(figures.dilutedShares);
  checkMultiples(p);
  for (const bad of [{ebitda:p.ebitda! / 1e6},{price:p.price!+1},{dilutedShares:p.dilutedShares!*2}])
    expect(()=>checkMultiples({...p,...bad})).toThrow();
  for (const bad of [{price:0},{asOf:"2025-11-15"},{currency:"GBP"},{ticker:"XYZ"},{yearHigh:null}])
    expect(()=>checkQuote({...quote!,...bad},"ACHC",quote!.asOf)).toThrow();
});
