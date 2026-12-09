"use client";

import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import type { PeerSuggestion } from "@/data/universe/directory";

/** At most this many suggestions show at once; typing narrows the rest. */
const VISIBLE = 12;

let saved: Promise<PeerSuggestion[]> | null = null;

/** The companies with saved figures, fetched once per page and shared by every field. */
function loadSuggestions(): Promise<PeerSuggestion[]> {
  saved ??= fetch("/api/peers")
    .then((response) => (response.ok ? (response.json() as Promise<{ peers: PeerSuggestion[] }>) : { peers: [] }))
    .then((body) => body.peers)
    .catch(() => {
      saved = null;
      return [];
    });
  return saved;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The suggestions for what is typed, best first: the exact ticker, tickers that
 * start with it, names with a word that starts with it, then names that contain
 * it; with nothing typed, the companies in the subject's own business. Within
 * each, the subject's sub-industry, then its sector, comes first.
 */
export function rankPeers(all: readonly PeerSuggestion[], query: string, subject: string, exclude: readonly string[]): { shown: PeerSuggestion[]; more: number } {
  const own = all.find((entry) => entry.ticker === subject);
  const skip = new Set([subject, ...exclude]);
  const near = (entry: PeerSuggestion): number =>
    own?.group && entry.group === own.group ? 0 : own?.sector && entry.sector === own.sector ? 1 : 2;
  const needle = query.trim().toUpperCase();
  const wordStart = needle ? new RegExp(`(?:^|[^A-Z0-9])${escape(needle)}`) : null;
  const ranked: { entry: PeerSuggestion; rank: number; near: number }[] = [];
  for (const entry of all) {
    if (skip.has(entry.ticker)) continue;
    const name = entry.name.toUpperCase();
    const rank = !needle
      ? 0
      : entry.ticker === needle
        ? 0
        : entry.ticker.startsWith(needle)
          ? 1
          : wordStart!.test(name)
            ? 2
            : name.includes(needle)
              ? 3
              : -1;
    if (rank >= 0) ranked.push({ entry, rank, near: near(entry) });
  }
  // With nothing typed, only the companies near the subject are offered, if there are any.
  const pool = !needle && ranked.some((item) => item.near < 2) ? ranked.filter((item) => item.near < 2) : ranked;
  pool.sort((a, b) => a.rank - b.rank || a.near - b.near || a.entry.ticker.localeCompare(b.entry.ticker));
  return { shown: pool.slice(0, VISIBLE).map((item) => item.entry), more: Math.max(0, pool.length - VISIBLE) };
}

interface PeerFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** A suggestion was chosen: add it. */
  onPick: (ticker: string) => void;
  subject: string;
  exclude: readonly string[];
  invalid: boolean;
  describedBy?: string;
}

/**
 * The ticker field for adding a peer, with the saved companies as suggestions
 * beneath it, a dozen at most. Arrows move through them and Enter adds the one
 * marked; with none marked, Enter adds what was typed.
 */
export function PeerField({ value, onChange, onPick, subject, exclude, invalid, describedBy }: PeerFieldProps) {
  const listId = useId();
  const [all, setAll] = useState<PeerSuggestion[] | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (!open || all) return;
    let live = true;
    void loadSuggestions().then((peers) => {
      if (live) setAll(peers);
    });
    return () => {
      live = false;
    };
  }, [open, all]);

  const { shown, more } = useMemo(() => rankPeers(all ?? [], value, subject, exclude), [all, value, subject, exclude]);
  const showList = open && all !== null && (shown.length > 0 || value.trim() === "");
  const current = showList && active >= 0 && active < shown.length ? active : -1;

  const pick = (ticker: string): void => {
    setOpen(false);
    setActive(-1);
    onPick(ticker);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, -1));
    } else if (event.key === "Enter" && current >= 0) {
      event.preventDefault();
      pick(shown[current]!.ticker);
    } else if (event.key === "Escape" && showList) {
      // The list closes; the field keeps the focus and what was typed.
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <>
      <input
        id="add-peer"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
        value={value}
        onChange={(event) => {
          onChange(event.target.value.toUpperCase());
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Ticker or name"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className="h-7 w-32 rounded-control border border-field-border bg-paper px-2 font-semibold text-ink uppercase placeholder:font-normal placeholder:text-ink-3 placeholder:normal-case aria-invalid:border-error aria-invalid:bg-error-tint"
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Companies with saved figures"
          tabIndex={-1}
          className="absolute top-full right-0 z-40 mt-1 w-80 rounded-control border border-rule-strong bg-paper py-1 text-ink shadow-[0_8px_24px_-8px_var(--float-shadow)] max-[47.5rem]:right-auto max-[47.5rem]:left-0 max-[47.5rem]:w-[min(20rem,calc(100vw-2rem))]"
        >
          {value.trim() === "" && shown.length > 0 && (
            <li role="presentation" className="px-3 pt-1 pb-1.5 text-note text-ink-3">
              Saved companies nearest its industry; type to find any other
            </li>
          )}
          {shown.map((entry, i) => (
            <li
              key={entry.ticker}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              // The field keeps the focus, so the choice is taken before the blur.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(entry.ticker);
              }}
              onMouseEnter={() => setActive(i)}
              className={`grid cursor-pointer grid-cols-[3.75rem_minmax(0,1fr)] items-baseline gap-2 px-3 py-1 ${i === current ? "bg-claret-tint" : ""}`}
            >
              <span className="font-semibold">{entry.ticker}</span>
              <span className="truncate text-ink-2">{entry.name}</span>
            </li>
          ))}
          {shown.length === 0 && (
            <li role="presentation" className="px-3 py-1.5 text-ink-2">
              Type a ticker or a name.
            </li>
          )}
          {more > 0 && (
            <li role="presentation" className="px-3 pt-1.5 pb-1 text-note text-ink-3">
              {more} more {value.trim() ? (more === 1 ? "matches" : "match") : "near its industry"}; type to narrow the list.
            </li>
          )}
        </ul>
      )}
    </>
  );
}
