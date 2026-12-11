"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { useInsurer } from "./useInsurer";

type Status = "idle" | "working" | "failed";

const LABEL: Record<Status, string> = {
  idle: "Export to Excel",
  working: "Preparing the workbook",
  failed: "Export failed. Try again",
};

/**
 * Downloads the open insurer as one Excel workbook: the excess return as live formulas checked against the app, the
 * underwriting and capital, the peers, the insurer lines, the statements and the notes. The spreadsheet code loads
 * only when pressed.
 */
export function InsurerExportButton() {
  const { company, quote, results, context, notes, sources } = useInsurer();
  const [status, setStatus] = useState<Status>("idle");

  const run = async (): Promise<void> => {
    if (status === "working") return;
    setStatus("working");
    try {
      const [{ buildInsurerWorkbook, insurerWorkbookFileName }, { writeWorkbook }] = await Promise.all([import("@/export/kinds/insurer"), import("@/export/excel")]);
      const input = {
        company,
        quote,
        results,
        peerFigures: context.reference.peerFigures,
        notes,
        savedData: sources.demoFinancials,
        generatedOn: new Date().toISOString().slice(0, 10),
      };
      const bytes = await writeWorkbook(buildInsurerWorkbook(input));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = insurerWorkbookFileName(input);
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
