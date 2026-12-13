import { NextResponse } from "next/server";
import { AI_LABEL } from "@/ai/modelName";
import { z } from "zod";
import { aiConfigured, askStructured } from "@/ai/client";
import { takeAllowance, visitorOf } from "@/ai/allowance";
import { baskets, PlanSchema, validatePlan } from "@/ai/researchPlan";
import { SAVED_TICKERS } from "@/data/universe";
import { readJson } from "../../bodyLimit";

const enabled = () => process.env.DEEPVALUE_RESEARCH_AI === "on" && aiConfigured();
const universe = new Set(SAVED_TICKERS);
const requestSchema = z.strictObject({ question: z.string().trim().min(5).max(600), confirmPaid: z.literal(true) });

export function GET() {
  return Response.json({ enabled: enabled(), model: enabled() ? AI_LABEL : null });
}

// Only the analyst's explicit question reaches the provider. Generated
// content is confined to a typed proposal. It never executes a tool.
export async function POST(request: Request) {
  if (!enabled()) return Response.json({ error: "Live research planning is disabled." }, { status: 503 });
  const origin = request.headers.get("origin");
  if (origin !== new URL(request.url).origin || !request.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: "Use the research desk to request a proposal." }, { status: 403 });
  const body = await readJson(request, 4096);
  if (body instanceof NextResponse) return body;
  const parsed = requestSchema.safeParse(body?.body);
  if (!parsed.success)
    return Response.json({ error: "Provide a question and authorize the request." }, { status: 400 });
  const allowed = takeAllowance("other", visitorOf(request));
  if (!allowed.ok) return Response.json({ error: allowed.message }, { status: 429 });
  const result = await askStructured({
    schema: PlanSchema,
    effort: "low",
    maxTokens: 512,
    system: [
      "Translate the research request into a proposed list of tools. Do not calculate or generate claims.",
      "Use one to four distinct ticker symbols. If unsupported, leave symbols empty. Use annual unless quarterly is requested.",
      "Select history for statements, peers for multiples, filings for filing search and commentary, transactions for announced deals.",
      "Set industry only for transactions. Omit transactions when the sector is unsupported. Do not repeat tools.",
      "Available thematic examples " + JSON.stringify(baskets),
    ].join("\n"),
    user: parsed.data.question,
    signal: request.signal,
  });
  if (!result.ok)
    return Response.json({ error: result.message }, { status: result.kind === "rate-limited" ? 429 : 502 });
  const plan = validatePlan(result.value, universe);
  if (!plan)
    return Response.json(
      { error: "The proposed scope could not be verified against saved coverage. Choose tickers directly." },
      { status: 422 },
    );
  return Response.json({ plan, model: AI_LABEL }, { headers: { "Cache-Control": "no-store" } });
}
