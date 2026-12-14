import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { freshness } from "@/data/reference/exchangeCalendar";
import { MarketManifest, MarketStatus } from "@/data/marketStatus";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  try {
    const data = MarketManifest.parse(JSON.parse(await readFile(join(process.cwd(),".generated","market.json"),"utf8")));
    return Response.json(MarketStatus.parse({
      ...data, ...freshness(data.date,new Date()), revision: process.env.VERCEL_GIT_COMMIT_SHA || null,
    }), { headers });
  } catch {
    return Response.json({error:"Market status unavailable"},{status:503,headers});
  }
}
