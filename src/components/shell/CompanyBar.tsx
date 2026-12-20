"use client";

import { useStore } from "zustand";
import { MarketDate } from "@/components/ui/MarketDate";
import { carriedStamp } from "@/data/universe/filingHolds";
import { Redo2, RotateCcw, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { VALUATION_CASES, type ValuationCase } from "@/engines/shared/defaults";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { radioKeys } from "@/components/ui/radioKeys";
import { useCoverage } from "./Coverage";
import { industryName, money, perShare } from "@/workspace/format";
import { atStartingValues, setSharePrice } from "@/workspace/store";

const CASE_LABEL: Record<ValuationCase, string> = { downside: "Downside", base: "Base", upside: "Upside" };

export const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Where the price sits in its 52-week range, drawn as a rule with a tick. */
export function RangeBar({ low, high, price }: { low: number; high: number; price: number }) {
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

export function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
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

/**
 * A share price typed by the analyst, for a company no market data source has a
 * price for. It is an input like any other: underlined with dots, undone with undo.
 */
function PriceEntry() {
  const { store, company } = useWorkspace();
  const typed = useWorkspaceState((state) => state.inputs.sharePrice);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const commit = (): void => {
    if (draft === null) return;
    const text = draft.trim().replace(/^[A-Z]{1,3}(?=[$\s\d.])/i, "").replace(/[$£€¥₹₩,\s]/g, "");
    if (text === "") {
      store.getState().edit((current) => setSharePrice(current, null));
    } else {
      const value = Number(text);
      if (!/^\d*\.?\d+$/.test(text) || !(value > 0) || value > 1_000_000) {
        setInvalid(true);
        return;
      }
      store.getState().edit((current) => setSharePrice(current, value));
    }
    setDraft(null);
    setInvalid(false);
  };

  return (
    <label className="flex items-baseline gap-2 whitespace-nowrap">
      <span className="text-note text-shell-ink-2 max-[47.5rem]:hidden">
        {typed === null ? "Enter a share price" : "Share price, entered"}
      </span>
      <span className="hidden text-note text-shell-ink-2 max-[47.5rem]:inline">{typed === null ? "Enter a price" : "Price entered"}</span>
      <span className="figures flex items-baseline text-lead leading-tight font-semibold">
        {money()}
        <input
          inputMode="decimal"
          aria-label={`Share price, in ${company.currency ?? "USD"}`}
          aria-invalid={invalid}
          aria-describedby={invalid ? "price-entry-error" : undefined}
          value={draft ?? (typed === null ? "" : typed.toFixed(2))}
          onFocus={(event) => {
            setDraft(typed === null ? "" : typed.toFixed(2));
            event.currentTarget.select();
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape") {
              setDraft(null);
              setInvalid(false);
              event.currentTarget.blur();
            }
          }}
          className={`figures w-[5.25rem] max-[47.5rem]:w-16 border-b border-dotted bg-transparent px-0.5 text-right font-semibold caret-(--shell-ink) placeholder:font-normal placeholder:text-shell-ink-2 focus-visible:border-solid ${
            invalid ? "border-shell-ink" : "border-shell-ink-2 focus-visible:border-shell-ink"
          }`}
        />
      </span>
      {invalid && (
        <span id="price-entry-error" role="alert" className="text-note text-shell-ink">
          Enter a price above zero
        </span>
      )}
    </label>
  );
}

/** The company in view, its price, the case being shown, and undo. */
export function CompanyBar() {
  const { company, quote, sources, hasMarketQuote, store, kept, lens: companyLens } = useWorkspace();
  const unsaved = useStore(kept, state => Boolean(state["session/failed"]));
  const activeCase = useWorkspaceState((state) => state.inputs.activeCase);
  const canUndo = useWorkspaceState((state) => state.past.length > 0);
  const canRedo = useWorkspaceState((state) => state.future.length > 0);
  const isDefault = useWorkspaceState((state) => state.past.length === 0 || atStartingValues(state.inputs, state.defaults));
  const { identity } = company;
  // A company valued on a different lens says so under its name, in words.
  const lens = useCoverage()?.lens ?? null;

  // Undo and redo on the usual keys, except while typing into a field (which has its own undo).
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
    // On a phone the bar folds to two rows: the name with undo, then the ticker and price with the case.
    <header className="on-shell flex min-h-16 shrink-0 flex-wrap items-center gap-x-6 gap-y-1.5 border-b border-shell-rule bg-shell px-6 py-2 text-shell-ink max-[47.5rem]:grid max-[47.5rem]:min-h-0 max-[47.5rem]:grid-cols-[minmax(0,1fr)_auto] max-[47.5rem]:gap-x-3 max-[47.5rem]:gap-y-1 max-[47.5rem]:px-4 max-[47.5rem]:pt-1 max-[47.5rem]:pb-2.5">
      {/* The name gives way before the controls wrap: it truncates down to twelve rems first. */}
      <div className="min-w-0 flex-[1_1_12rem] max-[47.5rem]:contents">
        <h1 className="flex min-w-0 items-center gap-2.5 text-head leading-tight font-semibold max-[47.5rem]:col-start-1 max-[47.5rem]:row-start-1 max-[47.5rem]:gap-2 max-[47.5rem]:text-lead">
          {/* A company read from an uploaded report has no SEC number and no listing to look a logo up by. */}
          {identity.cik && <CompanyLogo ticker={identity.ticker} name={identity.name} className="size-7 max-[47.5rem]:size-5" />}
          <span className="truncate">{identity.name}</span>
        </h1>
        <p className="truncate text-note text-shell-ink-2 max-[47.5rem]:hidden">
          {identity.ticker}
          {identity.exchange ? ` · ${identity.exchange}` : ""}
          {identity.sicDescription ? ` · ${industryName(identity.sicDescription)}` : ""}
        </p>
        {lens && (
          // Its own line, so a narrow bar never cuts it off: what the company is valued on, the reason in full on hover
          // and to a screen reader.
          <p title={lens.reason} className="text-note leading-snug text-shell-ink-2 max-[47.5rem]:hidden">
            <span className="font-semibold text-shell-ink">Different lens:</span>{" "}
            {lens.note.includes("valued on ") ? lens.note.slice(lens.note.indexOf("valued on ")) : lens.note.charAt(0).toLowerCase() + lens.note.slice(1)}
            <span className="sr-only">. {lens.reason}</span>
          </p>
        )}
      </div>

      {/* The controls wrap inside the bar rather than run off its edge, whatever the width between phone and desktop. */}
      {/* Between phone and desktop the controls take a row of their own under the name, starting at its edge: the price
          and range, the case, and undo with reset at the far end. */}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-5 gap-y-2 max-[73.75rem]:ml-0 max-[73.75rem]:basis-full max-[73.75rem]:justify-between max-[47.5rem]:contents">
        <div className="flex min-w-0 items-center gap-x-4 max-[47.5rem]:col-start-1 max-[47.5rem]:row-start-2 max-[47.5rem]:gap-x-2.5">
          <span className="hidden text-note text-shell-ink-2 max-[47.5rem]:inline">{identity.ticker}</span>
          {hasMarketQuote && quote ? (
            <>
              <div className="text-right max-[47.5rem]:flex max-[47.5rem]:items-baseline max-[47.5rem]:gap-2">
                <p className="figures text-lead leading-tight font-semibold">{perShare(quote.price)}</p>
                <div className="text-note text-shell-ink-2">{sources.demoPrices && !quote.manual ? <MarketDate date={quote.asOf} compact unsaved={unsaved} carried={carriedStamp(companyLens?.filingHold)} /> : dateFormat.format(new Date(`${quote.asOf}T00:00:00Z`))}</div>
              </div>
              {quote.yearLow !== null && quote.yearHigh !== null && (
                <div className="max-[56rem]:hidden">
                  <RangeBar low={quote.yearLow} high={quote.yearHigh} price={quote.price} />
                </div>
              )}
            </>
          ) : (
            <PriceEntry />
          )}
        </div>

        <div
          role="radiogroup"
          aria-label="Case"
          className="flex rounded-control border border-shell-rule p-0.5 max-[47.5rem]:col-start-2 max-[47.5rem]:row-start-2"
        >
          {VALUATION_CASES.map((valuationCase, index) => {
            const checked = valuationCase === activeCase;
            return (
              <button
                key={valuationCase}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                onClick={() => store.getState().setCase(valuationCase)}
                onKeyDown={radioKeys(index, VALUATION_CASES.length, (next) => store.getState().setCase(VALUATION_CASES[next]!))}
                className={`h-7 rounded-[1px] px-2.5 max-[47.5rem]:px-2 ${
                  checked ? "bg-shell-ink font-semibold text-shell" : "text-shell-ink-2 hover:text-shell-ink"
                }`}
              >
                {CASE_LABEL[valuationCase]}
              </button>
            );
          })}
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
