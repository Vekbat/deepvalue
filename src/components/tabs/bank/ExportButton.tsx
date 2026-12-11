"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { peerChangesFor, useBank } from "./useBank";

type Status = "idle" | "working" | "failed";

const LABEL: Record<Status, string> = {
  idle: "Export to Excel",
  working: "Preparing the workbook",
  failed: "Export failed. Try again",
};

/**
 * Downloads the open bank as one Excel workbook: the excess return as live formulas, the capital and the credit
 * stress, the peers, the deals, the bank lines and the statements. The spreadsheet code loads only when pressed.
 */
export function BankExportButton() {
  const { company, quote, results, context } = useBank();
  const [status, setStatus] = useState<Status>("idle");

  const run = async (): Promise<void> => {
    if (status === "working") return;
    setStatus("working");
    try {
      const [{ buildBankWorkbook, bankWorkbookFileName }, { writeWorkbook }] = await Promise.all([import("@/export/kinds/bank"), import("@/export/excel")]);
      const input = {
        company,
        quote,
        results,
        peers: { starting: context.reference.peerFigures, ...peerChangesFor(company.identity.ticker) },
        deals: context.deals,
        generatedOn: new Date().toISOString().slice(0, 10),
      };
      const bytes = await writeWorkbook(buildBankWorkbook(input));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = bankWorkbookFileName(input);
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
