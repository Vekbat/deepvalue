import { NextResponse } from "next/server";
import { AI_LABEL } from "@/ai/modelName";
import { limitsFor } from "@/ai/allowance";
import { aiConfigured } from "@/ai/client";

/** Expose availability without revealing server configuration. */
export function GET() {
  const configured = aiConfigured();
  // The daily limits a visitor has, when this copy sets them, so the page can say so before anything is sent.
  return NextResponse.json({ configured, model: configured ? AI_LABEL : null, reportsPerVisitor: configured ? (limitsFor("report")?.perVisitor ?? null) : null });
}
