"use client";

import dynamic from "next/dynamic";
import type { CompanyLoadResult } from "@/workspace/load";

// Keep server rendering, but download only the model family in use.
const Operating = dynamic(() => import("./Workspace").then((module) => module.Workspace));
const Specialist = dynamic(() => import("./KindWorkspace").then((module) => module.KindWorkspace));

export function CompanyWorkspace({ result, initialView }: { result: Extract<CompanyLoadResult, { ok: true }>; initialView: string }) {
  return result.kind === "operating"
    ? <Operating data={result.data} initialView={initialView} />
    : <Specialist data={result.data} initialView={initialView} />;
}
