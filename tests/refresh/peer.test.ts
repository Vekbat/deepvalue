import { afterEach, expect, it, vi } from "vitest";
import { fetchPeer, guardSnapshot, peerReply } from "@/data/marketStatus";

const id = "8".repeat(64);
const market = { schema:1,id,key:id.slice(0,16),date:"2026-12-18",treasury:"2026-12-18",membership:"2026-12-17",
  betaWeek:"2026-12-14",companies:2,outsidePeers:1,reviewed:0,local:2,pointInTime:false };

afterEach(()=>{ vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it("pins peer requests even when a correction has the same observed date", async()=>{
  vi.stubEnv("NEXT_PUBLIC_MARKET_MANIFEST", JSON.stringify(market));
  const fake = vi.fn(async (path:string)=>guardSnapshot(new Request("http://localhost"+path)) ?? peerReply({ ticker:"JPM" }));
  vi.stubGlobal("fetch",fake);
  const {signal}=new AbortController();
  const match=await fetchPeer("/api/kind-peer/JPM?kind=bank",id,signal);
  expect(await match.json()).toEqual({peer:{ticker:"JPM"}});
  expect(match.headers.get("cache-control")).toBe("no-store");
  expect(fake).toHaveBeenCalledWith("/api/kind-peer/JPM?kind=bank&snapshot="+id, {signal});
  expect((await fetchPeer("/api/peer/ACHC","9".repeat(64))).status).toBe(409);
  expect((await fetchPeer("/api/peer/ACHC")).status).toBe(200);
  vi.stubGlobal("fetch",async()=>Response.json({peer:{price:42}}));
  expect((await fetchPeer("/api/peer/ACHC",id)).status).toBe(409);
});
