"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import type { Memo } from "@/ai/memo";
import { memoSegments, memoText, type MemoCheck } from "@/ai/memoText";
import { matchingMemo, memoByline, modelBrief, unsupportedDates, validBriefQuote } from "@/workspace/brief";
import { MemoEvidence } from "./MemoEvidence";
import { MemoArticle, memoAmount, renderMemoProse } from "./MemoArticle";
import { ResearchLink } from "./SavedBrief";
import { DatedMemoLink, DatedMemoSection, MemoRefreshNotice, verifiedDated } from "./DatedMemo";
import { longDate } from "@/workspace/format";
import { useAiStatus } from "@/components/ai/useAiStatus";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { useKept, useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { asSent, FACT_GROUP_LABEL, memoFacts, type FactGroup, type ModelFact } from "@/workspace/memoFacts";
import { slotExtras, slotFacts, slotMemoProblem, slotSegments, type SlotText } from "@/workspace/slotMemo";
import type { FigureSource } from "@/workspace/store";
import { carriedFrom, heldFor, holdTitle } from "@/data/universe/filingHolds";

interface Written {
  memo: Memo;
  check: MemoCheck;
  /** The date the memo was written for. */
  asOf: string;
  /** The original evidence for custom writing. The current brief tracks the model. */
  facts: ModelFact[] | null;
  /** A reviewed memo written in slots, whose text marks its figures. */
  slots?: SlotText;
}

/** How the memo's figures are read against the model as it stands now. */
interface Reading {
  facts: ModelFact[];
  /** A slot memo: its figures are its own marks, each with its source, and are not looked up in the facts. */
  slots?: SlotText;
  company: string;
  asOf: string;
  /** Figures that were not in the model's results even when the memo was written. */
  unsupportedAtWriting: string[];
  /** The facts the memo was written from, when known, to say what a moved figure is now. */
  given: ModelFact[] | null;
}

/** The number in a figure as written: "$1,180" and "1180" are one figure. */
const numberIn = (text: string): string | null => {
  const match = text.match(/\d[\d,]*(?:\.\d+)?/);
  return match ? String(Number(match[0].replace(/,/g, ""))) : null;
};

/** What the model now says for a figure that has moved since the memo was written, found through the fact it came from. */
function nowValue(text: string, reading: Reading): string | null {
  const number = numberIn(text);
  if (!number || !reading.given) return null;
  const then = reading.given.find((fact) => (fact.value.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).some((token) => String(Number(token.replace(/,/g, ""))) === number));
  return then ? (reading.facts.find((fact) => fact.label === then.label)?.value ?? null) : null;
}

const FIGURES_COLUMN: SheetColumn[] = [{ key: "value", label: "Current model" }];
/** Once the model has changed, what AI was given and what the model says now stand side by side. */
const STALE_COLUMNS: SheetColumn[] = [
  { key: "given", label: "As given to AI" },
  { key: "now", label: "In the model now" },
];
const GROUPS: FactGroup[] = ["company", "dcf", "lbo", "comps", "precedents", "notes"];

/** The figures in the list as a table, a band for each method, and one for those only a slot memo names. Words are listed apart, under it. */
function factRows(facts: ModelFact[], given: ModelFact[] | null = null, slots?: SlotText): SheetRow[] {
  const rows: SheetRow[] = [];
  const cell = (fact: Pick<ModelFact, "value" | "source">) => ({ value: null, kind: "number" as const, display: fact.value, source: fact.source! });
  const gone = (label: string) => ({ value: null, kind: "number" as const, source: { kind: "missing" as const, reason: `${label} was not among the figures when the memo was written.` } });
  for (const group of GROUPS) {
    const figures = facts.filter((fact) => fact.group === group && fact.source);
    if (figures.length === 0) continue;
    rows.push({ key: `band-${group}`, label: FACT_GROUP_LABEL[group] });
    for (const fact of figures) {
      if (!given) {
        rows.push({ key: fact.label, label: fact.label, cells: [cell(fact)] });
        continue;
      }
      const then = given.find((entry) => entry.label === fact.label && entry.source);
      rows.push({ key: fact.label, label: fact.label, cells: [then ? cell(then) : gone(fact.label), cell(fact)] });
    }
  }
  const extras = slots ? slotExtras(slots, facts) : [];
  if (extras.length) rows.push({ key: "band-memo", label: "Also cited in this memo" }, ...extras.map((fact) => ({ key: `memo/${fact.label}`, label: fact.label, cells: [cell(fact)] })));
  return rows;
}

/** A figure in the memo as the page lists it: a fact it was found in, or a slot memo's own, with its period. */
type Cited = Pick<ModelFact, "label" | "value" | "source"> & { period?: string };
const segmentsOf = (text: string, reading: Reading) => (reading.slots ? slotSegments(text, reading.slots) : memoSegments(text, reading));
const citedFrom = (reading: Reading): (Cited & { group: string })[] => (reading.slots ? slotFacts(reading.slots) : reading.facts);

/** Where a figure in the memo comes from: the source of the fact it was found in. */
function sourceOf(fact: Cited): FigureSource {
  return fact.source ?? { kind: "model", formula: `Evidence "${fact.label}: ${fact.value}"` };
}

/** One figure in the memo's prose: selectable when it was found among the model's results, struck out when not. */
function MemoFigure({ id, text, amount, fact, wasUnsupported, now }: { id: string; text: string; amount: string; fact: Cited | null; wasUnsupported: boolean; now: string | null }) {
  const { store } = useWorkspace();
  const selected = useWorkspaceState((state) => state.selected?.id === id);
  if (!fact) {
    const why = wasUnsupported ? "not in the model's results" : "no longer in the model's results";
    return (
      <>
        <s className="memo-unsupported figures" title={`This figure is ${why}.`}>
          {text}
          <span className="sr-only"> ({why})</span>
        </s>
        {/* A moved figure says what the model says now, beside the struck one; the strike is never undone. */}
        {now && <span className="figures text-[0.85em] text-ink-2"> now {now}</span>}
      </>
    );
  }
  const source = sourceOf(fact);
  return (
    <button
      type="button"
      className="cell cell-inline figures"
      data-cell-id={id}
      data-source={source.kind}
      aria-pressed={selected}
      aria-label={`${amount}: ${fact.label}. Show where it comes from.`}
      // With its scale, as written: "$1,340 million", never "$1,340".
      onClick={() => store.getState().select({ id, label: fact.label, period: fact.period ?? "As stated in the memo", display: amount, source })}
    >
      {text}
    </button>
  );
}

/** Prose with every figure in it traced to the fact it came from. */
function Prose({ id, text, reading }: { id: string; text: string; reading: Reading }): ReactNode {
  const segments = segmentsOf(text, reading);
  const cited = citedFrom(reading);
  return renderMemoProse(segments, (segment, i) => (
    <MemoFigure
      id={`memo/${id}/${i}`}
      text={segment.text}
      amount={memoAmount(segments, i)}
      fact={segment.fact === null ? null : cited[segment.fact]!}
      wasUnsupported={reading.unsupportedAtWriting.includes(segment.text)}
      now={segment.fact === null && !reading.unsupportedAtWriting.includes(segment.text) ? nowValue(segment.text, reading) : null}
    />
  ));
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/** The reviewed memo while the model still matches its evidence, else the current model interpretation; optional custom AI prose after edits. */
export function MemoTab() {
  const { company, subject, quote, results, comps, precedents, notes, store, lens, edited, reviewedAsOf, savedMemo, datedMemo, memoRefresh } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const status = useAiStatus();
  const name = company.identity.name;
  const ticker = company.identity.ticker;
  // Held for an unresolved SEC filing: no reviewed memo and no custom AI memo, since either would describe a valuation
  // that is not published. The server refuses one too (src/app/api/ai/memo/route.ts).
  const held = Boolean(lens?.filingHold);
  // Once the evidence has moved on: the reviewed memo as dated research beneath the live brief, read from its own
  // stored evidence whatever is on screen, or why it was withdrawn. Never for a held issuer.
  const dated = useMemo(() => (held ? undefined : verifiedDated(datedMemo, company.identity.cik)), [held, datedMemo, company.identity.cik]);
  const refresh = held ? undefined : memoRefresh;

  const evidence = useMemo(() => ({ company, subject, quote, inputs, results, comps, precedents, notes, lens }), [company, subject, quote, inputs, results, comps, precedents, notes, lens]);
  const invalidQuote = quote !== null && !validBriefQuote(ticker, quote);
  const facts = useMemo(() => invalidQuote ? [] : memoFacts(evidence), [evidence, invalidQuote]);
  const local = useMemo(() => modelBrief(evidence), [evidence]);
  // Exactly the evidence the reviewed memo was written from, before any edit. Every figure must still be found
  // among the facts and every date supported; otherwise the model brief stands in, never a partly struck memo.
  const saved = useMemo(() => {
    const candidate = edited || invalidQuote || held ? undefined : matchingMemo(savedMemo, ticker, facts);
    if (!candidate) return undefined;
    // A slot memo's figures come with their sources, and code wrote them in from the same model.
    if (candidate.slots) return slotMemoProblem(candidate.memo, candidate.slots) ? undefined : candidate;
    const request = { company: name, asOf: quote?.asOf ?? "", facts };
    const text = memoText(candidate.memo);
    return memoSegments(text, request).some((s) => s.kind === "figure" && s.fact === null) || unsupportedDates(text, request).length
      ? undefined : candidate;
  }, [edited, invalidQuote, held, savedMemo, ticker, facts, name, quote]);
  const sentKey = useMemo(() => JSON.stringify(asSent(facts)), [facts]);

  // Kept by the workspace, not by this view: the memo has to be here still after a visit to another tab,
  // which is when the model is most likely to have changed under it.
  const [written, setWritten] = useKept<Written | null>("memo/written", null);
  const [working, setWorking] = useKept("memo/working", false);
  const [problem, setProblem] = useKept<string | null>("memo/problem", null);

  const write = async (): Promise<void> => {
    if (working || !edited || held || !status.configured) return;
    setWorking(true);
    setProblem(null);
    const asOf = new Date().toISOString().slice(0, 10);
    try {
      const response = await fetch("/api/ai/memo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ company: name, ticker, asOf, facts: asSent(facts) }),
      });
      const body = (await response.json()) as { memo?: Memo; check?: MemoCheck; error?: string };
      if (response.ok && body.memo && body.check) setWritten({ memo: body.memo, check: body.check, asOf, facts });
      else setProblem(body.error ?? "The memo could not be written. Try again.");
    } catch {
      setProblem("The server could not be reached. Check the connection and try again.");
    } finally {
      setWorking(false);
    }
  };

  const custom = edited && !held ? written : null;
  const shown: Written = custom ?? {
    memo: saved?.slots?.text ?? saved?.memo ?? local,
    ...(saved?.slots ? { slots: saved.slots } : {}),
    asOf: quote?.asOf ?? "",
    facts: null,
    check: { figures: 0, unsupported: [] },
  };
  const stale = custom?.facts ? JSON.stringify(asSent(custom.facts)) !== sentKey : false;

  // Every figure is read against the model as it stands, so a figure the model has moved away from is struck out.
  const reading: Reading = { facts, slots: shown.slots, company: name, asOf: shown.asOf, unsupportedAtWriting: shown.check.unsupported, given: shown.facts };
  const segments = segmentsOf(memoText(shown.memo), reading);
  const figures = segments.filter((segment) => segment.kind === "figure");
  const struck = figures.filter((segment) => segment.fact === null).map((segment) => segment.text);
  const unsupported = [...new Set(struck.filter((text) => reading.unsupportedAtWriting.includes(text)))];
  const changed = [...new Set(struck.filter((text) => !reading.unsupportedAtWriting.includes(text)))];

  // A memo can arrive after the view opens.
  // Where there is room for the sources panel, its first figure is then selected, as each view's headline is.
  const shownHeadline = shown?.memo.headline ?? null;
  useEffect(() => {
    if (!shownHeadline || !window.matchMedia("(min-width: 73.8125rem)").matches) return;
    const frame = requestAnimationFrame(() => {
      const current = store.getState().selected;
      if (current && !current.id.startsWith("memo/")) return;
      document.querySelector<HTMLButtonElement>('[data-cell-id^="memo/"]')?.click();
    });
    return () => cancelAnimationFrame(frame);
  }, [shownHeadline, store]);

  const title = <Prose id="title" text={shown.memo.headline} reading={reading} />;

  // One statement of how the memo stands against the model: either all of it checks, or one notice says what does not.
  const checkLine = (): ReactNode => {
    if (!custom && !struck.length) return null;
    if (!stale && struck.length === 0) {
      return (
        <p className="mb-4 text-ink-2">
          {figures.length === 0
            ? "This memo states no figures."
            : `All ${figures.length} figures in this memo were found in the model's results. Select one to see where it comes from.`}{" "}
          The app checks signed amounts and units. Confirm the metric and period against the linked fact.
        </p>
      );
    }
    const parts: string[] = [];
    if (stale) {
      parts.push(
        changed.length > 0
          ? `The model has changed since this memo was written: ${changed.length} of its ${figures.length} figures no longer match the tabs.`
          : `The model has changed since this memo was written. Each of its ${figures.length} figures still matches the tabs, but what it says about them may not.`,
      );
    }
    if (unsupported.length > 0) {
      parts.push(
        `${unsupported.length === 1 ? "One figure" : `${unsupported.length} figures`}, ${unsupported.join(", ")}, ${plural(unsupported.length, "was", "were")} not in the model's results${stale ? " even when it was written" : ""}.`,
      );
    }
    if (struck.length > 0) parts.push(`${plural(struck.length, "It is", "They are")} struck out where ${plural(struck.length, "it appears", "they appear")}; do not rely on ${plural(struck.length, "it", "them")}.`);
    if (custom) parts.push("Return to the model brief for the latest figures.");
    return (
      <div className="mb-4">
        <Notice tone="warning">{parts.join(" ")}</Notice>
      </div>
    );
  };

  const byline = custom ? "Custom AI memo" : saved ? memoByline(saved) : "Current model brief";
  const sourceLine = held
    ? carriedFrom(lens!.filingHold!)
      ? `No custom memo is written while the company is not updated (${holdTitle(lens!.filingHold!)}). For educational use only.`
      : `No custom memo is written while the valuation is withheld pending ${heldFor(lens!.filingHold!)}. For educational use only.`
    : edited
    ? "The model brief follows your edits. Requesting a custom memo sends the full model evidence to the AI provider."
    : saved
      ? "Written from the saved assumptions and filings, and checked against them. Edit the model to test a different case. For educational use only."
      : "Saved assumptions and filings. Edit the model to test a different case. For educational use only.";

  const research = <><ResearchLink ticker={ticker} asOf={reviewedAsOf} compact={Boolean(dated)} /><DatedMemoLink dated={dated} /></>;
  const datedSection = dated ? <DatedMemoSection dated={dated} /> : null;
  if (invalidQuote || (!custom && struck.length) || (!shown.slots && unsupportedDates(memoText(shown.memo), reading).length)) return (
    <>
      <Exhibit lead title="Current model brief unavailable" actions={research} source={sourceLine}>
        <p role="alert">A claim could not be verified against the model evidence.</p>
        {custom && <TextButton onClick={() => setWritten(null)}>Return to model brief</TextButton>}
      </Exhibit>
      {datedSection}
    </>
  );

  const words = facts.filter((fact) => !fact.source);
  // Stale: two columns, what AI was given and what the model says now. The Moved mark keeps its one meaning
  // (moved by the last edit); a figure that differs between the columns is visible as two different figures.
  const given = stale && written?.facts ? written.facts : null;
  const rows = factRows(facts, given, shown.slots);

  return (
    <>
      <Exhibit
        lead
        title={title}
        actions={<>{research}{edited && !held && status.configured ? (
          <TextButton onClick={write} disabled={working}>
            {working ? "Writing the memo" : custom ? "Rewrite with AI" : "Write with AI"}
          </TextButton>
        ) : null}</>}
        source={sourceLine}
      >
        <div aria-busy={working} className="max-w-[60rem]">
          <p className="mb-3 font-semibold text-claret">{byline}{quote && !quote.manual ? " · Price on " + longDate(quote.asOf) : ""}</p>
          {/* Read out when the state changes: writing started, the memo arrived, or it failed. */}
          <p role="status" aria-live="polite" className={working ? "mb-4 text-ink-2" : "sr-only"}>
            {working
              ? `AI is writing the memo from the ${facts.length} figures and notes in the model.`
              : custom
                ? `The memo is written: ${figures.length} figures, ${struck.length === 0 ? "all found in the model's results" : `${struck.length} not found`}.`
                : ""}
          </p>
          {edited && problem && (
            <div className="mb-4">
              <Notice tone="error">{problem}</Notice>
            </div>
          )}
          {custom && <TextButton onClick={() => setWritten(null)} disabled={working}>Return to model brief</TextButton>}
          {!custom && <MemoRefreshNotice refresh={refresh} />}
          {checkLine()}
          <MemoArticle memo={shown.memo} prose={(text, id) => <Prose id={id} text={text} reading={reading} />} />
        </div>
        <MemoEvidence segments={segments} facts={citedFrom(reading)} comparison={stale}>
          <p className="mb-2 text-ink-2">
            {given ? "Compare the inputs supplied to AI with the current model." : "All model inputs and notes, including those outside the memo."}
          </p>
          <div className="max-w-[60rem]">
            <Sheet id="memo-facts" caption="Model evidence" unit="Figure" columns={given ? STALE_COLUMNS : FIGURES_COLUMN} rows={rows} />
          </div>
          {words.length > 0 && (
            <div className="mt-5 max-w-[78ch]">
              <h3 className="mb-1 font-semibold text-ink">Model notes</h3>
              <dl className="text-table">
                {words.map((fact, i) => (
                  <div key={`${fact.label}-${i}`} className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)] gap-x-6 border-b border-rule py-1 max-[47.5rem]:grid-cols-1 [overflow-wrap:anywhere]">
                    <dt className="text-ink-2">{fact.label}</dt>
                    <dd className="text-ink">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </MemoEvidence>
      </Exhibit>
      {datedSection}
    </>
  );
}
