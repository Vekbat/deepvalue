"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { memoCitations, type MemoSegment } from "@/ai/memoText";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { closePeriod } from "@/workspace/datedMemo";
import type { KindMemoFact } from "@/workspace/kinds/types";

interface Props {
  segments: MemoSegment[];
  /** A slot memo's figures also carry the period each covers. */
  facts: (KindMemoFact & { period?: string })[];
  children: ReactNode;
  comparison?: boolean;
  /**
   * A dated memo's evidence, beneath the live brief's on the same page: its own ids and cells, its stored evidence
   * named with its close, and each figure selected as of that close (DatedMemo.tsx).
   */
  dated?: { close: string; asOf: string };
}

/** Keep the complete evidence in the server-rendered document for audits.
 * Only the selected panel takes space or participates in keyboard navigation. */
export function MemoEvidence({ segments, facts, comparison, dated, children }: Props) {
  const { store } = useShell();
  const selected = useSelection(s => s.selected?.id);
  const [open, setOpen] = useState<"cited" | "all" | null>(null);
  const citations = memoCitations(segments);
  const controls = [
    { key: "cited", label: "Cited figures", count: citations.length },
    { key: "all", label: dated ? "Stored evidence · " + dated.close : comparison ? "Compare model inputs" : "Full model evidence" },
  ] as const;
  const prefix = dated ? "dated-memo-evidence-" : "memo-evidence-";
  return (
    <div className="mt-6 max-w-[60rem] border-y border-rule" {...(dated ? { "data-dated-memo-evidence": "" } : { "data-memo-evidence": "" })}>
      <div className="flex flex-wrap gap-x-5">
        {controls.map(item => (
          <button
            key={item.key}
            type="button"
            aria-expanded={open === item.key}
            aria-controls={prefix + item.key}
            className="flex min-h-11 items-center gap-1.5 font-semibold text-ink-2 hover:text-ink aria-expanded:text-claret"
            onClick={() => setOpen(open === item.key ? null : item.key)}
          >
            {item.label}
            {"count" in item && <span className="figures font-normal">({item.count})</span>}
            <ChevronDown size={14} aria-hidden className={open === item.key ? "rotate-180" : ""} />
          </button>
        ))}
      </div>
      <div id={prefix + "cited"} hidden={open !== "cited"}>
        {open === "cited" && (
          <div className="pb-2">
            {!citations.length && <p className="pb-2 text-ink-2">{dated ? "This memo states no figures." : "No figures in this memo match the current model."}</p>}
            {citations.map(({ fact, amount }, index) => {
              const entry = facts[fact]!;
              const id = (dated ? "dated-citation/" : "citation/") + index;
              return (
                <button
                  type="button"
                  key={id}
                  data-cell-id={id}
                  aria-pressed={selected === id}
                  className="flex min-h-11 w-full items-center justify-between gap-4 border-t border-rule py-2 text-left hover:bg-panel aria-pressed:bg-claret-tint"
                  onClick={() => store.getState().select({
                    id, label: entry.label, period: dated ? closePeriod(entry.label, dated.asOf) : entry.period ?? "As stated in the memo", display: amount,
                    source: entry.source ?? { kind: "entry", note: entry.value },
                  })}
                >
                  <span className="[overflow-wrap:anywhere]">{entry.label}</span>
                  <span className="figures shrink-0 font-semibold text-claret">{amount}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div id={prefix + "all"} hidden={open !== "all"} className="py-3">{children}</div>
    </div>
  );
}
