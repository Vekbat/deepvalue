"use client";

import { ArrowUp, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSelection, useShell } from "./ShellContext";
import type { FigureSource } from "@/workspace/store";
import type { Term } from "@/workspace/terms";

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const formatDate = (iso: string): string => dateFormat.format(new Date(`${iso}T00:00:00Z`));

const KIND_LABEL: Record<FigureSource["kind"], string> = {
  reported: "Reported in a filing",
  document: "Read from the uploaded report",
  derived: "Derived from reported figures",
  market: "Market price",
  estimated: "Estimated: the filings do not state this line",
  input: "Assumption",
  entry: "Entered by you",
  stored: "Stored with a dated memo",
  model: "Computed by the model",
  missing: "Not available",
};

/** A term set in its own source form, as the same figure is in a table. */
const TERM_FORM: Record<Term["form"], string> = {
  reported: "text-sourced",
  market: "text-sourced",
  derived: "italic",
  estimated: "italic",
  input: "text-input border-b border-dotted border-current",
  model: "",
};

/** The sum behind a figure, as a calculator's tape: each term applied to the running result, then the result. */
function Tape({ terms, result, label }: { terms: Term[]; result: string; label: string }) {
  return (
    <table className="figures mt-3 w-full text-table">
      <caption className="sr-only">How the figure is computed</caption>
      <tbody>
        {terms.map((entry, i) => (
          <tr key={`${entry.label}-${i}`} className="align-baseline">
            <td aria-hidden className="w-4 pr-1 text-ink-2">{entry.op ?? ""}</td>
            <th scope="row" className="text pr-2 text-left font-normal text-ink-2">
              {entry.op ? <span className="sr-only">{OP_WORD[entry.op]} </span> : null}
              {entry.label}
            </th>
            <td className="text-right whitespace-nowrap">
              <span className={TERM_FORM[entry.form]}>{entry.display}</span>
            </td>
          </tr>
        ))}
        <tr className="border-t border-ink align-baseline">
          <td aria-hidden className="pr-1 text-ink-2">=</td>
          <th scope="row" className="text pr-2 text-left font-semibold">
            <span className="sr-only">equals </span>
            {label}
          </th>
          <td className="text-right font-semibold whitespace-nowrap">{result}</td>
        </tr>
      </tbody>
    </table>
  );
}

const OP_WORD: Record<NonNullable<Term["op"]>, string> = { "+": "plus", "−": "minus", "×": "times", "÷": "divided by" };

/**
 * The sources panel in the page's shell: beside the work area where there is room, otherwise a sheet that rises from
 * the foot when a figure is selected, with a bar naming it until then. While the sheet is open its height is given to
 * the page as scroll padding, so a figure moved to by keyboard or chosen near the foot is never left under it.
 */
export function SourcesColumn({ headline, readOnly = false, overview }: { headline: string | null; readOnly?: boolean; overview?: React.ReactNode }) {
  const hasSelection = useSelection((state) => state.selected !== null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = sheet.current;
    const root = document.documentElement;
    if (!box) return;
    const measure = (): void => {
      const covering = hasSelection && getComputedStyle(box).position === "fixed";
      const height = covering ? box.offsetHeight : 0;
      root.style.scrollPaddingBottom = height ? `${height + 16}px` : "";
      root.style.setProperty("--sheet-h", `${height}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      root.style.scrollPaddingBottom = "";
      root.style.removeProperty("--sheet-h");
    };
  }, [hasSelection]);

  return (
    <>
      <div
        ref={sheet}
        data-open={hasSelection || undefined}
        className={`sources-sheet sticky top-0 h-dvh max-[73.75rem]:fixed max-[73.75rem]:inset-x-0 max-[73.75rem]:top-auto max-[73.75rem]:bottom-0 max-[73.75rem]:z-40 max-[73.75rem]:h-auto max-[73.75rem]:max-h-[46dvh] max-[73.75rem]:border-t max-[73.75rem]:border-rule-strong max-[73.75rem]:shadow-[0_-12px_32px_-12px_var(--float-shadow)] ${
          hasSelection ? "" : "max-[73.75rem]:hidden"
        }`}
      >
        {!hasSelection && overview ? overview : <SourcesPanel readOnly={readOnly} />}
      </div>
      {/* The bar stays under the sheet, so the foot of the screen is never empty while the sheet arrives; covered, it is out of reach. */}
      <SourcesDock headline={headline} covered={hasSelection} />
    </>
  );
}

/**
 * Below the width where the panel sits beside the page, it rises as a sheet only when a figure is selected.
 * Until then this bar at the foot of the screen says it is there, and opens it on the view's headline figure.
 */
export function SourcesDock({ headline, covered = false }: { headline: string | null; covered?: boolean }) {
  const open = (): void => {
    // Cell ids hold only letters, digits, dashes and slashes, so they sit in a quoted attribute selector as they are.
    const cells = headline ? document.querySelectorAll<HTMLButtonElement>(`[data-cell-id^="${headline}"]`) : null;
    const target = cells && cells.length > 0 ? cells[cells.length - 1] : document.querySelector<HTMLButtonElement>("button.cell[data-cell-id]");
    target?.scrollIntoView({ block: "center" });
    target?.click();
  };
  return (
    <button
      type="button"
      onClick={open}
      aria-hidden={covered || undefined}
      tabIndex={covered ? -1 : undefined}
      inert={covered || undefined}
      className="fixed inset-x-0 bottom-0 z-30 flex h-10 items-center justify-between border-t border-rule-strong bg-panel px-4 text-left min-[73.8125rem]:hidden"
    >
      <span className="min-w-0 truncate">
        <span className="font-semibold">Sources</span>
        <span className="text-ink-2"> · select any figure to see where it comes from</span>
      </span>
      <ArrowUp aria-hidden size={15} strokeWidth={1.75} className="text-ink-2" />
    </button>
  );
}

/** The selected figure in the panel, set in its table form. */
const PANEL_FORM: Record<FigureSource["kind"], string> = {
  reported: "text-sourced",
  document: "text-sourced",
  market: "text-sourced",
  derived: "italic",
  estimated: "italic",
  input: "text-input border-b border-dotted border-current",
  entry: "",
  stored: "",
  model: "",
  missing: "text-ink-3",
};

/** True where the panel sits beside the page; false where it rises as a sheet. */
function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 73.8125rem)");
    const update = (): void => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

function SourceDetail({ source, result, label }: { source: FigureSource; result: string; label: string }) {
  switch (source.kind) {
    case "reported":
      return (
        <dl className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1.5">
          <dt className="text-ink-3">Filing</dt>
          <dd>
            Form {source.form}, filed {formatDate(source.filed)}
          </dd>
          <dt className="text-ink-3">Period</dt>
          <dd>{source.start ? `${formatDate(source.start)} to ${formatDate(source.end)}` : `At ${formatDate(source.end)}`}</dd>
          <dt className="text-ink-3">Tag</dt>
          {/* A figure read from the filing's own XBRL names its concepts with their prefixes. */}
          <dd className="break-all">{source.tag.includes(":") ? source.tag : `us-gaap:${source.tag}`}</dd>
          {source.note && (
            <>
              <dt className="text-ink-3">Note</dt>
              <dd>The tag {source.note}.</dd>
            </>
          )}
          <dt className="sr-only">Link</dt>
          <dd className="col-span-2 mt-1">
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-claret underline hover:no-underline max-[73.75rem]:min-h-11"
            >
              Open the filing on sec.gov
              <ExternalLink aria-hidden size={13} strokeWidth={1.75} />
            </a>
          </dd>
        </dl>
      );
    case "document":
      return (
        <>
          <dl className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-ink-3">Report</dt>
            <dd className="break-words">{source.fileName}</dd>
            <dt className="text-ink-3">Where</dt>
            <dd>{source.location}</dd>
            <dt className="text-ink-3">Line</dt>
            <dd>{source.label}</dd>
            {source.note && (
              <>
                <dt className="text-ink-3">Note</dt>
                <dd>{source.note[0]!.toUpperCase() + source.note.slice(1)}.</dd>
              </>
            )}
          </dl>
          <blockquote className="mt-3 border-l-2 border-rule pl-3 text-ink-2 break-words">{source.quote}</blockquote>
          <p className="mt-2 text-ink-3">
            AI read this figure from the report. The passage was then found in the report&rsquo;s text and checked to contain the number.
          </p>
        </>
      );
    case "derived":
    case "model":
      return (
        <>
          <p>{source.formula}</p>
          {source.terms && source.terms.length > 0 && <Tape terms={source.terms} result={result} label={label} />}
        </>
      );
    case "market":
      return (
        <p>
          Share price from {source.source}
          {source.asOf ? `, ${formatDate(source.asOf)}` : ""}.
        </p>
      );
    case "estimated":
      return (
        <>
          <p>{source.caveat}</p>
          <p className="mt-2 text-ink-2">{source.formula}</p>
          {source.terms && source.terms.length > 0 && <Tape terms={source.terms} result={result} label={label} />}
        </>
      );
    case "input":
      return (
        <>
          <p>{source.basis}</p>
          {source.overrides && (
            <p className="mt-2 text-ink-2">
              This entire row is separate from Financials for every forecast year in the {source.overrides === "dcf" ? "DCF" : "LBO"}. Choose “Use the shared values” to reconnect all overridden rows.
            </p>
          )}
        </>
      );
    case "entry":
    case "stored":
      return <p>{source.note}</p>;
    case "missing":
      return <p>{source.reason}</p>;
  }
}

const LEGEND: { sample: string; className: string; meaning: string; ring?: boolean }[] = [
  { sample: "1,234", className: "text-sourced", meaning: "Read from a filing or a market data source" },
  { sample: "1,234", className: "text-ink italic", meaning: "Derived from the filings" },
  { sample: "1,234", className: "text-ink italic", meaning: "Estimated: not stated in the filings", ring: true },
  { sample: "1,234", className: "text-ink", meaning: "Computed by a model" },
  { sample: "1,234", className: "text-input border-b border-dotted border-current", meaning: "An assumption you can edit" },
  { sample: "1,234", className: "text-input border-b border-solid border-current", meaning: "Changed for one model only" },
  { sample: "—", className: "text-ink-3", meaning: "Not available" },
];

/**
 * Where the selected figure comes from. A hairline runs from the figure to this
 * panel, so the link between a number and its source is drawn, not implied.
 */
/** `readOnly` is for a page where nothing can be edited: its legend and keys name only what occurs there. */
export function SourcesPanel({ readOnly = false }: { readOnly?: boolean }) {
  const { store } = useShell();
  const selected = useSelection((state) => state.selected);
  const wide = useWide();

  // Esc clears the selection, and with it the sheet on a narrow screen, unless a field or a menu is taking the key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (store.getState().selected) store.getState().select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  return (
    <aside aria-label="Sources" className="flex h-full flex-col border-l border-rule bg-panel max-[73.75rem]:h-auto max-[73.75rem]:max-h-[calc(46dvh-1px)]">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-rule px-4">
        <h2 className="mr-auto text-ui font-semibold">Sources</h2>
        {!readOnly && selected?.editable && (
          <button
            type="button"
            className="mr-2 min-h-11 px-3 font-semibold text-input hover:underline"
            onClick={() => {
              const button = document.querySelector<HTMLButtonElement>(`button.cell[data-cell-id="${CSS.escape(selected.id)}"][aria-pressed="true"]`);
              button?.dispatchEvent(new Event("edit-figure"));
            }}
          >
            Edit
          </button>
        )}
        {selected && (
          <button
            type="button"
            onClick={() => store.getState().select(null)}
            className="-mr-1.5 grid size-7 place-items-center rounded-control text-ink-2 hover:bg-panel-strong hover:text-ink max-[73.75rem]:size-11"
            aria-label="Clear the selected figure"
          >
            <X aria-hidden size={15} strokeWidth={1.75} />
          </button>
        )}
      </header>

      {/* One region, always there, says in a line what was selected and where it comes from; the panel below it is not read out whole on every move. */}
      <p aria-live="polite" className="sr-only">
        {selected ? `${selected.label}${selected.period ? `, ${selected.period}` : ""}: ${selected.display}. ${KIND_LABEL[selected.source.kind]}.` : ""}
      </p>
      {/* In the bottom sheet, details and the expandable legend share one scroll region under the fixed header. */}
      <div key={selected?.id} className="contents max-[73.75rem]:block max-[73.75rem]:min-h-0 max-[73.75rem]:overflow-y-auto max-[73.75rem]:overscroll-contain max-[73.75rem]:pb-[env(safe-area-inset-bottom)]">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {selected ? (
            // Filing tags and formulas can be one long unbroken word; they wrap wherever they must to stay in the panel.
            <div className="source-settle [overflow-wrap:anywhere]">
              <p className="text-ink-2">
                {selected.label}
                {selected.period ? `, ${selected.period}` : ""}
              </p>
              {/* The figure keeps the form it has in its table, so the panel never loses what the table said. */}
              <p id="source-anchor" className="figures mt-0.5 text-title leading-tight font-semibold">
                <span className={PANEL_FORM[selected.source.kind]}>{selected.display}</span>
                {selected.source.kind === "estimated" && <span aria-hidden className="ml-1 inline-block size-2 rounded-full border border-current align-middle" />}
              </p>
              <p className="mt-4 mb-2 border-t border-rule-strong pt-2 font-semibold">{KIND_LABEL[selected.source.kind]}</p>
              <SourceDetail source={selected.source} result={selected.display} label={selected.label} />
            </div>
          ) : (
            <p className="max-w-[32ch] text-ink-2">
              Select any figure to see where it comes from: the filing and tag it was reported under, or the formula
              that produced it.
            </p>
          )}
        </div>

        {/* Beside the page the legend is always open; as a sheet over the page it folds away behind its heading. */}
        <details open={wide} className="group shrink-0 border-t border-rule px-4 py-3">
          {/* Beside the page the heading cannot fold the legend away: not by a key either, as nothing would reopen it. */}
          <summary
            tabIndex={wide ? -1 : undefined}
            onClick={(event) => {
              if (wide) event.preventDefault();
            }}
            className="mb-1.5 cursor-pointer list-none text-note font-semibold text-ink-2 min-[73.8125rem]:pointer-events-none min-[73.8125rem]:cursor-default">
            How figures are marked
            <ChevronRight aria-hidden size={13} strokeWidth={1.75} className="ml-0.5 inline-block align-[-2px] transition-transform group-open:rotate-90 min-[73.8125rem]:hidden" />
          </summary>
          <ul className="space-y-1 text-note">
            {LEGEND.filter((entry) => !readOnly || entry.meaning !== "Changed for one model only").map((entry) => (
              <li key={entry.meaning} className="grid grid-cols-[3.25rem_1fr] items-baseline gap-2">
                <span className="figures relative pr-2 text-right text-table">
                  <span className={entry.className}>{entry.sample}</span>
                  {entry.ring && <span aria-hidden className="absolute top-1/2 right-0 -mt-[0.15625rem] size-[0.3125rem] rounded-full border border-ink" />}
                </span>
                <span className="text-ink-2">{entry.meaning}</span>
              </li>
            ))}
            {!readOnly && (
              <li className="grid grid-cols-[3.25rem_1fr] items-baseline gap-2">
                <span className="figures relative pr-2 text-right text-table">
                  <span aria-hidden className="mr-1 inline-block size-1 bg-moved align-middle" />
                  <span className="text-ink">1,234</span>
                </span>
                <span className="text-ink-2">Moved by your last edit</span>
              </li>
            )}
          </ul>
          <p className="mt-2 text-note text-ink-3">
            {readOnly
              ? "Keys: arrows move between figures, Esc clears, ⌘K searches."
              : "Keys: arrows move between figures, Enter edits, Esc cancels or clears, ⌘Z undoes, ⌘K searches."}
          </p>
        </details>
      </div>
    </aside>
  );
}

interface LeaderGeometry {
  path: string;
  length: number;
  /** False for the figure a view opens on: that line is simply there. A figure the reader picks draws in. */
  drawIn: boolean;
}

/**
 * The hairline from the selected figure to its entry in the sources panel.
 * Drawn only while both ends are on screen.
 */
export function Leader({ scrollContainer, view }: { scrollContainer: React.RefObject<HTMLElement | null>; view: string }) {
  const selectedId = useSelection((state) => state.selected?.id ?? null);
  const { recompute: results } = useShell();
  const [geometry, setGeometry] = useState<LeaderGeometry | null>(null);
  // The first figure a line is drawn to in each view is the one that view opened on.
  const openedOn = useRef<{ view: string; id: string | null } | null>(null);

  // Measured on the next frame after anything that can move either end: the
  // selection, a recompute, a resize, or scrolling inside any panel or table.
  useEffect(() => {
    const measure = (): void => {
      // A view's first measure records what it opened on, nothing included, so the first figure picked in a view
      // that opened with no selection is drawn in like every later one.
      if (openedOn.current?.view !== view) openedOn.current = { view, id: selectedId };
      const anchor = document.getElementById("source-anchor");
      const cell = selectedId ? document.querySelector(`[data-cell-id="${CSS.escape(selectedId)}"]`) : null;
      const container = scrollContainer.current;
      if (!anchor || !cell || !container) return setGeometry(null);

      const from = cell.getBoundingClientRect();
      // Where the sources panel rises as a sheet, the line ends at the sheet's top edge, measured where the sheet
      // comes to rest rather than wherever it is in its rise, and never runs under it.
      const sheet = document.querySelector<HTMLElement>(".sources-sheet");
      const sheetTop = sheet && getComputedStyle(sheet).position === "fixed" ? window.innerHeight - sheet.offsetHeight : null;
      const to = anchor.getBoundingClientRect();
      // The visible part of the work area: below the company bar, which stays put, down to the foot of the window or the sheet.
      const area = container.getBoundingClientRect();
      const barBottom = container.previousElementSibling?.getBoundingClientRect().bottom ?? 0;
      const bounds = { top: Math.max(area.top, barBottom), bottom: sheetTop ?? window.innerHeight, left: area.left, right: area.right };
      // No panel on screen, or the figure has scrolled out of view.
      if ((sheetTop === null && to.width === 0) || from.width === 0) return setGeometry(null);
      // The line leaves along the rule under the row, so it never crosses the figures beside it.
      const y1 = from.bottom - 0.5;
      if (y1 < bounds.top + 4 || y1 > bounds.bottom - 4 || from.right < bounds.left || from.right > bounds.right + 1) {
        return setGeometry(null);
      }

      // The line is drawn in the page's own coordinates, so it is part of the page: it prints and
      // captures with it. Each coordinate sits on a half pixel, so the one-pixel stroke fills one
      // row or column of pixels exactly.
      const dx = window.scrollX;
      const dy = window.scrollY;
      const x1 = Math.round(from.right + dx);
      const x2 = Math.round(to.left - 8 + dx);
      const y2 = Math.round(to.top + to.height / 2 + dy) + 0.5;
      const elbow = Math.round(bounds.right - 10 + dx) + 0.5;
      const startY = Math.floor(y1 + dy) + 0.5;
      const end = sheetTop !== null ? Math.round(sheetTop + dy) - 0.5 : y2;
      const next =
        sheetTop !== null
          ? { path: `M${x1} ${startY}H${elbow}V${end}`, length: Math.abs(elbow - x1) + Math.abs(end - startY), drawIn: selectedId !== openedOn.current.id }
          : {
              path: `M${x1} ${startY}H${elbow}V${y2}H${x2}`,
              length: Math.abs(elbow - x1) + Math.abs(y2 - startY) + Math.abs(x2 - elbow),
              drawIn: selectedId !== openedOn.current.id,
            };
      // Scrolling re-measures every frame; the line is only redrawn when it has moved.
      setGeometry((current) => (current && current.path === next.path && current.drawIn === next.drawIn ? current : next));
    };

    let frame = requestAnimationFrame(measure);
    const schedule = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("animationend", schedule, true);

    // Either end can settle after the selection is made: the panel fills in, fonts
    // arrive and widen a column, a table reflows. Each of those measures again.
    const resized = new ResizeObserver(schedule);
    if (scrollContainer.current) resized.observe(scrollContainer.current);
    const panel = document.querySelector('aside[aria-label="Sources"]');
    if (panel) resized.observe(panel);
    const mutated = new MutationObserver(schedule);
    if (panel) mutated.observe(panel, { childList: true, subtree: true, characterData: true });
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) schedule();
    });
    const settle = window.setTimeout(schedule, 250);

    return () => {
      live = false;
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      resized.disconnect();
      mutated.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("animationend", schedule, true);
    };
  }, [selectedId, results, scrollContainer, view]);

  if (!geometry) return null;
  return (
    <svg aria-hidden width={1} height={1} className="pointer-events-none absolute top-0 left-0 z-30 overflow-visible">
      <path
        key={`${selectedId}`}
        d={geometry.path}
        className={geometry.drawIn ? "leader-path" : undefined}
        style={{ "--leader-length": geometry.length } as React.CSSProperties}
        fill="none"
        stroke="var(--claret)"
        strokeWidth={1}
        shapeRendering="crispEdges"
      />
    </svg>
  );
}
