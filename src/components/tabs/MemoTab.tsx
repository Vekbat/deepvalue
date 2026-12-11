"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import type { Memo } from "@/ai/memo";
import { memoSegments, memoText, type MemoCheck } from "@/ai/memoText";
import { savedMemo } from "@/ai/saved";
import { modelName } from "@/ai/modelName";
import { longDate } from "@/workspace/format";
import { useAiStatus } from "@/components/ai/useAiStatus";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { useKept, useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { asSent, FACT_GROUP_LABEL, memoFacts, type FactGroup, type ModelFact } from "@/workspace/memoFacts";
import type { FigureSource } from "@/workspace/store";

interface Written {
  memo: Memo;
  check: MemoCheck;
  model: string;
  /** The date the memo was written for. */
  asOf: string;
  /** The facts it was written from; null for a saved example, which was written on the starting assumptions. */
  facts: ModelFact[] | null;
  savedOn?: string;
}

/** How the memo's figures are read against the model as it stands now. */
interface Reading {
  facts: ModelFact[];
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

const FIGURES_COLUMN: SheetColumn[] = [{ key: "value", label: "As given to Claude" }];
/** Once the model has changed, what Claude was given and what the model says now stand side by side. */
const STALE_COLUMNS: SheetColumn[] = [
  { key: "given", label: "As given to Claude" },
  { key: "now", label: "In the model now" },
];
const GROUPS: FactGroup[] = ["company", "dcf", "lbo", "comps", "precedents", "notes"];

/** The figures in the list as a table, a band for each method. Words are listed apart, under it. */
function factRows(facts: ModelFact[], given: ModelFact[] | null = null): SheetRow[] {
  const rows: SheetRow[] = [];
  const cell = (fact: ModelFact) => ({ value: null, kind: "number" as const, display: fact.value, source: fact.source! });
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
  return rows;
}

/** Where a figure in the memo comes from: the source of the fact it was found in. */
function sourceOf(fact: ModelFact): FigureSource {
  return fact.source ?? { kind: "model", formula: `Given to Claude in words: "${fact.label}: ${fact.value}"` };
}

/** One figure in the memo's prose: selectable when it was found among the model's results, struck out when not. */
function MemoFigure({ id, text, fact, wasUnsupported, now }: { id: string; text: string; fact: ModelFact | null; wasUnsupported: boolean; now: string | null }) {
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
      aria-label={`${text}: ${fact.label}. Show where it comes from.`}
      onClick={() => store.getState().select({ id, label: fact.label, period: "As stated in the memo", display: text, source })}
    >
      {text}
    </button>
  );
}

/** Punctuation that must stay on the line of the figure before it. */
const TRAILING = /^[.,;:)\]%]+/;

/** Prose with every figure in it traced to the fact it came from. */
function Prose({ id, text, reading }: { id: string; text: string; reading: Reading }): ReactNode {
  const segments = memoSegments(text, reading);
  const out: ReactNode[] = [];
  let carried = 0;
  segments.forEach((segment, i) => {
    if (segment.kind === "text") {
      // A spaced ratio name ("P / E", "EV / EBITDA") is one term and never breaks across lines.
      out.push(segment.text.slice(carried).replace(/\b([A-Z]{1,3}) \/ ([A-Z]{1,6})\b/g, "$1\u00a0/\u00a0$2"));
      carried = 0;
      return;
    }
    // A figure is a control, and a line may break after one; the full stop or comma after it is kept with it.
    const next = segments[i + 1];
    const tail = next?.kind === "text" ? (next.text.match(TRAILING)?.[0] ?? "") : "";
    carried = tail.length;
    out.push(
      <span key={i} className="whitespace-nowrap">
        <MemoFigure
          id={`memo/${id}/${i}`}
          text={segment.text}
          fact={segment.fact === null ? null : reading.facts[segment.fact]!}
          wasUnsupported={reading.unsupportedAtWriting.includes(segment.text)}
          now={segment.fact === null && !reading.unsupportedAtWriting.includes(segment.text) ? nowValue(segment.text, reading) : null}
        />
        {tail}
      </span>,
    );
  });
  return out;
}

/** The memo as a page of prose: a summary, sections, then what to know before relying on it. The headline is the exhibit's title. */
function MemoPage({ written, reading, company }: { written: Written; reading: Reading; company: string }) {
  const { memo } = written;
  return (
    <article>
      <p className="text-lead leading-relaxed text-ink">
        <Prose id="summary" text={memo.summary} reading={reading} />
      </p>
      {memo.sections.map((section, s) => (
        <section key={section.heading} className="mt-5">
          <h3 className="font-semibold text-ink">{section.heading}</h3>
          {section.paragraphs.map((paragraph, p) => (
            <p key={paragraph.slice(0, 48)} className="mt-1.5 leading-relaxed text-ink">
              <Prose id={`s${s}p${p}`} text={paragraph} reading={reading} />
            </p>
          ))}
        </section>
      ))}
      {memo.caveats.length > 0 && (
        <section className="mt-5 border-t border-rule pt-3">
          <h3 className="font-semibold text-ink">Before relying on this</h3>
          <ol className="mt-1.5 space-y-1 leading-relaxed text-ink-2">
            {memo.caveats.map((caveat, c) => (
              <li key={caveat.slice(0, 48)} className="grid grid-cols-[1.25rem_1fr]">
                <span className="font-semibold text-claret">{c + 1}</span>
                <span>
                  <Prose id={`c${c}`} text={caveat} reading={reading} />
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      <p className="mt-5 text-note text-ink-3">
        Written by {modelName(written.model)}{written.savedOn ? `, saved ${longDate(written.savedOn)}` : ""} from {company}&apos;s results in this app. An
        educational tool, not investment advice.
      </p>
    </article>
  );
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/**
 * A short valuation note written by Claude from the model's own results. Claude
 * is given the figures the app computed and nothing else; afterwards the app
 * finds every figure in the note among them. Each figure can be selected to see
 * where it comes from; one the app cannot find is struck out.
 */
export function MemoTab() {
  const { company, subject, quote, results, comps, precedents, notes, store } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const status = useAiStatus();
  const name = company.identity.name;
  const ticker = company.identity.ticker;

  const facts = useMemo(() => memoFacts({ company, subject, quote, inputs, results, comps, precedents, notes }), [company, subject, quote, inputs, results, comps, precedents, notes]);
  const sentKey = useMemo(() => JSON.stringify(asSent(facts)), [facts]);

  // Kept by the workspace, not by this view: the memo has to be here still after a visit to another tab,
  // which is when the model is most likely to have changed under it.
  const [written, setWritten] = useKept<Written | null>("memo/written", null);
  const [working, setWorking] = useKept("memo/working", false);
  const [problem, setProblem] = useKept<string | null>("memo/problem", null);

  const write = async (): Promise<void> => {
    if (working) return;
    setWorking(true);
    setProblem(null);
    const asOf = new Date().toISOString().slice(0, 10);
    try {
      const response = await fetch("/api/ai/memo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ company: name, ticker, asOf, facts: asSent(facts) }),
      });
      const body = (await response.json()) as { memo?: Memo; check?: MemoCheck; model?: string; error?: string };
      if (response.ok && body.memo && body.check && body.model) setWritten({ memo: body.memo, check: body.check, model: body.model, asOf, facts });
      else setProblem(body.error ?? "The memo could not be written. Try again.");
    } catch {
      setProblem("The server could not be reached. Check the connection and try again.");
    } finally {
      setWorking(false);
    }
  };

  const example = savedMemo(ticker);
  const noKey = status.configured === false;
  const shown: Written | null = written ?? (noKey && example ? { ...example, asOf: example.savedOn, facts: null } : null);
  const stale = written?.facts ? JSON.stringify(asSent(written.facts)) !== sentKey : false;

  // Every figure is read against the model as it stands, so a figure the model has moved away from is struck out.
  const reading: Reading | null = shown ? { facts, company: name, asOf: shown.asOf, unsupportedAtWriting: shown.check.unsupported, given: shown.facts } : null;
  const figures = shown && reading ? memoSegments(memoText(shown.memo), reading).filter((segment) => segment.kind === "figure") : [];
  const struck = figures.filter((segment) => segment.fact === null).map((segment) => segment.text);
  const unsupported = [...new Set(struck.filter((text) => reading?.unsupportedAtWriting.includes(text)))];
  const changed = [...new Set(struck.filter((text) => !reading?.unsupportedAtWriting.includes(text)))];

  // A memo can arrive after the view opened (the saved one waits on the key check, a written one on Claude).
  // Where there is room for the sources panel, its first headline figure is then selected, as each view's headline is.
  const shownHeadline = shown?.memo.headline ?? null;
  useEffect(() => {
    if (!shownHeadline || !window.matchMedia("(min-width: 73.8125rem)").matches) return;
    const frame = requestAnimationFrame(() => {
      if (store.getState().selected) return;
      document.querySelector<HTMLButtonElement>('[data-cell-id^="memo/title/"]')?.click();
    });
    return () => cancelAnimationFrame(frame);
  }, [shownHeadline, store]);

  const title: ReactNode =
    shown && reading ? (
      <Prose id="title" text={shown.memo.headline} reading={reading} />
    ) : noKey ? (
      `No memo can be written for ${name} in this copy of the app`
    ) : (
      `A valuation memo for ${name}, written from the ${facts.length} figures and notes in this model`
    );

  // One statement of how the memo stands against the model: either all of it checks, or one notice says what does not.
  const checkLine = (): ReactNode => {
    if (!shown) return null;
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
    // A saved memo is read against the model as it stands, like a written one; with no key it cannot be written again.
    if (!written && changed.length > 0) {
      parts.push(
        `The model has changed since this memo was saved: ${changed.length} of its ${figures.length} figures no longer match the tabs and are struck out where they appear; do not rely on them.`,
        "Writing a new memo needs an Anthropic API key. Reset the assumptions to see the memo as it was saved.",
      );
      return (
        <div className="mb-4">
          <Notice tone="warning">{parts.join(" ")}</Notice>
        </div>
      );
    }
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
    parts.push("Write the memo again to bring it up to date.");
    return (
      <div className="mb-4">
        <Notice tone="warning">{parts.join(" ")}</Notice>
      </div>
    );
  };

  const sourceLine = shown
    ? written
      ? "Source: the figures in this app's other tabs as they stood when the memo was written; each figure in the memo is read against them as they stand now."
      : "Source: the figures in this app's other tabs, on the starting assumptions. Each figure in the memo is looked up among them."
    : "Source: the figures in this app's other tabs. Nothing is sent to Claude until you ask for the memo.";

  const words = facts.filter((fact) => !fact.source);
  // Stale: two columns, what Claude was given and what the model says now. The Moved mark keeps its one meaning
  // (moved by the last edit); a figure that differs between the columns is visible as two different figures.
  const given = stale && written?.facts ? written.facts : null;
  const rows = factRows(facts, given);

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={
          shown
            ? undefined
            : "Claude writes a short note from the results in the other tabs. It is given those figures and nothing else, and the app then finds every figure in the note among them."
        }
        actions={
          noKey ? undefined : (
            <TextButton onClick={write} disabled={working}>
              {working ? "Writing the memo" : written ? "Write it again" : "Write the memo"}
            </TextButton>
          )
        }
        source={sourceLine}
      >
        <div aria-busy={working} className="max-w-[68ch]">
          {/* Read out when the state changes: writing started, the memo arrived, or it failed. */}
          <p role="status" aria-live="polite" className={working ? "mb-4 text-ink-2" : "sr-only"}>
            {working
              ? `Claude is writing the memo from the ${facts.length} figures and notes below.`
              : written
                ? `The memo is written: ${figures.length} figures, ${struck.length === 0 ? "all found in the model's results" : `${struck.length} not found`}.`
                : ""}
          </p>
          {problem && (
            <div className="mb-4">
              <Notice tone="error">{problem}</Notice>
            </div>
          )}
          {noKey && (
            <div className="mb-4">
              <Notice>
                Writing a memo uses Claude, and this copy of the app has no Anthropic API key.{" "}
                {example
                  ? "Below is a memo saved earlier for this company on its starting assumptions; it does not follow changes you make."
                  : "No memo was saved for this company. The figures a memo would be written from are listed below."}
              </Notice>
            </div>
          )}
          {shown && reading && (
            <>
              {checkLine()}
              <MemoPage written={shown} reading={reading} company={name} />
            </>
          )}
        </div>
      </Exhibit>

      <Exhibit
        title={`The ${facts.length} figures and notes a memo is written from`}
        description={`This is everything Claude is given. Select a figure to see where it comes from; a figure in the memo that is not here is struck out.${given ? " The model has changed since the memo was written, so what Claude was given stands beside what the model says now." : ""}`}
        source="Source: computed by this app from the company's filings and the assumptions in each tab."
      >
        <div className="max-w-[60rem]">
          <Sheet id="memo-facts" caption="The figures given to Claude" unit="Figure" columns={given ? STALE_COLUMNS : FIGURES_COLUMN} rows={rows} />
        </div>
        {words.length > 0 && (
          <div className="mt-5 max-w-[78ch]">
            <h3 className="mb-1 font-semibold text-ink">Given in words</h3>
            <dl className="text-table">
              {words.map((fact, i) => (
                <div key={`${fact.label}-${i}`} className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)] gap-x-6 border-b border-rule py-1">
                  <dt className="text-ink-2">{fact.label}</dt>
                  <dd className="text-ink">{fact.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </Exhibit>
    </>
  );
}
