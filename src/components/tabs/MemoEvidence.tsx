"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { memoCitations, type MemoSegment } from "@/ai/memoText";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import type { KindMemoFact } from "@/workspace/kinds/types";

interface Props {
  segments: MemoSegment[];
  facts: KindMemoFact[];
  children: ReactNode;
  comparison?: boolean;
}

/** Keep the complete evidence in the server-rendered document for audits.
 * Only the selected panel takes space or participates in keyboard navigation. */
export function MemoEvidence({ segments, facts, comparison, children }: Props) {
  const { store } = useShell();
  const selected = useSelection(s => s.selected?.id);
  const [open, setOpen] = useState<"cited" | "all" | null>(null);
  const citations = memoCitations(segments);
  const controls = [
    { key: "cited", label: "Cited figures", count: citations.length },
    { key: "all", label: comparison ? "Compare model inputs" : "Full model evidence" },
  ] as const;
  return (
    <div className="mt-6 max-w-[60rem] border-y border-rule" data-memo-evidence>
      <div className="flex flex-wrap gap-x-5">
        {controls.map(item => (
          <button
            key={item.key}
            type="button"
            aria-expanded={open === item.key}
            aria-controls={"memo-evidence-" + item.key}
            className="flex min-h-11 items-center gap-1.5 font-semibold text-ink-2 hover:text-ink aria-expanded:text-claret"
            onClick={() => setOpen(open === item.key ? null : item.key)}
          >
            {item.label}
            {"count" in item && <span className="figures font-normal">({item.count})</span>}
            <ChevronDown size={14} aria-hidden className={open === item.key ? "rotate-180" : ""} />
          </button>
        ))}
      </div>
      <div id="memo-evidence-cited" hidden={open !== "cited"}>
        {open === "cited" && (
          <div className="pb-2">
            {!citations.length && <p className="pb-2 text-ink-2">No figures in this memo match the current model.</p>}
            {citations.map(({ fact, amount }, index) => {
              const entry = facts[fact]!;
              const id = "citation/" + index;
              return (
                <button
                  type="button"
                  key={id}
                  data-cell-id={id}
                  aria-pressed={selected === id}
                  className="flex min-h-11 w-full items-center justify-between gap-4 border-t border-rule py-2 text-left hover:bg-panel aria-pressed:bg-claret-tint"
                  onClick={() => store.getState().select({
                    id, label: entry.label, period: "As stated in the memo", display: amount,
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
      <div id="memo-evidence-all" hidden={open !== "all"} className="py-3">{children}</div>
    </div>
  );
}
