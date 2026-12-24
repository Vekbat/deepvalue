"use client";

import { ArrowDown } from "lucide-react";
import type { ReactNode } from "react";
import { memoSegments, memoText } from "@/ai/memoText";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { Notice } from "@/components/ui/Notice";
import { memoByline, unsupportedDates } from "@/workspace/brief";
import { closeLabel, closePeriod, staleSentence, type DatedMemo, type MemoRefresh } from "@/workspace/datedMemo";
import type { KindMemoFact } from "@/workspace/kinds/types";
import { slotExtras, slotFacts, slotMemoProblem, slotSegments } from "@/workspace/slotMemo";
import { MemoArticle, memoAmount, renderMemoProse } from "./MemoArticle";
import { MemoEvidence } from "./MemoEvidence";

// =============================================================================
// THE REVIEWED MEMO AS DATED RESEARCH
// Once a refresh moves the evidence a reviewed memo was written on, the Memo tab leads with the live brief and keeps
// the reviewed memo beneath it, under its close. Every figure in it is read from the evidence stored with it, never
// from the model on screen, and says so: its label, its close and the stored value open in the sources panel. A memo
// a rule has withdrawn (src/workspace/datedMemo.ts) is not shown; the live brief says it is being refreshed.
// =============================================================================

export const DATED_MEMO_ID = "reviewed-memo";

/**
 * The dated memo, if it is about this issuer (its SEC CIK) and every figure and date in it is found in its own stored
 * evidence, read against the issuer's name at the memo's close; otherwise none is shown.
 */
export function verifiedDated(dated: DatedMemo | undefined, cik: string): DatedMemo | undefined {
  if (!dated || dated.cik !== cik) return undefined;
  if (dated.slots) return slotMemoProblem(dated.memo, dated.slots) ? undefined : dated;
  const request = { company: dated.company, asOf: dated.asOf, facts: dated.facts };
  const text = memoText(dated.memo);
  return memoSegments(text, request).some((s) => s.kind === "figure" && s.fact === null) || unsupportedDates(text, request).length
    ? undefined : dated;
}

/** Beside the live brief's other links: down to the dated memo beneath it. */
export function DatedMemoLink({ dated }: { dated: DatedMemo | undefined }) {
  if (!dated) return null;
  const day = closeLabel(dated.asOf).split(",")[0];
  return (
    <a className="inline-flex min-h-11 items-center gap-1 text-table font-semibold text-claret underline underline-offset-2 hover:no-underline" href={"#" + DATED_MEMO_ID}
      aria-label={`${day} memo · Jump to reviewed memo from the ${closeLabel(dated.asOf)}`}>
      {day} memo <ArrowDown size={14} aria-hidden="true" />
    </a>
  );
}

/** Under the live brief's byline, when a rule has withdrawn the dated memo: since when, why, in words, and what stands meanwhile. */
export function MemoRefreshNotice({ refresh }: { refresh: MemoRefresh | undefined }) {
  if (!refresh) return null;
  return (
    <div className="mb-4 max-w-[78ch]" data-memo-refresh={refresh.reasons.join(" ")}>
      <Notice>
        The reviewed memo from the {closeLabel(refresh.asOf)} has been withdrawn since the {closeLabel(refresh.since)}, until a new
        memo is reviewed: {staleSentence(refresh.reasons)}. This brief is calculated from the latest close.
      </Notice>
    </div>
  );
}

/** The reviewed memo, dated, beneath the live brief. Every figure opens the stored fact it was written from. */
export function DatedMemoSection({ dated }: { dated: DatedMemo }) {
  const { store } = useShell();
  const selected = useSelection((state) => state.selected?.id);
  const close = closeLabel(dated.asOf);
  const request = { company: dated.company, asOf: dated.asOf, facts: dated.facts };
  // A slot memo marks its own figures; an older one's are found in its text among the stored facts.
  const { slots } = dated;
  const shown = slots?.text ?? dated.memo;
  const read = (text: string) => (slots ? slotSegments(text, slots) : memoSegments(text, request));
  // Each stored fact, sourced as itself at that close: a dated figure never opens a current one.
  const facts: KindMemoFact[] = (slots ? slotFacts(slots) : dated.facts).map((fact) => ({
    group: close, label: fact.label, value: fact.value,
    source: { kind: "stored", asOf: dated.asOf, note: `Stored with the reviewed memo at the ${close}: ${fact.value}. Not updated after that close.` },
  }));
  const prose = (text: string, id: string): ReactNode => {
    const parts = read(text);
    return renderMemoProse(parts, (segment, index) => {
      const fact = facts[segment.fact!]!;
      const key = `dated/${id}/${index}`;
      // With its scale, as written: "$1,340 million", never "$1,340".
      const amount = memoAmount(parts, index);
      return (
        <button
          type="button"
          // Focus scrolls a figure clear of the company bar and the dated label that stick above it.
          className="cell cell-inline figures scroll-mt-[calc(var(--sheet-sticky-top,0px)+3rem)]"
          data-cell-id={key}
          data-source="stored"
          aria-pressed={selected === key}
          aria-label={`${amount}: ${fact.label}, at the ${close}. Show the stored evidence.`}
          title={`At the ${close}`}
          onClick={() => store.getState().select({ id: key, label: fact.label, period: closePeriod(fact.label, dated.asOf), display: amount, source: fact.source! })}
        >
          {segment.text}
        </button>
      );
    });
  };
  const segments = read(memoText(shown));
  return (
    <section
      id={DATED_MEMO_ID}
      aria-labelledby={DATED_MEMO_ID + "-label"}
      data-dated-memo={dated.asOf}
      className="scroll-mt-[calc(var(--sheet-sticky-top,0px)+1rem)] border-t border-rule-strong pb-8"
    >
      {/* The close comes first, before any figure, so nothing in the memo reads as current. It stays in view under the
          company bar for as long as any of the dated memo is, so no figure in it is ever read beside the latest price alone. */}
      <p
        id={DATED_MEMO_ID + "-label"}
        data-dated-memo-label=""
        className="sticky top-[var(--sheet-sticky-top,0px)] z-[1] border-b border-rule bg-panel-strong px-3 py-1.5 font-semibold text-ink-2"
      >
        Reviewed memo · {close}
      </p>
      <h2 className="mt-2 max-w-[78ch] text-head leading-snug font-semibold text-balance text-ink [overflow-wrap:anywhere]">
        {prose(shown.headline, "title")}
      </h2>
      <p className="mt-1 mb-4 max-w-[78ch] text-ink-2">
        {memoByline({ digest: "", savedOn: dated.savedOn, model: dated.model, reviewedBy: dated.reviewedBy, memo: dated.memo })}. Figures reflect that close. Select a figure to see the evidence saved with it.
      </p>
      <MemoArticle memo={shown} prose={prose} />
      <MemoEvidence segments={segments} facts={facts} dated={{ close, asOf: dated.asOf }}>
        <p className="mb-2 text-ink-2">Every input and note the memo was written from, as stored at the {close}.</p>
        <dl className="text-table max-w-[78ch]">
          {[...dated.facts, ...(slots ? slotExtras(slots, dated.facts) : [])].map((fact, i) => (
            <div key={`${fact.label}-${i}`} className="grid grid-cols-[minmax(0,22rem)_minmax(0,1fr)] gap-x-6 border-b border-rule py-1 max-[47.5rem]:grid-cols-1 [overflow-wrap:anywhere]">
              <dt className="text-ink-2">{fact.label}</dt>
              <dd className="text-ink">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </MemoEvidence>
      <footer className="mt-2 text-note leading-normal text-ink-3 [overflow-wrap:anywhere]">
        <p>Saved assumptions and filings at the {close}. Later prices, filings and edits are excluded. For educational use only.</p>
      </footer>
    </section>
  );
}
