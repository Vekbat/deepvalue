"use client";

import { Redo2, RotateCcw, Undo2 } from "lucide-react";
import { useEffect } from "react";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { VALUATION_CASES, type ValuationCase } from "@/engines/shared/defaults";
import { perShare } from "@/workspace/format";

const CASE_LABEL: Record<ValuationCase, string> = { downside: "Downside", base: "Base", upside: "Upside" };

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Where the price sits in its 52-week range, drawn as a rule with a tick. */
function RangeBar({ low, high, price }: { low: number; high: number; price: number }) {
  const position = high > low ? Math.min(Math.max((price - low) / (high - low), 0), 1) : 0.5;
  return (
    <div className="flex items-center gap-2 text-note text-shell-ink-2">
      <span className="figures">{perShare(low)}</span>
      <span
        role="img"
        aria-label={`52-week range ${perShare(low)} to ${perShare(high)}; the price is ${Math.round(position * 100)}% of the way up`}
        className="relative block h-3 w-24"
      >
        <span className="absolute inset-x-0 top-1/2 h-px bg-shell-ink-2" />
        <span className="absolute top-0 h-3 w-0.5 -translate-x-1/2 bg-shell-ink" style={{ left: `${position * 100}%` }} />
      </span>
      <span className="figures">{perShare(high)}</span>
    </div>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid size-8 place-items-center rounded-control text-shell-ink-2 hover:bg-shell-raised hover:text-shell-ink disabled:pointer-events-none disabled:opacity-35"
    >
      {children}
    </button>
  );
}

/** The company in view, its price, the case being shown, and undo. */
export function CompanyBar() {
  const { company, quote, store } = useWorkspace();
  const activeCase = useWorkspaceState((state) => state.inputs.activeCase);
  const canUndo = useWorkspaceState((state) => state.past.length > 0);
  const canRedo = useWorkspaceState((state) => state.future.length > 0);
  const isDefault = useWorkspaceState((state) => state.inputs === state.defaults || state.past.length === 0);
  const { identity } = company;

  // Undo and redo on the usual keys, except while typing into a field (which has its own undo).
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      if (event.shiftKey) store.getState().redo();
      else store.getState().undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  return (
    <header className="on-shell flex min-h-16 shrink-0 flex-wrap items-center gap-x-6 gap-y-1.5 bg-shell px-6 py-2 text-shell-ink max-[760px]:px-4">
      <div className="min-w-0">
        <h1 className="truncate text-[1.25rem] leading-tight font-semibold">{identity.name}</h1>
        <p className="truncate text-note text-shell-ink-2">
          {identity.ticker}
          {identity.exchange ? ` · ${identity.exchange}` : ""}
          {identity.sicDescription ? ` · ${identity.sicDescription}` : ""}
        </p>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-2">
        {quote ? (
          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className="figures text-lead leading-tight font-semibold">{perShare(quote.price)}</p>
              <p className="text-note text-shell-ink-2">{dateFormat.format(new Date(`${quote.asOf}T00:00:00Z`))}</p>
            </div>
            {quote.yearLow !== null && quote.yearHigh !== null && (
              <RangeBar low={quote.yearLow} high={quote.yearHigh} price={quote.price} />
            )}
          </div>
        ) : (
          <p className="text-note text-shell-ink-2 max-[760px]:hidden">No share price available</p>
        )}

        <div role="radiogroup" aria-label="Case" className="flex rounded-control border border-shell-rule p-0.5">
          {VALUATION_CASES.map((valuationCase) => {
            const checked = valuationCase === activeCase;
            return (
              <button
                key={valuationCase}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => store.getState().setCase(valuationCase)}
                className={`h-7 rounded-[1px] px-2.5 ${
                  checked ? "bg-shell-ink font-semibold text-shell" : "text-shell-ink-2 hover:text-shell-ink"
                }`}
              >
                {CASE_LABEL[valuationCase]}
              </button>
            );
          })}
        </div>

        <div className="flex items-center">
          <IconButton label="Undo (⌘Z)" onClick={() => store.getState().undo()} disabled={!canUndo}>
            <Undo2 aria-hidden size={16} strokeWidth={1.75} />
          </IconButton>
          <IconButton label="Redo (⇧⌘Z)" onClick={() => store.getState().redo()} disabled={!canRedo}>
            <Redo2 aria-hidden size={16} strokeWidth={1.75} />
          </IconButton>
          <IconButton label="Reset every assumption to its starting value" onClick={() => store.getState().reset()} disabled={isDefault}>
            <RotateCcw aria-hidden size={15} strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>
    </header>
  );
}
