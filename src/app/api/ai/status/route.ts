import { NextResponse } from "next/server";
import { aiConfigured, modelInUse } from "@/ai/client";

/** Whether this copy of the app can call Claude. Says nothing about the key itself. */
export function GET() {
  const configured = aiConfigured();
  return NextResponse.json({ configured, model: configured ? modelInUse() : null });
}
