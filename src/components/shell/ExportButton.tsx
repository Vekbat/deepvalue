"use client";

import { companySources } from "@/export/market";
import { carriedFrom } from "@/data/universe/filingHolds";
import { Download } from "lucide-react";
import { useState } from "react";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";

type Status = "idle" | "working" | "failed";

const LABEL: Record<Status, string> = {
  idle: "Export to Excel",
  working: "Preparing the workbook",
  failed: "Export failed. Try again",
};

/**
 * Downloads the open company as one Excel workbook: the assumptions, a DCF that
 * recalculates, the buyout and the statements. The spreadsheet code is loaded
 * only when the button is pressed.
 */
export function ExportButton() {
  const { company, quote, defaults, results, lens, notes, fieldNotes, referenceNotes, sources, subject, comps, precedents } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const [status, setStatus] = useState<Status>("idle");

  const run = async (): Promise<void> => {
    if (status === "working") return;
    setStatus("working");
    try {
      // Freeze the rendered assumptions and results together before loading the exporter.
      const input = {
        appName: "DeepValue",
        company,
        quote,
        inputs,
        defaults,
        results,
        lens,
        subject,
        comps,
        precedents,
        notes,
        fieldNotes,
        referenceNotes,
        generatedOn: new Date().toISOString().slice(0, 10),
        savedData: sources.demoFinancials,
        marketSources: companySources(sources, company, quote, comps.peers, carriedFrom(lens?.filingHold)?.asOf),
      };
      const [{ buildWorkbook, workbookFileName }, { writeWorkbook }] = await Promise.all([import("@/export/build"), import("@/export/excel")]);
      const bytes = await writeWorkbook(buildWorkbook(input));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = workbookFileName(input);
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
