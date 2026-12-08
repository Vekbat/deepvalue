import { NextResponse } from "next/server";
import { limitsFor } from "@/ai/allowance";
import { aiConfigured, modelInUse } from "@/ai/client";

/** Whether this copy of the app can call Claude. Says nothing about the key itself. */
export function GET() {
  const configured = aiConfigured();
  // The daily limits a visitor has, when this copy sets them, so the page can say so before anything is sent.
  return NextResponse.json({ configured, model: configured ? modelInUse() : null, reportsPerVisitor: configured ? (limitsFor("report")?.perVisitor ?? null) : null });
}
