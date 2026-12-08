import { NextResponse } from "next/server";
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
  let text: unknown;
  try {
    text = ((await request.json()) as { text?: unknown }).text;
  } catch {
    return NextResponse.json({ error: "Send the text as JSON: { \"text\": \"…\" }." }, { status: 400 });
  }
  if (typeof text !== "string") {
    return NextResponse.json({ error: "Send the text as JSON: { \"text\": \"…\" }." }, { status: 400 });
  }

  const allowance = aiConfigured() ? takeAllowance("other", visitorOf(request)) : { ok: true as const };
  if (!allowance.ok) return NextResponse.json({ error: allowance.message, kind: "rate-limited" }, { status: 429 });

  const result = await extractDeal(text);
  if (!result.ok) return NextResponse.json({ error: result.message, kind: result.kind }, { status: STATUS[result.kind] });
  return NextResponse.json(result.value);
}
