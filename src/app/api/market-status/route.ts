import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { freshness } from "@/data/reference/exchangeCalendar";
import { CARRIED_LIST, CARRIED_LISTED, MarketManifest, MarketStatus } from "@/data/marketStatus";
import { carriedIssuers } from "@/data/universe/filingHolds";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  try {
    const data = MarketManifest.parse(JSON.parse(await readFile(join(process.cwd(),".generated","market.json"),"utf8")));
    // The release is current while some companies in it are not: each carried issuer, with the date its values are from.
    const carried = carriedIssuers();
    return Response.json(MarketStatus.parse({
      ...data, ...freshness(data.date,new Date()), revision: process.env.VERCEL_GIT_COMMIT_SHA || null,
      carried: { count: carried.length, issuers: carried.slice(0, CARRIED_LISTED).map(({ ticker, asOf, since }) => ({ ticker, asOf, since })),
        list: CARRIED_LIST },
    }), { headers });
  } catch {
    return Response.json({error:"Market status unavailable"},{status:503,headers});
  }
}
