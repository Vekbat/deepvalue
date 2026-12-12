import { NextResponse } from "next/server";
import { z } from "zod";
import { attribution, type Stress } from "@/terminal/attributionEngine";
import { snapshot } from "@/terminal/data";
import { isSavedTicker } from "@/data/universe";
import { readJson } from "../../bodyLimit";

const bps = z.number().min(-5000).max(5000);
const stressSchema = z.strictObject({
  capex: bps,
  workingCapital: bps,
  wacc: bps,
  growth: bps,
  exit: z.number().min(-100).max(100),
  debt: z.number().min(-1e7).max(1e7),
  shares: z.number().gt(-100).max(1000),
});

async function read(request: Request, stress?: Stress) {
  const query = new URL(request.url).searchParams;
  const ticker = query.get("ticker")?.trim().toUpperCase();
  if (!ticker || !isSavedTicker(ticker)) return Response.json({ error: "Choose a covered ticker." }, { status: 400 });
  const { key } = await snapshot();
  if (query.get("snapshot") !== key)
    return Response.json({ error: "Snapshot changed. Reload this page." }, { status: 409 });
  const data = await attribution(ticker, stress);
  if (!data || (!data.upside && !data.downside))
    return Response.json(
      {
        error: stress
          ? "No valid DCF for these inputs. Check capex, WACC and terminal assumptions."
          : "No supported DCF attribution.",
      },
      { status: 422 },
    );
  return Response.json({ ...data, key }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = (request: Request) => read(request);
export async function POST(request: Request) {
  const body = await readJson(request, 2048);
  if (body instanceof NextResponse) return body;
  const stress = stressSchema.safeParse(body?.body);
  if (!stress.success)
    return Response.json({ error: "Provide finite shocks within the permitted ranges." }, { status: 400 });
  return read(request, stress.data);
}
