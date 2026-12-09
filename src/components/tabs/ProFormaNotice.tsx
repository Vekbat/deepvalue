"use client";

import { useId, useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Notice";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { acquiredEbitda } from "@/workspace/adjustments";
import { moneyUnit } from "@/workspace/format";
import { setEbitdaAdjustment } from "@/workspace/store";
import { ACQUISITION_WARNING } from "@/workspace/tables/adjustments";

const FIELD = "h-7 w-32 rounded-control border border-field-border bg-paper px-2 text-ink placeholder:text-ink-3 aria-invalid:border-error aria-invalid:bg-error-tint";

/** Text as typed to a number of $ millions: commas, a dollar sign and spaces allowed; null when it is not one. */
export function parseMillions(text: string): number | null {
  const cleaned = text.trim().replace(/[$,\s]/g, "");
  if (cleaned === "") return 0;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/**
 * A company that has made an acquisition since its last fiscal year end: the data step's warning, at the head of the
 * Overview, with the acquired business's EBITDA to enter. The debt raised for it is on the latest balance sheet while
 * its earnings are not yet in the twelve months, so until the analyst enters them every multiple reads too high.
 */
export function ProFormaNotice() {
  const { company, store } = useWorkspace();
  const acquired = useWorkspaceState((state) => acquiredEbitda(state.inputs.ebitdaAdjustments));
  const warning = company.warnings.find((entry) => entry.code === ACQUISITION_WARNING);
  // What is typed is kept with the figure it was typed against: when undo, redo or the Financials tab change the
  // figure, the field shows the new one.
  const [draft, setDraft] = useState<{ base: number; text: string; invalid: boolean } | null>(null);
  const { text, invalid } = draft && draft.base === acquired ? draft : { text: String(acquired), invalid: false };
  const setText = (next: string): void => setDraft({ base: acquired, text: next, invalid: false });
  const setInvalid = (on: boolean): void => setDraft({ base: acquired, text, invalid: on });
  const id = useId();
  if (!warning) return null;

  const commit = (event?: FormEvent): void => {
    event?.preventDefault();
    const value = parseMillions(text);
    if (value === null) {
      setInvalid(true);
      return;
    }
    setDraft(null);
    store.getState().edit((current) => setEbitdaAdjustment(current, "acquired", value));
  };

  return (
    <div className="mb-6 max-w-[78ch]">
      <Notice tone="warning">
        <p>{warning.message}</p>
        <p className="mt-1 text-ink-2">
          {acquired !== 0
            ? `The figures are pro forma: the acquired business's EBITDA of ${acquired.toLocaleString("en-US", { maximumFractionDigits: 1 })} million is added to the last twelve months' for the comparables, the buyout and the DCF's starting point.`
            : "The debt raised for it is on the latest balance sheet, but its earnings are not yet in the last twelve months, so EBITDA multiples read high and the DCF and buyout start too small. Enter the acquired business's EBITDA to value the company pro forma."}
        </p>
        <form onSubmit={commit} className="mt-2">
          {invalid && (
            <p id={`${id}-error`} role="alert" className="mb-1 text-note text-error">
              Enter an amount in millions, for example 450.
            </p>
          )}
          <label htmlFor={id} className="block">
            <span className="mb-1 block text-note text-ink-2">
              Acquired EBITDA, last twelve months<span className="text-ink-3"> · {moneyUnit()}</span>
            </span>
            <input
              id={id}
              inputMode="decimal"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onBlur={() => commit()}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${id}-error` : undefined}
              className={`${FIELD} figures text-right`}
            />
          </label>
        </form>
      </Notice>
    </div>
  );
}
