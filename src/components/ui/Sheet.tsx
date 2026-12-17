"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { editableText, formatFigure, parseFigureEdit, type FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { PHONE } from "@/components/hooks/usePhone";
import { CompanyLogo } from "./CompanyLogo";

export interface SheetColumn {
  key: string;
  label: string;
  /** A projected period, as opposed to a reported one. */
  projected?: boolean;
  /** The column of the assumption in use, in a sensitivity table. */
  base?: boolean;
  /** A column of words, not figures: set left. */
  text?: boolean;
}

export interface SheetCell {
  value: number | null;
  kind: FigureKind;
  decimals?: number;
  source: FigureSource;
  /** Present when the figure can be edited in place. */
  onEdit?: (value: number) => void;
  /** Smallest and largest values the cell accepts, in the cell's own unit (0.05 for 5%). */
  min?: number;
  max?: number;
  /** Why the range is what it is, when that is not obvious: "it must stay below WACC, 7.06%". */
  rangeNote?: string;
  /** The cell at the assumptions in use, in a sensitivity table: the one the others are read against. */
  base?: boolean;
  /** Words to show in place of a figure: a name or a date. Set with a null value. */
  text?: string;
  /** A figure already written out, shown as a figure (right-aligned, narrow). Set with a null value. */
  display?: string;
}

export interface SheetRow {
  key: string;
  label: string;
  style?: "section" | "total" | "ratio" | "indent";
  /** One entry per column; null leaves the cell empty. Omitted for a section heading. */
  cells?: (SheetCell | null)[];
  /** Shown after the label, e.g. a tag saying the row is overridden. */
  labelExtra?: ReactNode;
  /** A company the row stands for: its logo is drawn ahead of the label. */
  logo?: { ticker: string; name: string };
  /** Reference marks keyed to the notes at the foot of the exhibit. */
  marks?: string[];
}

interface SheetProps {
  /** Unique on the page; part of every cell's identity. */
  id: string;
  /** What the table is, for assistive technology. */
  caption: string;
  /** Shown above the row labels, e.g. "$ in millions". */
  unit?: string;
  columns: SheetColumn[];
  rows: SheetRow[];
  /** The same table on the inputs before the last edit. Cells that differ are marked as moved. */
  previousRows?: SheetRow[] | null;
  /** For a table with many columns: gives less of the width to the row labels. */
  compact?: boolean;
  /** On a narrow screen, open scrolled to the last columns (the latest periods), with the labels kept in view. */
  startAtEnd?: boolean;
}

const cellId = (sheetId: string, rowKey: string, columnKey: string): string => `${sheetId}/${rowKey}/${columnKey}`;

const columnClass = (column: SheetColumn): string | undefined =>
  [column.projected ? "projected" : "", column.base ? "base" : "", column.text ? "text-column" : ""].filter(Boolean).join(" ") || undefined;

/** A figure inside a sentence: a negative is written with a minus sign, not in accounting parentheses. */
const inProse = (text: string): string => (/^\(.*\)$/.test(text) ? `−${text.slice(1, -1)}` : text);

function moved(now: number | string | null, before: number | string | null | undefined): boolean {
  if (before === undefined) return false;
  if (typeof now === "string" || typeof before === "string") return now !== before;
  if (now === null || before === null) return now !== before;
  return Math.abs(now - before) > Math.max(Math.abs(before), 1e-9) * 1e-9;
}

/** What a figure's form says, spoken: the forms are told by type and colour on screen, and in words here. */
const SPOKEN_FORM: Record<FigureSource["kind"], string> = {
  reported: ", reported in a filing",
  document: ", read from the uploaded report",
  market: ", a market price",
  derived: ", derived from filed figures",
  estimated: ", estimated",
  input: ", an assumption",
  entry: ", entered by you",
  stored: ", stored with a dated memo",
  model: "",
  missing: ", not available",
};

/**
 * How far a table must overflow before it scrolls; less than this sits in the page's gutter. A phone's
 * gutter is too narrow for that, so there any overflow scrolls rather than widening the page.
 */
const SCROLL_THRESHOLD = 24;

export function Sheet({ id, caption, unit, columns, rows, previousRows, compact, startAtEnd }: SheetProps) {
  const selectedId = useSelection((state) => state.selected?.id ?? null);
  const selectionIsHere = selectedId?.startsWith(`${id}/`) ?? false;

  const previousValues = useMemo(() => {
    if (!previousRows) return null;
    const values = new Map<string, number | string | null>();
    for (const row of previousRows) {
      row.cells?.forEach((cell, i) => {
        const column = columns[i];
        if (cell && column) values.set(cellId(id, row.key, column.key), cell.display ?? cell.value);
      });
    }
    return values;
  }, [previousRows, columns, id]);

  // A table that fits does not scroll, so its header sticks to the page under the company bar as the rows go by.
  // A table much wider than the page scrolls sideways: its edges fade while columns lie beyond them, and the
  // fade on the left starts after the row labels, which stay pinned. Until the table is measured (as the server
  // renders it, and before hydration) it is taken to scroll, so a wide table never widens the page on a phone.
  const scroller = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState<{ scrolls: boolean | null; before: boolean; after: boolean; labelWidth: number }>({
    scrolls: null,
    before: false,
    after: false,
    labelWidth: 0,
  });
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const measure = (): void => {
      const threshold = window.matchMedia(PHONE).matches ? 1 : SCROLL_THRESHOLD;
      const scrolls = box.scrollWidth > box.clientWidth + threshold;
      const labelWidth = box.querySelector("thead th")?.getBoundingClientRect().width ?? 0;
      const next = {
        scrolls,
        before: scrolls && box.scrollLeft > 1,
        after: scrolls && box.scrollLeft + box.clientWidth < box.scrollWidth - 1,
        labelWidth: Math.round(labelWidth),
      };
      setScroll((current) =>
        current.scrolls === next.scrolls && current.before === next.before && current.after === next.after && current.labelWidth === next.labelWidth ? current : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    box.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", measure);
    };
  }, [rows.length, columns.length]);

  // On a phone a statement opens on its latest periods. The wrapper only scrolls once it is known to overflow,
  // so this waits for that, and happens once.
  const opened = useRef(false);
  useEffect(() => {
    const box = scroller.current;
    if (!box || !startAtEnd || !scroll.scrolls || opened.current || !window.matchMedia(PHONE).matches) return;
    opened.current = true;
    box.scrollLeft = box.scrollWidth;
  }, [scroll.scrolls, startAtEnd]);

  // Rows of figures are numbered for arrow-key movement; section headings are skipped.
  const figureRowIndex: number[] = [];
  for (let i = 0, next = 0; i < rows.length; i += 1) {
    figureRowIndex.push(rows[i]!.cells ? next++ : -1);
  }
  // The cell Tab reaches first, until one is selected: the first that holds a figure, so a table whose first row
  // has an empty first column is still reached.
  let firstTabbable: { row: number; column: number } | null = null;
  for (let i = 0; i < rows.length && !firstTabbable; i += 1) {
    const column = columns.findIndex((_, index) => rows[i]!.cells?.[index]);
    if (column >= 0) firstTabbable = { row: figureRowIndex[i]!, column };
  }

  return (
    <div
      ref={scroller}
      className={`sheet-scroll ${scroll.scrolls === false ? "overflow-x-visible" : "overflow-x-auto"}`}
      data-scrolls={scroll.scrolls !== false || undefined}
      data-more-before={scroll.before || undefined}
      data-more-after={scroll.after || undefined}
      style={{ "--label-w": `${scroll.labelWidth}px` } as React.CSSProperties}
    >
      <table className={`sheet figures${compact ? " compact" : ""}`} aria-label={caption}>
        <thead>
          <tr>
            <th scope="col" className="text text-ink-2 font-normal!">
              {unit}
            </th>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={columnClass(column)}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, position) => {
            if (!row.cells) {
              return (
                <tr key={row.key} className="section">
                  <th colSpan={columns.length + 1}>
                    {/* The band's name stays with the pinned labels when the table scrolls sideways. */}
                    <span className="sticky left-3 inline-block">{row.label}</span>
                  </th>
                </tr>
              );
            }
            const rowIndex = figureRowIndex[position]!;
            return (
              <tr key={row.key} className={row.style}>
                <th scope="row">
                  {/* A row with a control beside its label sets the control just after the label (not at the column's far
                      edge), kept on the label's first line when the label wraps. */}
                  <span className={row.labelExtra ? "flex items-start gap-1" : undefined}>
                    <span className={row.logo ? "flex items-center gap-2" : undefined}>
                      {row.logo && <CompanyLogo ticker={row.logo.ticker} name={row.logo.name} className="size-4" />}
                      <span className="text">{row.label}</span>
                      {row.marks && row.marks.length > 0 && (
                        <sup className="note-mark">
                          <span className="sr-only">See note </span>
                          {row.marks.join(",")}
                        </sup>
                      )}
                    </span>
                    {row.labelExtra}
                  </span>
                </th>
                {columns.map((column, columnIndex) => {
                  const cell = row.cells?.[columnIndex] ?? null;
                  const identity = cellId(id, row.key, column.key);
                  return (
                    <td key={column.key} className={columnClass(column)}>
                      {cell && (
                        <FigureCell
                          id={identity}
                          rowLabel={row.label}
                          columnLabel={column.label}
                          cell={cell}
                          row={rowIndex}
                          column={columnIndex}
                          selected={selectedId === identity}
                          tabbable={selectionIsHere ? selectedId === identity : firstTabbable?.row === rowIndex && firstTabbable.column === columnIndex}
                          moved={previousValues ? moved(cell.display ?? cell.value, previousValues.get(identity)) : false}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface FigureCellProps {
  id: string;
  rowLabel: string;
  columnLabel: string;
  cell: SheetCell;
  row: number;
  column: number;
  selected: boolean;
  tabbable: boolean;
  moved: boolean;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

function FigureCell({ id, rowLabel, columnLabel, cell, row, column, selected, tabbable, moved: hasMoved }: FigureCellProps) {
  const { store } = useShell();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<{ text: string; original: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refocus = useRef(false);

  const display = cell.text ?? cell.display ?? formatFigure(cell.value, cell.kind, cell.decimals);
  const editable = cell.onEdit !== undefined;
  const editing = draft !== null;
  const canOpen = editable && !editing;

  // After an edit closes, the cell takes focus back so the keyboard stays in the grid.
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      buttonRef.current?.focus();
    }
  }, [editing]);

  const select = (): void => {
    store.getState().select({ id, label: rowLabel, period: columnLabel, display, editable: canOpen, source: cell.source });
    // A sheet may rise over the foot of the screen as the figure is chosen; once it has, keep the figure above it.
    // Beside a standing panel nothing rises, so the page is left where it is.
    window.setTimeout(() => {
      const sheet = document.querySelector<HTMLElement>(".sources-sheet");
      if (sheet && getComputedStyle(sheet).position === "fixed") buttonRef.current?.scrollIntoView({ block: "nearest" });
    }, 240);
  };

  // When the selected figure is recomputed or edited, the sources panel follows it.
  // Serialized only for the selected cell, the one whose panel it keeps current; not for every cell on every render.
  const sourceKey = selected ? JSON.stringify(cell.source) : "";
  useEffect(() => {
    if (!selected) return;
    const current = store.getState().selected;
    if (current?.id === id && (current.display !== display || current.editable !== canOpen || JSON.stringify(current.source) !== sourceKey)) {
      store.getState().select({ id, label: rowLabel, period: columnLabel, display, editable: canOpen, source: JSON.parse(sourceKey) as FigureSource });
    }
  }, [selected, store, id, rowLabel, columnLabel, display, canOpen, sourceKey]);

  const startEditing = (initial?: string): void => {
    if (!editable) return;
    select();
    setError(null);
    const original = cell.value === null ? "" : editableText(cell.value, cell.kind, cell.decimals);
    setDraft({ text: initial ?? original, original });
  };

  // Only the selected cell listens for the Sources action. Keep the handler
  // and the latest model values here, outside the workspace selection.
  const editFromSources = useEffectEvent(() => {
    buttonRef.current?.scrollIntoView({ block: "center", inline: "nearest" });
    startEditing();
  });
  useEffect(() => {
    if (!selected || !canOpen) return;
    const button = buttonRef.current;
    const edit = () => editFromSources();
    button?.addEventListener("edit-figure", edit);
    return () => button?.removeEventListener("edit-figure", edit);
  }, [selected, canOpen]);

  const stopEditing = (returnFocus: boolean, message: string | null = null): void => {
    refocus.current = returnFocus;
    setDraft(null);
    setError(message);
  };

  const commit = (returnFocus: boolean): void => {
    if (draft === null) return;
    const parsed = parseFigureEdit(draft.text, draft.original, cell.kind, cell.value);
    if (parsed === "unchanged") {
      stopEditing(returnFocus);
      return;
    }
    // A calculated lower bound (e.g. 2.5% + 0.5%) can exceed its exact
    // decimal by a few ulps. Match the exported rate guard's tolerance.
    const tolerance = cell.kind === "percent" ? 1e-12 : 0;
    if (parsed === "invalid" || (cell.min !== undefined && parsed < cell.min - tolerance) || (cell.max !== undefined && parsed > cell.max + tolerance)) {
      const message = parsed === "invalid"
        ? "Use a decimal point, e.g. 5.5."
        : cell.min !== undefined && cell.max !== undefined
          ? `Enter a number from ${inProse(formatFigure(cell.min, cell.kind, cell.decimals))} to ${inProse(formatFigure(cell.max, cell.kind, cell.decimals))}${cell.rangeNote ? `; ${cell.rangeNote}` : ""}.`
          : "Outside the allowed range.";
      if (returnFocus) setError(message);
      else stopEditing(false, message);
      return;
    }
    cell.onEdit?.(parsed);
    stopEditing(returnFocus);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const step = ARROWS[event.key];
    if (step) {
      event.preventDefault();
      const table = event.currentTarget.closest("table");
      // Skip over empty cells in the direction of travel.
      for (let distance = 1; distance < 200; distance += 1) {
        const target = table?.querySelector<HTMLButtonElement>(
          `[data-row="${row + step[0] * distance}"][data-column="${column + step[1] * distance}"]`,
        );
        if (target) {
          target.focus();
          target.scrollIntoView({ block: "nearest" });
          target.click();
          return;
        }
        const anyInLine = table?.querySelector(
          step[0] !== 0 ? `[data-row="${row + step[0] * distance}"]` : `[data-row="${row}"][data-column="${column + step[1] * distance}"]`,
        );
        if (!anyInLine && distance > 40) return;
      }
      return;
    }
    if (!editable) return;
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startEditing();
    } else if (/^[\d.\-(]$/.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Typing a number starts a fresh entry, as in a spreadsheet.
      event.preventDefault();
      startEditing(event.key);
    }
  };

  const errorId = `${id}/error`;
  // A tap on the next cell commits on blur. Leave feedback long enough
  // to read even when the selected cell has moved.
  useEffect(() => {
    if (!error || editing || selected) return;
    const timer = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(timer);
  }, [editing, error, selected]);
  const alert = error && (
    <span id={errorId} role="alert" className="cell-error">
      {error} {editing ? "Esc cancels." : "Value unchanged."}
    </span>
  );

  if (editing) {
    return (
      <>
        {alert}
        <input
          aria-describedby={error ? errorId : undefined}
          className="cell-input figures"
          autoFocus
          inputMode="decimal"
          aria-label={`${rowLabel}, ${columnLabel}`}
          aria-invalid={!!error}
          value={draft.text}
          onFocus={(event) => {
            if (draft.text.length > 1) event.currentTarget.select();
          }}
          onChange={(event) => {
            setDraft({ ...draft, text: event.target.value });
            setError(null);
          }}
          onBlur={() => commit(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit(true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              stopEditing(true);
            }
          }}
        />
      </>
    );
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      className="cell"
      tabIndex={tabbable ? 0 : -1}
      data-cell-id={id}
      data-row={row}
      data-column={column}
      data-source={cell.source.kind}
      data-override={cell.source.kind === "input" && cell.source.overrides ? "true" : undefined}
      data-moved={hasMoved ? "true" : undefined}
      data-base={cell.base ? "true" : undefined}
      data-empty={editable && cell.value === null ? "true" : undefined}
      data-text={cell.text !== undefined ? "true" : undefined}
      title={cell.text !== undefined && cell.text.length > 0 ? cell.text : undefined}
      aria-pressed={selected}
      aria-label={`${rowLabel}, ${columnLabel}: ${display}${SPOKEN_FORM[cell.source.kind]}${cell.source.kind === "input" && cell.source.overrides ? ", changed for one model only" : ""}${hasMoved ? ", moved by your last edit" : ""}${cell.base ? ", the assumptions in use" : ""}${editable ? ", editable" : ""}`}
      onClick={() => {
        setError(null);
        select();
      }}
      onDoubleClick={() => startEditing()}
      onKeyDown={onKeyDown}
    >
      {alert}
      <span className="cell-text">{display}</span>
    </button>
  );
}
