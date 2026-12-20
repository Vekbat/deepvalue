import { NextResponse } from "next/server";
import { AI_LABEL } from "@/ai/modelName";
import { readJson } from "../../bodyLimit";
import { takeAllowance, visitorOf } from "@/ai/allowance";
import { aiConfigured, type AiFailureKind } from "@/ai/client";
import { MemoRequestSchema } from "@/ai/memo";
import { writeMemo } from "@/ai/writeMemo";
import { carriedFrom, filingHold, heldFor, holdTitle } from "@/data/universe/filingHolds";
import { workspaceSymbol } from "@/data/universe/symbols";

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
  const read = await readJson(request, 512 * 1024);
  if (read instanceof NextResponse) return read;
  if (!read) return NextResponse.json({ error: "Send the company and its facts as JSON." }, { status: 400 });
  const body = read.body;
  const parsed = MemoRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "The request is missing the company, the date or the facts, or one of them is not in the form expected." }, { status: 400 });
  }

  // An issuer held for an unresolved SEC filing, or contained by a failed weekly check (plan P4), publishes no valuation,
  // so no memo is written about one, whatever the client sends, under any of its listed symbols: NWS is NWSA, GOOG is
  // GOOGL, FOX is FOXA and BRK.B is BRK-B.
  const hold = filingHold(workspaceSymbol(parsed.data.ticker));
  if (hold) {
    // A carried issuer (scripts/refresh/carried.ts) shows its last good release's values, flagged; no memo is written from them.
    return NextResponse.json({ error: carriedFrom(hold)
      ? `This company is not updated this week (${holdTitle(hold).replace(/^Not updated (?:this week|for \d+ weeks): /, "")}), so no memo is written for it.`
      : `This company's valuation is withheld pending ${heldFor(hold)}, so no memo is written for it.`, kind: "withheld" }, { status: 409 });
  }

  // Charged in the writer, after its cache: a memo already written for the same facts costs none of the allowance.
  const result = await writeMemo(parsed.data, () => (aiConfigured() ? takeAllowance("other", visitorOf(request)) : { ok: true as const }));
  if (!result.ok) return NextResponse.json({ error: result.message, kind: result.kind }, { status: STATUS[result.kind] });
  return NextResponse.json({ ...result.value, model: AI_LABEL });
}
