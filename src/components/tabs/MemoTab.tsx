"use client";

import { useMemo } from "react";
import type { Memo, MemoCheck } from "@/ai/memo";
import { savedMemo } from "@/ai/saved";
import { useAiStatus } from "@/components/ai/useAiStatus";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { useKept, useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { memoFacts } from "@/workspace/memoFacts";

interface Written {
  memo: Memo;
  check: MemoCheck;
  model: string;
  /** The facts this memo was written from, to tell when the model has moved on since. */
  factsKey: string;
  savedOn?: string;
}

/** The memo as a page of prose: a headline, a summary, sections, then what to know before relying on it. */
function MemoPage({ written, company }: { written: Written; company: string }) {
  const { memo, check } = written;
  return (
    <article className="max-w-[68ch]">
      {check.unsupported.length === 0 ? (
        <p className="mb-4 text-ink-2">
          {check.figures === 0 ? "This memo states no figures." : `All ${check.figures} figures in this memo were found in the model's results.`} The check
          is made by the app, not by Claude.
        </p>
      ) : (
        <div className="mb-4">
          <Notice tone="warning">
            {check.unsupported.length === 1 ? "One figure" : `${check.unsupported.length} figures`} in this memo{" "}
            {check.unsupported.length === 1 ? "is" : "are"} not in the model&apos;s results: <span className="figures font-semibold">{check.unsupported.join(", ")}</span>.
            Do not rely on {check.unsupported.length === 1 ? "it" : "them"}; write the memo again, or check against the tabs.
          </Notice>
        </div>
      )}
      {/* The headline is the exhibit's title, so the page opens on the summary. */}
      <p className="text-lead leading-relaxed text-ink">{memo.summary}</p>
      {memo.sections.map((section) => (
        <section key={section.heading} className="mt-5">
          <h3 className="font-semibold text-ink">{section.heading}</h3>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph.slice(0, 48)} className="mt-1.5 leading-relaxed text-ink">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
      {memo.caveats.length > 0 && (
        <section className="mt-5 border-t border-rule pt-3">
          <h3 className="font-semibold text-ink">Before relying on this</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 leading-relaxed text-ink-2">
            {memo.caveats.map((caveat) => (
              <li key={caveat.slice(0, 48)}>{caveat}</li>
            ))}
          </ul>
        </section>
      )}
      <p className="mt-5 text-note text-ink-3">
        Written by Claude ({written.model}){written.savedOn ? `, saved ${written.savedOn}` : ""} from {company}&apos;s results in this app. An
        educational tool, not investment advice.
      </p>
    </article>
  );
}

/**
 * A short valuation note written by Claude from the model's own results. Claude
 * is given the figures the app computed and nothing else; afterwards the app
 * looks every figure in the note up among them and flags any that is not there.
 */
export function MemoTab() {
  const { company, subject, quote, results, comps, precedents, notes } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const status = useAiStatus();
  const name = company.identity.name;
  const ticker = company.identity.ticker;

  const facts = useMemo(() => memoFacts({ company, subject, quote, inputs, results, comps, precedents, notes }), [company, subject, quote, inputs, results, comps, precedents, notes]);
  const factsKey = useMemo(() => JSON.stringify(facts), [facts]);

  // Kept by the workspace, not by this view: the memo has to be here still after a visit to another tab,
  // which is when the model is most likely to have changed under it.
  const [written, setWritten] = useKept<Written | null>("memo/written", null);
  const [working, setWorking] = useKept("memo/working", false);
  const [problem, setProblem] = useKept<string | null>("memo/problem", null);

  const write = async (): Promise<void> => {
    if (working) return;
    setWorking(true);
    setProblem(null);
    try {
      const response = await fetch("/api/ai/memo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ company: name, ticker, asOf: new Date().toISOString().slice(0, 10), facts }),
      });
      const body = (await response.json()) as { memo?: Memo; check?: MemoCheck; model?: string; error?: string };
      if (response.ok && body.memo && body.check && body.model) setWritten({ memo: body.memo, check: body.check, model: body.model, factsKey });
      else setProblem(body.error ?? "The memo could not be written. Try again.");
    } catch {
      setProblem("The server could not be reached. Check the connection and try again.");
    } finally {
      setWorking(false);
    }
  };

  const example = savedMemo(ticker);
  const noKey = status.configured === false;
  const shown: Written | null = written ?? (noKey && example ? { ...example, factsKey: "" } : null);
  const stale = written !== null && written.factsKey !== factsKey;

  const title = shown
    ? shown.memo.headline
    : noKey
      ? `No memo can be written for ${name} in this copy of the app`
      : `A valuation memo for ${name}, written from the ${facts.length} figures and notes in this model`;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={
          shown
            ? undefined
            : "Claude writes a short note from the results in the other tabs. It is given those figures and nothing else, and the app then checks every figure in the note against them."
        }
        actions={noKey ? undefined : <TextButton onClick={write}>{working ? "Writing the memo" : written ? "Write it again" : "Write the memo"}</TextButton>}
        source={
          shown
            ? `Source: the figures in this app's other tabs${written ? ", as they stood when the memo was written" : ", on the starting assumptions"}. Each figure in the memo is looked up among them.`
            : "Source: the figures in this app's other tabs. Nothing is sent to Claude until you ask for the memo."
        }
      >
        {problem && (
          <div className="mb-4 max-w-[68ch]">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        {noKey && (
          <div className="mb-4 max-w-[68ch]">
            <Notice>
              Writing a memo uses Claude, and this copy of the app has no Anthropic API key.{" "}
              {example
                ? "Below is a memo saved earlier for this company on its starting assumptions; it does not follow changes you make."
                : "No memo was saved for this company. The figures a memo would be written from are listed below."}
            </Notice>
          </div>
        )}
        {stale && (
          <div className="mb-4 max-w-[68ch]">
            <Notice tone="warning" action={<TextButton onClick={write}>Write it again</TextButton>}>
              The model has changed since this memo was written, so some of its figures may no longer match the tabs.
            </Notice>
          </div>
        )}
        {shown && <MemoPage written={shown} company={name} />}
      </Exhibit>

      <Exhibit
        title={`The ${facts.length} figures and notes a memo is written from`}
        description="This list is everything Claude is given. A figure that is not here cannot be in the memo without being flagged."
        source="Source: computed by this app from the company's filings and the assumptions in each tab."
      >
        <dl className="grid max-w-[60rem] grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-x-6 text-table">
          {facts.map((fact, i) => (
            <div key={`${fact.label}-${i}`} className="col-span-2 grid grid-cols-subgrid border-b border-rule py-1">
              <dt className="text-ink-2">{fact.label}</dt>
              <dd className={/^[$\d(]/.test(fact.value) && fact.value.length < 40 ? "figures text-ink" : "text-ink"}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      </Exhibit>
    </>
  );
}
