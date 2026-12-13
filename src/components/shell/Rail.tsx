"use client";

import { FileUp, Moon, Search, Sun } from "lucide-react";
import Link from "next/link";
import { ExportButton } from "./ExportButton";
import { useShell } from "./ShellContext";
import { Wordmark } from "@/components/shell/Wordmark";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

export interface ViewLink {
  id: string;
  label: string;
}

interface SearchResult {
  ticker: string;
  name: string;
  /** Set for a company that is listed but does not open: why, in a few words. */
  note?: string;
  /** Set for a company that opens with its default figures under review: a few words saying so. */
  review?: string;
  /** Set for a company valued on a different lens than the DCF: what it is and what it is valued on. */
  lens?: string;
}

/** Company search: type a ticker or a name, pick with the arrow keys, Enter to open. */
export function CompanySearch({ autoFocus = false, variant = "rail" }: { autoFocus?: boolean; variant?: "rail" | "hero" }) {
  const hero = variant === "hero";
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const moved = useRef(false);
  const listId = useId();
  const [query, setQuery] = useState("");
  // Results are kept with the query they answer, so a stale answer is never shown for a newer query.
  const [answer, setAnswer] = useState<{ query: string; results: SearchResult[]; failed: boolean; savedOnly?: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const current = answer?.query === query.trim() ? answer : null;
  const results = current?.results ?? [];
  const failed = current?.failed ?? false;
  const savedOnly = current?.savedOnly ?? false;

  // ⌘K (Ctrl K elsewhere) jumps to search from anywhere. A shortcut with a modifier never fires by accident,
  // for a speech-input user dictating text or anyone typing into the page.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // With nothing typed, the list offers the companies that open at once.
  const needsAnswer = open && !current;
  useEffect(() => {
    const trimmed = query.trim();
    if (!needsAnswer) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as { results: SearchResult[]; savedOnly?: boolean };
        setAnswer({ query: trimmed, results: body.results, failed: false, savedOnly: body.savedOnly });
        setActive(0);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setAnswer({ query: trimmed, results: [], failed: true });
      }
    }, trimmed ? 140 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, needsAnswer]);

  const go = (ticker: string): void => {
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
    router.push(`/company/${encodeURIComponent(ticker)}`);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    moved.current = event.key === "ArrowDown" || event.key === "ArrowUp";
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (results.length ? Math.min(i + 1, results.length - 1) : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = results[active];
      if (choice) go(choice.ticker);
      else if (/^[A-Za-z][A-Za-z0-9.-]{0,9}$/.test(query.trim())) go(query.trim().toUpperCase());
    } else if (event.key === "Escape") {
      // The list closes; the focus stays in the field, where the reader left it.
      setOpen(false);
    }
  };

  const showList = open;
  const suggesting = query.trim() === "";

  // The company the list is on, announced for a page that can show it before it is opened (the first page's map). The
  // page scrolls to it only when the reader moved to it with the arrow keys, not while the list follows their typing.
  const previewing = showList ? (results[active]?.ticker ?? null) : null;
  // The input keeps focus. Scroll only the list, never the underlying page.
  useLayoutEffect(() => {
    if (!moved.current || !previewing) return;
    const option = document.getElementById(`${listId}-${active}`);
    const list = option?.parentElement;
    if (!option || !list) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [active, listId, previewing]);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("company-preview", { detail: { ticker: previewing, reveal: moved.current } }));
    moved.current = false;
  }, [previewing]);

  return (
    <div className="relative">
      <label className="sr-only" htmlFor={`${listId}-input`}>
        Search for a company
      </label>
      <Search
        aria-hidden
        size={hero ? 19 : 15}
        strokeWidth={1.75}
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 ${hero ? "left-4 text-ink-2" : "left-2.5 text-shell-ink-2"}`}
      />
      <input
        ref={inputRef}
        id={`${listId}-input`}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        placeholder={hero ? "Ticker or company, e.g. NVDA" : "Ticker or company"}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className={
          hero
            ? "h-14 w-full rounded-control border border-ink bg-paper pr-14 pl-12 text-[1.0625rem] text-ink shadow-[0_1px_0_var(--rule-strong)] placeholder:text-ink-3 focus:outline-2 focus:outline-offset-2 focus:outline-claret"
            : "h-9 w-full rounded-control border border-shell-rule bg-shell-raised pr-8 pl-8 text-shell-ink placeholder:text-shell-ink-2 focus:border-shell-ink"
        }
      />
      <kbd
        aria-hidden
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-control border px-1 text-note leading-4 [@media(pointer:coarse)]:hidden ${
          hero ? "right-4 border-rule-strong text-ink-2" : "right-2 border-shell-rule text-shell-ink-2"
        }`}
      >
        ⌘K
      </kbd>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Companies"
          // Pressing on the list (its scrollbar, or a gap between rows) does not take focus from the field, so the
          // list stays open to be scrolled.
          onMouseDown={(event) => event.preventDefault()}
          // The list is reached with the arrow keys from the field, never by Tab, so Tab moves on to the next control.
          // It may reach past the rail, so a company's name and why it does not open are read whole.
          tabIndex={-1}
          className="absolute top-full left-0 z-40 mt-1 w-[max(100%,21rem)] max-h-[min(20rem,calc(100dvh-5rem))] overflow-y-auto rounded-control border border-rule-strong bg-paper py-1 text-ink shadow-[0_8px_24px_-8px_var(--float-shadow)]"
        >
          {suggesting && results.length > 0 && (
            <li role="presentation" className="px-3 pt-1 pb-1.5 text-note text-ink-3">
              Featured companies, with hand-picked peers
            </li>
          )}
          {results.map((result, i) => (
            <li
              key={result.ticker}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // The input must keep focus, so the choice is taken before the blur.
              onMouseDown={(event) => {
                event.preventDefault();
                go(result.ticker);
              }}
              onMouseMove={() => setActive(i)}
              className={`grid cursor-pointer grid-cols-[1rem_3.25rem_minmax(0,1fr)] items-baseline gap-2 px-3 py-1.5 ${i === active ? "bg-claret-tint" : ""}`}
            >
              <CompanyLogo ticker={result.ticker} name={result.name} className="size-4 self-start mt-0.5" />
              <span className={`font-semibold ${result.note ? "text-ink-2" : ""}`}>{result.ticker}</span>
              <span className="min-w-0">
                <span className="block truncate text-ink-2">{result.name}</span>
                {/* A company that does not open says why; it still opens a page that explains. */}
                {result.note && <span className={`block text-note leading-snug ${i === active ? "text-ink-2" : "text-ink-3"}`}>{result.note}</span>}
                {/* A company that opens with its figures under review says so, and opens like any other. */}
                {!result.note && result.review && <span className={`block text-note leading-snug ${i === active ? "text-ink-2" : "text-ink-3"}`}>{result.review}</span>}
                {/* A company valued on a different lens says what it is valued on, and opens like any other. */}
                {!result.note && !result.review && result.lens && <span className={`block text-note leading-snug ${i === active ? "text-ink-2" : "text-ink-3"}`}>{result.lens}</span>}
              </span>
            </li>
          ))}
          {results.length === 0 && (
            <li className="px-3 py-1.5 text-ink-2">
              {!current
                ? "Searching"
                : failed
                  ? "Search is unavailable. Type a ticker and press Enter."
                  : savedOnly
                    ? "No member of the S&P 500 index matches, and this site opens only those with saved data. Upload a company's accounts to value any other."
                    : "No company matches. Press Enter to try it as a ticker."}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * The theme is an attribute on the document, set before the page paints. Which
 * label the control shows is decided in CSS from that attribute, so it is right
 * from the first frame and never waits for the page to become interactive.
 */
/** The way in for a company that is not on the SEC: its own annual report, read by Claude. */
export function UploadLink({ current = false }: { current?: boolean }) {
  return (
    <Link
      href="/upload"
      aria-current={current ? "page" : undefined}
      className={`mt-1 flex h-8 w-full items-center gap-2 rounded-control px-2 ${
        current ? "bg-shell-ink font-semibold text-shell" : "text-shell-ink-2 hover:bg-shell-raised hover:text-shell-ink"
      }`}
    >
      <FileUp aria-hidden size={15} strokeWidth={1.75} />
      Upload company accounts
    </Link>
  );
}

export function ThemeToggle() {
  const toggle = (): void => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    delete document.documentElement.dataset.autoTheme;
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Private browsing: the choice lasts for this page only.
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      className="flex h-8 w-full items-center gap-2 rounded-control px-2 text-shell-ink-2 hover:bg-shell-raised hover:text-shell-ink"
    >
      <span className="when-light">
        <Moon aria-hidden size={15} strokeWidth={1.75} />
        Dark theme
      </span>
      <span className="when-dark">
        <Sun aria-hidden size={15} strokeWidth={1.75} />
        Light theme
      </span>
    </button>
  );
}

interface RailProps {
  views: ViewLink[];
  current: string;
  onSelect: (id: string) => void;
}

export function MarketHeader({ valuation = false }: { valuation?: boolean }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.autoTheme !== undefined) root.dataset.theme = valuation ? "light" : "dark";
  }, [valuation]);
  return (
    <header className="market-head on-shell">
      <Link href="/" aria-label="DeepValue home">
        <Wordmark />
      </Link>
      <nav aria-label="Main">
        <Link href="/" aria-current={!valuation ? "page" : undefined}>
          Markets
        </Link>
        {valuation && <span aria-current="page">Valuation</span>}
      </nav>
      <Link href="/terminal" className="terminal-link">Terminal</Link>
      <div className="market-search">
        <CompanySearch />
      </div>
      <Link href="/upload" className="market-upload">
        Upload report
      </Link>
      <div className="market-theme">
        <ThemeToggle />
      </div>
    </header>
  );
}

export function Rail({ views, current, onSelect }: RailProps) {
  // On a phone the views are one row that scrolls sideways. The current one is kept in view, and the
  // row fades at an edge where more views lie beyond it, so it reads as a row that scrolls.
  const strip = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  useEffect(() => {
    const list = strip.current;
    if (!list) return;
    const measure = (): void => {
      const scrollable = list.scrollWidth > list.clientWidth + 1;
      const before = scrollable && list.scrollLeft > 1;
      const after = scrollable && list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setMore((current) => (current.before === before && current.after === after ? current : { before, after }));
    };
    const active = list.querySelector<HTMLElement>('[aria-current="page"]');
    if (active && list.scrollWidth > list.clientWidth + 1) {
      const left = active.offsetLeft - list.offsetLeft;
      if (left < list.scrollLeft || left + active.offsetWidth > list.scrollLeft + list.clientWidth) {
        list.scrollTo({ left: Math.max(0, left - 24), behavior: "auto" });
      }
    }
    measure();
    list.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      list.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [current]);

  return (
    <nav aria-label="Workspace" className="market-tabs">
      <ul ref={strip} className="view-strip" data-more-before={more.before || undefined} data-more-after={more.after || undefined}>
        {views.map((view) => {
          const active = view.id === current;
          return (
            <li key={view.id} className="max-[47.5rem]:shrink-0">
              <button type="button" aria-current={active ? "page" : undefined} onClick={() => onSelect(view.id)}>
                {view.label}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="market-export on-shell">
        <RailExport />
      </div>
    </nav>
  );
}

export function ShellFoot({ dataLines }: { dataLines: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link className="px-2 underline min-[40rem]:hidden" href="/upload">
        Upload report
      </Link>
      <ul className="space-y-1 px-2 text-note leading-snug text-shell-ink-2">
        {dataLines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="px-2 text-note leading-snug text-shell-ink-2">Educational tool. Not investment advice.</p>
      <LegalLinks />
    </div>
  );
}

/** The privacy and terms pages, at the foot of every rail and page. */
export function LegalLinks({ className = "px-2 text-shell-ink-2" }: { className?: string }) {
  return (
    <p className={`flex gap-3 text-note leading-snug ${className}`}>
      <Link href="/privacy" className="underline underline-offset-2 hover:no-underline">
        Privacy
      </Link>
      <Link href="/terms" className="underline underline-offset-2 hover:no-underline">
        Terms
      </Link>
    </p>
  );
}

/** The open workspace's export control: the operating workbook's, or the one a kind's workspace supplies (or none). */
function RailExport() {
  const shell = useShell();
  return "exportButton" in shell ? <>{shell.exportButton}</> : <ExportButton />;
}
