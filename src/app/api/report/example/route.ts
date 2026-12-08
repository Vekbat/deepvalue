import { NextResponse } from "next/server";
import { savedReport } from "@/ai/saved";
import { openReport } from "@/workspace/report";

/** A saved reading of a real annual report, built into a workspace the same way an upload is. No key needed. */
export async function GET() {
  const saved = savedReport();
  if (!saved) return NextResponse.json({ error: "No saved example has been captured on this copy of the app." }, { status: 404 });
  const opened = await openReport(saved.checked, saved.report, `${saved.savedOn}T00:00:00.000Z`);
  return NextResponse.json({ ...opened, fromCache: true, savedOn: saved.savedOn, url: saved.url });
}
