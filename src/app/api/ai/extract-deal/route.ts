import { NextResponse } from "next/server";
import { AI_LABEL } from "@/ai/modelName";
import { readJson } from "../../bodyLimit";
import { takeAllowance, visitorOf } from "@/ai/allowance";
import { aiConfigured, type AiFailureKind } from "@/ai/client";
import { extractDeal } from "@/ai/extractDeal";

const STATUS: Record<AiFailureKind, number> = {
  "not-configured": 503,
  refused: 422,
  truncated: 422,
  invalid: 400,
  auth: 502,
  "rate-limited": 429,
  unreachable: 502,
  error: 502,
};

/** Reads the terms of a deal out of pasted announcement text. The key stays on the server. */
export async function POST(request: Request) {
  const read = await readJson(request, 2 * 1024 * 1024);
  if (read instanceof NextResponse) return read;
  const text = (read?.body as { text?: unknown } | null | undefined)?.text;
  if (typeof text !== "string") {
    return NextResponse.json({ error: "Send the text as JSON: { \"text\": \"…\" }." }, { status: 400 });
  }

  // Only charge for a live request after validation and cache lookup.
  const result = await extractDeal(text, () => (aiConfigured() ? takeAllowance("other", visitorOf(request)) : { ok: true as const }));
  if (!result.ok) return NextResponse.json({ error: result.message, kind: result.kind }, { status: STATUS[result.kind] });
  return NextResponse.json({ ...result.value, model: AI_LABEL });
}
