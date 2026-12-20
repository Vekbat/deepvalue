"use client";

import { Redo2, RotateCcw, Undo2 } from "lucide-react";
import { useEffect } from "react";
import { useKindState, useKindWorkspace } from "@/components/workspace/KindProvider";
import { MarketDate } from "@/components/ui/MarketDate";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { atKindDefaults } from "@/workspace/kinds/store";
import { industryName, perShare } from "@/workspace/format";
import { dateFormat, IconButton, RangeBar } from "./CompanyBar";
import { carriedStamp, holdTitle } from "@/data/universe/filingHolds";

/** The company in view, its price, the method it is valued on, and undo: the operating bar without the cases. */
/** "Net asset value" → "net asset value", but "EV/EBITDA against peers" and "P/E against peers" keep their capitals. */
const lowerFirst = (text: string): string => (/^[A-Z][a-z]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

export function KindCompanyBar() {
  const { company, quote, sources, store, spec, coverage, results, filingHold } = useKindWorkspace();
  const unsaved = useKindState(state => state.session === "failed");
  const canUndo = useKindState((state) => state.past.length > 0);
  const canRedo = useKindState((state) => state.future.length > 0);
  const isDefault = useKindState((state) => state.past.length === 0 || atKindDefaults(state));
  const { identity } = company;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z" || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (event.shiftKey) store.getState().redo();
      else store.getState().undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  return (
    <header className="on-shell flex min-h-16 shrink-0 flex-wrap items-center gap-x-6 gap-y-1.5 border-b border-shell-rule bg-shell px-6 py-2 text-shell-ink max-[47.5rem]:grid max-[47.5rem]:min-h-0 max-[47.5rem]:grid-cols-[minmax(0,1fr)_auto] max-[47.5rem]:gap-x-3 max-[47.5rem]:gap-y-1 max-[47.5rem]:px-4 max-[47.5rem]:pt-1 max-[47.5rem]:pb-2.5">
      <div className="min-w-0 flex-[1_1_12rem] max-[47.5rem]:contents">
        <h1 className="flex min-w-0 items-center gap-2.5 text-head leading-tight font-semibold max-[47.5rem]:col-start-1 max-[47.5rem]:row-start-1 max-[47.5rem]:gap-2 max-[47.5rem]:text-lead">
          {identity.cik && <CompanyLogo ticker={identity.ticker} name={identity.name} className="size-7 max-[47.5rem]:size-5" />}
          <span className="truncate">{identity.name}</span>
        </h1>
        <p className="truncate text-note text-shell-ink-2 max-[47.5rem]:hidden">
          {identity.ticker}
          {identity.exchange ? ` · ${identity.exchange}` : ""}
          {identity.sicDescription ? ` · ${industryName(identity.sicDescription)}` : ""}
        </p>
        <p className="text-note leading-snug text-shell-ink-2 max-[47.5rem]:hidden">
          {filingHold ? (
            <span className="font-semibold text-shell-ink" data-hold-title={filingHold.ticker}>{holdTitle(filingHold)}</span>
          ) : (
            <><span className="font-semibold text-shell-ink">Valued on:</span> {lowerFirst(spec.headline(results).method)}</>
          )}
          {coverage?.state === "covered-with-review" && coverage.review ? <span className="sr-only">. Under review: {coverage.review}</span> : null}
        </p>
      </div>

      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-5 gap-y-2 max-[73.75rem]:ml-0 max-[73.75rem]:basis-full max-[73.75rem]:justify-between max-[47.5rem]:contents">
        <div className="flex min-w-0 items-center gap-x-4 max-[47.5rem]:col-start-1 max-[47.5rem]:row-start-2 max-[47.5rem]:gap-x-2.5">
          <span className="hidden text-note text-shell-ink-2 max-[47.5rem]:inline">{identity.ticker}</span>
          {quote ? (
            <>
              <div className="text-right max-[47.5rem]:flex max-[47.5rem]:items-baseline max-[47.5rem]:gap-2">
                <p className="figures text-lead leading-tight font-semibold">{perShare(quote.price)}</p>
                <div className="text-note text-shell-ink-2">{sources.demoPrices && !quote.manual ? <MarketDate date={quote.asOf} compact unsaved={unsaved} carried={carriedStamp(filingHold)} /> : dateFormat.format(new Date(`${quote.asOf}T00:00:00Z`))}</div>
              </div>
              {quote.yearLow !== null && quote.yearHigh !== null && (
                <div className="max-[56rem]:hidden">
                  <RangeBar low={quote.yearLow} high={quote.yearHigh} price={quote.price} />
                </div>
              )}
            </>
          ) : (
            <p className="text-note text-shell-ink-2">No price available</p>
          )}
        </div>
        <div className="flex items-center max-[47.5rem]:col-start-2 max-[47.5rem]:row-start-1 max-[47.5rem]:justify-self-end">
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
