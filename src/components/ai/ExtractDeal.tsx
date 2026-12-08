"use client";

import {
  dealFromExtraction,
  FIGURE_LABEL,
  MAX_SOURCE_CHARACTERS,
  STATUS_TEXT,
  type CheckedExtraction,
  type CheckedFigure,
} from "@/ai/dealExtraction";
import { savedExtraction } from "@/ai/saved";
import { Notice, TextButton } from "@/components/ui/Notice";
import { useKept } from "@/components/workspace/WorkspaceProvider";
import type { Deal } from "@/engines/precedents/engine";
import { CONSIDERATION_LABEL } from "@/workspace/deals";
import { useAiStatus } from "./useAiStatus";

interface Answer {
  checked: CheckedExtraction;
  model: string;
  /** Set for a saved example: when it was produced. */
  savedOn?: string;
}

const figureText = (figure: CheckedFigure): string => {
  if (figure.value === null) return "—";
  if (figure.field === "premiumPercent") return `${figure.value}%`;
  if (figure.field === "offerPricePerShare") return `$${figure.value.toFixed(2)}`;
  return figure.value.toLocaleString("en-US", { maximumFractionDigits: 1 });
};

/** One figure Claude read: the value, whether the app found it in the text, and the passage it came from. */
function FigureRow({ figure }: { figure: CheckedFigure }) {
  const found = figure.status === "verified";
  const absent = figure.status === "not-stated";
  return (
    <tr className="align-top">
      <th scope="row" className="py-1.5 pr-4 text-left font-normal text-ink-2">
        {FIGURE_LABEL[figure.field]}
      </th>
      <td className={`figures py-1.5 pr-4 text-right ${absent ? "text-ink-3" : found ? "font-semibold text-ink" : "text-ink-3 line-through"}`}>{figureText(figure)}</td>
      <td className="py-1.5">
        <p className={found || absent ? "text-ink-2" : "font-semibold text-error"}>{STATUS_TEXT[figure.status]}</p>
        {figure.quote && <p className="mt-0.5 text-ink-2 [overflow-wrap:anywhere]">“{figure.quote}”</p>}
        {figure.basis && <p className="mt-0.5 text-note text-ink-3">{figure.basis}</p>}
      </td>
    </tr>
  );
}

function Reading({ answer, onAdd }: { answer: Answer; onAdd?: () => void }) {
  const { extraction, figures, stated, verified } = answer.checked;
  const failed = stated - verified;
  return (
    <div className="mt-4">
      <p className="font-semibold">
        {extraction.target ?? "Target not named"}, acquired by {extraction.acquirer ?? "an acquirer not named"}
        {extraction.announced ? `, announced ${extraction.announced}` : ""}; paid in {CONSIDERATION_LABEL[extraction.consideration].toLowerCase()}
      </p>
      <p className="mt-1 text-ink-2">
        {stated === 0
          ? "The text states none of the figures looked for."
          : failed === 0
            ? `All ${stated} figures returned were found in the text.`
            : `${verified} of ${stated} figures returned were found in the text. The ${failed === 1 ? "one that was not is" : `${failed} that were not are`} struck through and will not be added.`}
      </p>
      <table className="mt-2 w-full max-w-[60rem] border-t border-ink text-table">
        <caption className="sr-only">Figures read from the text, each with the passage it was read from</caption>
        <tbody className="[&>tr]:border-b [&>tr]:border-rule">
          {figures.map((figure) => (
            <FigureRow key={figure.field} figure={figure} />
          ))}
        </tbody>
      </table>
      {extraction.notes && <p className="mt-2 max-w-[78ch] text-ink-2">Note from the reading: {extraction.notes}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {onAdd && <TextButton onClick={onAdd}>Add this deal to the table</TextButton>}
        <p className="text-note text-ink-3">
          Read by Claude ({answer.model}){answer.savedOn ? `, saved ${answer.savedOn}` : ""}. Every figure was then checked against the text by
          the app, not by the model.
        </p>
      </div>
    </div>
  );
}

let extractedCounter = 0;

/**
 * Reads the terms of a deal out of pasted announcement text. Claude returns
 * each figure with the passage it read it from; the app checks the passage is
 * in the text and holds the number, and only then lets the figure into the
 * table.
 */
export function ExtractDeal({ onAdd }: { onAdd: (deal: Deal) => void }) {
  const status = useAiStatus();
  // Kept by the workspace, so a pasted announcement and its reading survive a visit to another tab.
  const [text, setText] = useKept("reader/text", "");
  const [working, setWorking] = useKept("reader/working", false);
  const [problem, setProblem] = useKept<string | null>("reader/problem", null);
  const [answer, setAnswer] = useKept<Answer | null>("reader/answer", null);
  const [added, setAdded] = useKept("reader/added", false);
  const example = savedExtraction();

  const read = async (): Promise<void> => {
    if (working) return;
    setWorking(true);
    setProblem(null);
    setAnswer(null);
    setAdded(false);
    try {
      const response = await fetch("/api/ai/extract-deal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const body = (await response.json()) as { checked?: CheckedExtraction; model?: string; error?: string };
      if (response.ok && body.checked && body.model) setAnswer({ checked: body.checked, model: body.model });
      else setProblem(body.error ?? "The text could not be read. Try again.");
    } catch {
      setProblem("The server could not be reached. Check the connection and try again.");
    } finally {
      setWorking(false);
    }
  };

  const add = (): void => {
    if (!answer) return;
    extractedCounter += 1;
    onAdd(dealFromExtraction(answer.checked, `read-${Date.now().toString(36)}-${extractedCounter}`, `Read by Claude (${answer.model}) from pasted announcement text; each figure found in the text`));
    setAdded(true);
  };

  if (status.configured === false) {
    return (
      <div>
        <Notice>
          Reading a deal from an announcement uses Claude, and this copy of the app has no Anthropic API key, so it cannot
          read new text. {example ? "Below is a saved example of what it returns." : "Enter deals in the form above, or import a CSV file."}
        </Notice>
        {example && (
          <>
            <p className="mt-4 mb-1 font-semibold">The text that was read (an announcement invented for this example)</p>
            <p className="max-h-40 max-w-[78ch] overflow-y-auto border border-rule bg-panel px-3 py-2 whitespace-pre-wrap text-ink-2">{example.text}</p>
            <Reading answer={{ checked: example.checked, model: example.model, savedOn: example.savedOn }} />
          </>
        )}
      </div>
    );
  }

  const tooLong = text.length > MAX_SOURCE_CHARACTERS;
  return (
    <div>
      <label htmlFor="announcement-text" className="mb-1 block text-note text-ink-2">
        Announcement text <span className="text-ink-3">· paste the press release or the summary of terms</span>
      </label>
      <textarea
        id="announcement-text"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setProblem(null);
        }}
        rows={6}
        spellCheck={false}
        aria-invalid={tooLong || problem !== null}
        aria-describedby={problem ? "announcement-problem" : undefined}
        className="block w-full max-w-[60rem] rounded-control border border-rule-strong bg-paper px-2 py-1.5 text-ink placeholder:text-ink-3 aria-invalid:border-error"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <TextButton onClick={read}>{working ? "Reading the text" : "Read the terms"}</TextButton>
        <p className="text-note text-ink-3">
          {tooLong
            ? `That is ${text.length.toLocaleString("en-US")} characters; the limit is ${MAX_SOURCE_CHARACTERS.toLocaleString("en-US")}. Paste the announcement, not the whole filing.`
            : "The text is sent to Claude through this app's server. A figure is kept only if the passage it was read from is found in the text."}
        </p>
      </div>
      {problem && (
        <div id="announcement-problem" className="mt-3 max-w-[60rem]">
          <Notice tone="error">{problem}</Notice>
        </div>
      )}
      {answer && <Reading answer={answer} onAdd={added ? undefined : add} />}
      {added && <p className="mt-2 text-ink-2">Added to the table above, with the figures that were found in the text. Fill in or correct the rest there.</p>}
    </div>
  );
}
