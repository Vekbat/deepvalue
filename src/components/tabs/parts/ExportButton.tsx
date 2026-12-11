"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { kindTabs } from "@/workspace/kinds";
import { useParts } from "./useParts";

type Status = "idle" | "working" | "failed";

const LABEL: Record<Status, string> = {
  idle: "Export to Excel",
  working: "Preparing the workbook",
  failed: "Export failed. Try again",
};

/**
 * Downloads the open company as one Excel workbook: the sum of the parts as live formulas checked against the app, the
 * segments, the comps, the fee business LBO or the holdings, the statements and the notes. The spreadsheet code loads
 * only when pressed.
 */
export function PartsExportButton() {
  const { kind, company, quote, results, context, notes, sources } = useParts();
  const [status, setStatus] = useState<Status>("idle");

  const run = async (): Promise<void> => {
    if (status === "working") return;
    setStatus("working");
    try {
      const [{ buildPartsWorkbook, partsWorkbookFileName }, { writeWorkbook }] = await Promise.all([import("@/export/kinds/parts"), import("@/export/excel")]);
      const input = {
        company,
        quote,
        results,
        peerFigures: context.reference.peerFigures,
        benchmarks: context.reference.benchmarks,
        notes,
        savedData: sources.demoFinancials,
        tabs: kindTabs(kind, context),
        generatedOn: new Date().toISOString().slice(0, 10),
      };
      const bytes = await writeWorkbook(buildPartsWorkbook(input));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = partsWorkbookFileName(input);
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatus("idle");
    } catch (error) {
      console.error("[export]", error instanceof Error ? error.message : error);
      setStatus("failed");
    }
  };

  return (
    <button
      type="button"
      onClick={run}
      aria-busy={status === "working"}
      className="flex h-8 w-full items-center gap-2 rounded-control px-2 text-left text-shell-ink-2 hover:bg-shell-raised hover:text-shell-ink aria-busy:cursor-progress"
    >
      <Download aria-hidden size={15} strokeWidth={1.75} />
      <span aria-live="polite">{LABEL[status]}</span>
    </button>
  );
}
