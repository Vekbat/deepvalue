import { NextResponse } from "next/server";
import { takeAllowance, visitorOf } from "@/ai/allowance";
import { aiConfigured, type AiFailureKind } from "@/ai/client";
import { MemoRequestSchema } from "@/ai/memo";
import { writeMemo } from "@/ai/writeMemo";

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

/** Writes a valuation memo from facts the app computed. The key stays on the server. */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send the company and its facts as JSON." }, { status: 400 });
  }
  const parsed = MemoRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "The request is missing the company, the date or the facts, or one of them is not in the form expected." }, { status: 400 });
  }

  const allowance = aiConfigured() ? takeAllowance("other", visitorOf(request)) : { ok: true as const };
  if (!allowance.ok) return NextResponse.json({ error: allowance.message, kind: "rate-limited" }, { status: 429 });

  const result = await writeMemo(parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.message, kind: result.kind }, { status: STATUS[result.kind] });
  return NextResponse.json(result.value);
}
