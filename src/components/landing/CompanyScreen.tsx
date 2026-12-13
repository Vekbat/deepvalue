"use client";

import { ArrowDown, ArrowUp, ArrowUpRight, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Segmented } from "@/components/ui/Segmented";
import { longDate } from "@/workspace/format";
import { terminalHref } from "@/terminal/marketLink";
import { filterChips, FilterPanel, sectorChange } from "./ScreenFilters";
import {
  activeScreen,
  applyScreen,
  clearFilters,
  COMPANIES_ID,
  COMPARE_LIMIT,
  COLOUR_METRICS,
  type ColourMetric,
  filterRows,
  DEFAULT_QUERY,
  isNumericSort,
  METRIC_INFO,
  METRICS,
  missingReason,
  parseQuery,
  SCREENS,
  slug,
  sortRows,
  summarise,
  writeQuery,
  type Metric,
  type ScreenQuery,
  type ScreenSummary,
  type ScreenRow,
  type SortKey,
} from "./screen";
import { ScreenField } from "./ScreenField";

const FIELD = "h-7 rounded-control border border-field-border bg-paper px-2 text-ink";
const TEXT_BUTTON = "inline-flex h-7 items-center gap-1.5 rounded-control border border-field-border bg-paper px-2.5 font-semibold text-ink hover:bg-panel-strong active:bg-rule";

// ── The view, kept in the address ───────────────────────────────────────────
// The address is the one copy of the view: reading it is a subscription, so a view can be kept as a bookmark or sent as
// a link. A deliberate change (a view, a sector, a screen) is a new entry, so Back steps back through them; a figure
// being typed replaces the entry it is in, so Back does not undo it a keystroke at a time.

const CHANGED = "screen-query";
const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
};

function useScreenQuery(): [ScreenQuery, (next: ScreenQuery, typing?: boolean) => void] {
  // The server draws the plain view; a link with a view in it is drawn that way as the page wakes up.
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const query = useMemo(() => parseQuery(search), [search]);
  const update = (next: ScreenQuery, typing = false): void => {
    const written = writeQuery(next);
    const address = `${window.location.pathname}${written ? `?${written}` : ""}${window.location.hash}`;
    if (address === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
    if (typing) window.history.replaceState(window.history.state, "", address);
    else window.history.pushState(window.history.state, "", address);
    window.dispatchEvent(new Event(CHANGED));
  };
  return [query, update];
}

// ── Small controls ──────────────────────────────────────────────────────────

/** A button that opens a small panel of controls under it; it closes on a click elsewhere or on Escape. */
function Popover({ label, active, children }: { label: ReactNode; active: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent): void => {
      const element = ref.current;
      if (element?.open && !(event.target instanceof Node && element.contains(event.target))) element.open = false;
    };
    const escape = (event: KeyboardEvent): void => {
      const element = ref.current;
      if (event.key !== "Escape" || !element?.open) return;
      element.open = false;
      element.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return (
    <details ref={ref} className="screen-pop">
      <summary className={`${FIELD} flex cursor-pointer items-center gap-1.5 ${active ? "font-semibold" : "text-ink-2"}`}>
        <span className="truncate">{label}</span>
        <ChevronDown aria-hidden size={14} strokeWidth={2} className="screen-pop-chevron shrink-0 text-ink-2" />
      </summary>
      <div className="screen-pop-panel">{children}</div>
    </details>
  );
}

// ── The table ────────────────────────────────────────────────────────────────

const TABLE_COLUMNS: Record<ScreenQuery["columns"], Metric[]> = {
  valuation: ["price", "value", "gap", "marketCap", "evEbitda", "priceEarnings", "priceToBook", "offHigh"],
  operating: ["growth", "margin", "evEbitda", "netDebtToEbitda", "marketCap", "price", "gap", "offHigh"],
  income: ["priceToBook", "returnOnEquity", "dividendYield", "priceEarnings", "marketCap", "price", "gap", "offHigh"],
};

const FORM_CLASS = { market: "text-sourced", derived: "italic", model: "" } as const;

function Figure({ row, metric }: { row: ScreenRow; metric: Metric }) {
  const form = metric === "price" ? "market" : metric === "value" || metric === "gap" ? "model" : "derived";
  const value = row[metric];
  if (value === null) {
    const reason = missingReason(row, metric);
    return (
      <td data-col={metric} title={row.state === "closed" ? undefined : reason} className="text-ink-3">
        —{row.state !== "closed" && <span className="sr-only">: {reason}</span>}
      </td>
    );
  }
  // The value is named by its method, as each company's own page names it.
  const method = metric === "value" && row.method ? `${row.method}, base case` : undefined;
  const ffo = metric === "priceEarnings" && row.kind === "reit";
  return (
    <td data-col={metric} title={ffo ? "REIT · Price / FFO" : method ?? METRIC_INFO[metric].label} className={FORM_CLASS[form]}>
      {METRIC_INFO[metric].format(value)}
      {method && <span className="sr-only"> ({method})</span>}
      {ffo && <span className="ml-1 text-note text-ink-3 not-italic">FFO</span>}
    </td>
  );
}

function SortHeader({ column, label, title, query, onSort, className }: { column: SortKey; label: string; title?: string; query: ScreenQuery; onSort: (key: SortKey) => void; className?: string }) {
  const current = query.sort === column;
  const Arrow = query.descending ? ArrowDown : ArrowUp;
  return (
    <th scope="col" data-col={column} aria-sort={current ? (query.descending ? "descending" : "ascending") : undefined} className={className} title={title}>
      <button type="button" onClick={() => onSort(column)} className={`screen-sort ${current ? "text-ink" : ""}`}>
        {label}
        {current && <Arrow aria-hidden size={12} strokeWidth={2.25} />}
      </button>
    </th>
  );
}

function Table({ rows, query, onSort, onPick }: { rows: ScreenRow[]; query: ScreenQuery; onSort: (key: SortKey) => void; onPick: (ticker: string) => void }) {
  const full = query.compare.length >= COMPARE_LIMIT;
  const preset = TABLE_COLUMNS[query.columns];
  const columns = isNumericSort(query.sort) && !preset.includes(query.sort)
    ? [query.sort, ...preset]
    : preset;
  return (
    <div className="screen-scroll" role="region" aria-label="Company table" tabIndex={0}>
      <table className="screen figures" data-columns={query.columns}>
        <caption className="sr-only">Select a company to open its valuation. Check up to four to compare them.</caption>
        <thead>
          <tr>
            <th scope="col" className="screen-pick">
              <span className="sr-only">Compare</span>
            </th>
            <SortHeader column="name" label="Company" query={query} onSort={onSort} className="screen-company" />
            {columns.map((key) => (
              <SortHeader key={key} column={key} label={METRIC_INFO[key].short} title={METRIC_INFO[key].label} query={query} onSort={onSort} />
            ))}
            <SortHeader column="sector" label="Sector" query={query} onSort={onSort} className="text-column" />
            <SortHeader column="method" label="Method" query={query} onSort={onSort} className="text-column" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const picked = query.compare.includes(row.ticker);
            return (
              <tr key={row.ticker} data-state={row.state} aria-selected={picked || undefined}>
                <td className="screen-pick">
                  {row.state !== "closed" && (
                    <input
                      type="checkbox"
                      checked={picked}
                      disabled={!picked && full}
                      onChange={() => onPick(row.ticker)}
                      aria-label={`Compare ${row.name}`}
                      title={!picked && full ? `Up to ${COMPARE_LIMIT} side by side` : `Set ${row.name} beside others`}
                      className="size-3.5 accent-(--claret)"
                    />
                  )}
                </td>
                <th scope="row" className="screen-company">
                  <Link href={`/company/${row.ticker}`} prefetch={false} className="screen-name" title={row.name}>
                    <CompanyLogo ticker={row.ticker} name={row.name} className="size-6" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{row.name}</span>
                      <span className="block truncate text-note text-ink-3">
                        {row.ticker}
                        {row.state === "review" ? <span className="text-warning" title={row.valuation?.review ?? row.note ?? undefined}> · Under review</span> : row.note ? ` · ${row.note}` : ""}
                      </span>
                    </span>
                  </Link>
                </th>
                {columns.map((key) => (
                  <Figure key={key} row={row} metric={key} />
                ))}
                <td data-col="sector" className="text-column text-ink-2">
                  {row.sector}
                </td>
                <td data-col="method" className="text-column" title={row.note ?? undefined}>{row.method ?? (row.withheld ? "Withheld" : "—")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Side by side ─────────────────────────────────────────────────────────────

function Compare({ rows, onRemove, onClear }: { rows: ScreenRow[]; onRemove: (ticker: string) => void; onClear: () => void }) {
  return (
    <section aria-labelledby="compare-title" className="screen-compare">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="compare-title" className="font-semibold">
          {rows.length === 1 ? `${rows[0]!.ticker} selected · Choose up to ${COMPARE_LIMIT - 1} more` : `${rows.length} companies side by side`}
          {rows.length > 2 && <span className="font-normal text-ink-3 min-[40rem]:hidden"> · Scroll to see all</span>}
        </h3>
        <Link href={terminalHref(rows.map((row) => row.ticker))} prefetch={false} className={`${TEXT_BUTTON} sm:ml-auto`}>
          Open in Terminal <ArrowUpRight aria-hidden size={14} />
        </Link>
        <button type="button" onClick={onClear} className={TEXT_BUTTON}>
          Clear comparison
        </button>
      </div>
      {/* Positioned, so a figure's words for a screen reader stay inside the strip as it scrolls sideways. */}
      <div className="screen-side-wrap relative mt-2 overflow-x-auto" role="region" aria-label="Compared companies" tabIndex={0}>
        <table className="screen-side figures">
          <thead>
            <tr>
              <td />
              {rows.map((row) => (
                <th key={row.ticker} scope="col">
                  <span className="flex items-center justify-end gap-2">
                    <Link href={`/company/${row.ticker}`} prefetch={false} aria-label={`${row.ticker} · ${row.name}`} className="flex min-w-0 items-center gap-2 hover:underline">
                      <CompanyLogo ticker={row.ticker} name={row.name} className="size-5" />
                      <span className="truncate text">{row.ticker}<span className="max-[40rem]:hidden"> · {row.name}</span></span>
                    </Link>
                    <button type="button" onClick={() => onRemove(row.ticker)} aria-label={`Take ${row.name} out of the comparison`} className="grid size-5 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-panel-strong hover:text-ink">
                      <X aria-hidden size={12} strokeWidth={2} />
                    </button>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Industry</th>
              {rows.map((row) => (
                <td key={row.ticker} className="text text-ink-2">
                  {row.group ?? row.sector}
                </td>
              ))}
            </tr>
            {/* Each company's value is by its own method: a bank's excess return beside an operating company's DCF. */}
            <tr>
              <th scope="row">Valued by</th>
              {rows.map((row) => (
                <td key={row.ticker} className="text">
                  {row.state === "review" && <span className="text-warning">Under review · </span>}
                  {row.method ?? <span className="text-ink-3">{row.state === "closed" ? (row.note ?? "Does not open") : "—"}</span>}
                </td>
              ))}
            </tr>
            {METRICS.map((key) => (
              <tr key={key}>
                <th scope="row" title={METRIC_INFO[key].label}>
                  <span className="max-[64rem]:sr-only">{METRIC_INFO[key].label}</span>
                  <span aria-hidden className="min-[64rem]:hidden">{METRIC_INFO[key].short}</span>
                </th>
                {rows.map((row) => (
                  <Figure key={row.ticker} row={row} metric={key} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── What a view shows, in words ──────────────────────────────────────────────

function breadth({ count, withValue, valueAbove, withheld }: ScreenSummary): string {
  if (!count) return "No companies match";
  const unavailable = count - withValue - withheld;
  return [
    withValue ? `${valueAbove} of ${withValue} below model value` : "No comparable model values",
    withheld ? `${withheld} withheld` : null,
    unavailable ? `${unavailable} unavailable` : null,
  ].filter(Boolean).join(" · ");
}

function belowBookEmpty(rows: readonly ScreenRow[], query: ScreenQuery): string {
  // Those the other filters would show, were the companies that do not open listed too.
  const listed = filterRows(rows, { ...query, book: null, closed: true });
  const waiting = (kind: ScreenRow["kind"]): number => listed.filter((row) => row.kind === kind && row.state === "closed").length;
  const [banks, insurers] = [waiting("bank"), waiting("insurer")];
  const named = [banks > 0 ? `${banks} ${banks === 1 ? "bank" : "banks"}` : null, insurers > 0 ? `${insurers} ${insurers === 1 ? "insurer" : "insurers"}` : null].filter(Boolean);
  const notYet = named.length ? ` Unavailable in this selection — ${named.join(" and ")}.` : "";
  return `No company in view is priced below its book value per share.${notYet}`;
}

/** Reuse the view strip's edge fades. The figures can resize after a filter or a view change. */
function trackScrollEdges(strip: HTMLDivElement | null) {
  if (!strip) return;
  const hasButtons = !!strip.querySelector("button");
  const measure = () => {
    const overflow = strip.scrollWidth - strip.clientWidth;
    strip.toggleAttribute("data-more-before", overflow > 1 && strip.scrollLeft > 1);
    strip.toggleAttribute("data-more-after", overflow > 1 && strip.scrollLeft < overflow - 1);
    // A strip of figures has no controls to tab to. Let the arrow keys scroll it when needed.
    if (!hasButtons) strip.tabIndex = overflow > 1 ? 0 : -1;
  };
  const observer = new ResizeObserver(measure);
  observer.observe(strip);
  for (const child of strip.children) observer.observe(child);
  strip.addEventListener("scroll", measure, { passive: true });
  return () => {
    observer.disconnect();
    strip.removeEventListener("scroll", measure);
  };
}

function Medians({ summary, query }: { summary: ScreenSummary; query: ScreenQuery }) {
  const { medians, count } = summary;
  if (count < 2) return null;
  const metrics: Metric[] = ["marketCap", "gap", "evEbitda", "priceEarnings", "priceToBook", "growth", "margin", "returnOnEquity", "dividendYield"];
  const preferred = query.view === "table" ? TABLE_COLUMNS[query.columns] : [query.colour, ...metrics];
  const shown = [...new Set([...preferred, ...metrics])].filter((key) => medians[key] !== null).slice(0, 7);
  return (
    <div ref={trackScrollEdges} className="screen-medians view-strip" role="region" aria-label={`Medians of ${count} companies`}>
      <strong>Medians · {count.toLocaleString("en-US")}</strong>
      <dl>
        {shown.map((metric) => (
          <div key={metric} className="flex items-baseline gap-1.5">
            <dt className="text-ink-2">{METRIC_INFO[metric].short}</dt>
            <dd className="figures font-semibold">{METRIC_INFO[metric].format(medians[metric])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ── The page's table ─────────────────────────────────────────────────────────

/** Every company the app values, to filter, sort, chart and set side by side. */
export function Screen({ rows, priceDate }: { rows: ScreenRow[]; priceDate: string | null }) {
  const [query, setQuery] = useScreenQuery();
  const filtered = useMemo(() => filterRows(rows, query), [rows, query]);
  const sorted = useMemo(() => sortRows(filtered, query.sort, query.descending), [filtered, query.sort, query.descending]);

  const summary = useMemo(() => summarise(filtered), [filtered]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const [trying, setTrying] = useState<string | null>(null);
  const chips = filterChips(query, rows);
  const drawerCount = chips.filter((chip) => chip.source === "drawer").length;
  const onScreen = activeScreen(query);

  // Counts are faceted. A filter never hides its own alternative choices.
  const sectorCounts = useMemo(() => {
    const counts = new Map(rows.map((row) => [row.sector, 0]));
    for (const row of filterRows(rows, { ...query, sectors: [], industry: null })) counts.set(row.sector, counts.get(row.sector)! + 1);
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, "en"));
  }, [rows, query]);
  const sectorName = query.sectors.length === 1 ? sectorCounts.find(([sector]) => slug(sector) === query.sectors[0])?.[0] : null;
  const reviewCount = filterRows(rows, { ...query, review: true }).filter((row) => row.state === "review").length;

  // A preset replaces filters. Show its full count, and spotlight its intersection with the current field.
  const screens = useMemo(() => SCREENS.map((screen) => {
    const preset = applyScreen(DEFAULT_QUERY, screen.id);
    const tickers = new Set(filterRows(rows, preset).map((row) => row.ticker));
    return { ...screen, tickers, description: filterChips(preset, rows).map((chip) => chip.label).join(" · ") };
  }), [rows]);
  const spotlight = screens.find((screen) => screen.id === trying)?.tickers ?? null;
  const compared = query.compare.map((ticker) => rows.find((row) => row.ticker === ticker)).filter((row): row is ScreenRow => !!row);

  const set = (change: Partial<ScreenQuery>, typing = false): void => setQuery({ ...query, ...change }, typing);
  const sortBy = (key: SortKey): void =>
    set(query.sort === key ? { descending: !query.descending } : { sort: key, descending: isNumericSort(key) });
  const pick = (ticker: string): void =>
    set({ compare: query.compare.includes(ticker) ? query.compare.filter((entry) => entry !== ticker) : [...query.compare, ticker].slice(0, COMPARE_LIMIT) });
  const closePanel = () => {
    setFiltersOpen(false);
    filterButton.current?.focus();
  };
  const clear = () => setQuery(clearFilters(query));
  const empty = query.book ? belowBookEmpty(rows, query) : "No company matches these filters.";

  return (
    <section id={COMPANIES_ID}>
      <div className="market-title">
        <h1>S&amp;P 500 Valuation {({ map: "Map", spread: "Spread", chart: "Chart", table: "Table" })[query.view]}</h1>
        <p>
          <span aria-live="polite">{breadth(summary)}</span>
          <span className="market-sources">SEC EDGAR filings · Deterministic DCF, comps &amp; sector models</span>
        </p>
        {priceDate && <p className="market-date"><time dateTime={priceDate}>{longDate(priceDate)}</time><span>Saved prices</span></p>}
      </div>

      <div className="market-tools">
        <Popover active={query.sectors.length > 0} label={sectorName ?? (query.sectors.length ? `${query.sectors.length} sectors` : "All sectors")}>
          <fieldset>
            <legend className="sr-only">Sectors</legend>
            <ul className="grid gap-1">
              {sectorCounts.map(([sector, count]) => (
                <li key={sector}>
                  <Checkbox checked={query.sectors.includes(slug(sector))} onChange={() => set(sectorChange(query, slug(sector), rows))}>
                    <span className="flex-1">{sector}</span>
                    <span className="figures text-ink-3">{count}</span>
                  </Checkbox>
                </li>
              ))}
            </ul>
          </fieldset>
          {query.sectors.length > 0 && (
            <button type="button" onClick={() => set({ sectors: [], industry: null })} className={`${TEXT_BUTTON} mt-3`}>All sectors</button>
          )}
        </Popover>
        <button
          ref={filterButton}
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="screen-filters"
          onClick={() => setFiltersOpen(!filtersOpen)}
          className={`${FIELD} market-filter-toggle`}
        >
          <SlidersHorizontal aria-hidden size={14} />
          {drawerCount ? `Filters (${drawerCount})` : "Filters"}
          <ChevronDown aria-hidden size={14} className={filtersOpen ? "rotate-180" : ""} />
        </button>
        <label className="market-review">
          <input type="checkbox" checked={query.review} onChange={(event) => set({ review: event.target.checked })} />
          <span className="review-key" data-round={query.view === "spread" || query.view === "chart" || undefined} aria-hidden />
          Include review ({reviewCount})
        </label>
        {query.view === "map" && (
          <div className="map-settings">
            <div className="market-size" title="Fit adjusts area so tickers stay readable. Cap sizes companies by Market Cap.">
              Size
              <Segmented
                label="Size each company by"
                value={query.size}
                onChange={(size) => set({ size })}
                options={[{ value: "fit", label: "Fit" }, { value: "cap", label: "Cap" }, { value: "equal", label: "Equal" }]}
              />
            </div>
            <label>
              Color
              <select aria-label="Color companies by" className={FIELD} value={query.colour} onChange={(event) => set({ colour: event.target.value as ColourMetric })}>
                {COLOUR_METRICS.map((metric) => (
                  <option key={metric} value={metric}>{METRIC_INFO[metric].short}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        <Segmented
          label="Show the companies as"
          value={query.view}
          onChange={(view) => set({ view })}
          options={[
            { value: "map", label: "Map" },
            { value: "spread", label: "Spread" },
            { value: "chart", label: "Chart" },
            { value: "table", label: "Table" },
          ]}
        />
      </div>

      <div ref={trackScrollEdges} role="group" aria-label="Ready-made screens" className="screen-screens view-strip" onPointerLeave={() => setTrying(null)}>
        <span className="shrink-0 text-ink-2">Screens</span>
        {screens.map(({ id, label, tickers, description }) => {
          const on = onScreen === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              aria-label={`${label}: ${tickers.size} ${tickers.size === 1 ? "company" : "companies"}`}
              title={description}
              onClick={() => {
                setTrying(null);
                setQuery(on ? clearFilters(query) : applyScreen(query, id));
              }}
              onPointerEnter={(event) => event.pointerType === "mouse" && setTrying(on ? null : id)}
              onPointerLeave={() => setTrying(null)}
              onFocus={({ currentTarget }) => {
                if (currentTarget.matches(":focus-visible")) currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                if (!on) setTrying(id);
              }}
              onBlur={() => setTrying(null)}
            >
              {label}
              <span className="figures text-ink-3">{tickers.size}</span>
            </button>
          );
        })}
      </div>

      {chips.length > 0 && (
        <div className="market-chips" role="group" aria-label="Active filters">
          {chips.map((chip) => (
            <button type="button" key={chip.label} onClick={() => set(chip.clear)} aria-label={`Remove ${chip.label}`}>
              <span>{chip.label}</span> <X aria-hidden size={12} />
            </button>
          ))}
          <button type="button" className="market-clear" onClick={clear}>Clear all</button>
        </div>
      )}
      <div id="screen-filters" hidden={!filtersOpen} onKeyDown={(event) => { if (event.key === "Escape") closePanel(); }}>
        {filtersOpen && (
          <>
            <FilterPanel rows={rows} query={query} set={set} />
            <div className="market-filter-foot">
              <span aria-live="polite">{filtered.length} {filtered.length === 1 ? "company" : "companies"}</span>
              {chips.length > 0 && <button type="button" className="market-clear" onClick={clear}>Clear filters</button>}
              <button type="button" className={TEXT_BUTTON} onClick={closePanel}>Done</button>
            </div>
          </>
        )}
      </div>

      {compared.length > 0 && <Compare rows={compared} onRemove={pick} onClear={() => set({ compare: [] })} />}
      {query.view === "table" && (
        <div className="market-table-tools">
          <label className="market-table-search">
            <Search size={15} aria-hidden />
            <input
              type="search"
              aria-label="Filter by ticker, name, or industry"
              placeholder="Filter by ticker, name, or industry…"
              autoComplete="off"
              value={query.search}
              onChange={(event) => set({ search: event.target.value }, true)}
              onKeyDown={(event) => { if (event.key === "Escape") set({ search: "" }, true); }}
            />
          </label>
          <Segmented
            label="Table columns"
            value={query.columns}
            onChange={(columns) => set({ columns })}
            options={[
              { value: "valuation", label: "Valuation" },
              { value: "operating", label: "Operating" },
              { value: "income", label: "Financials & Income" },
            ]}
          />
          <div className="screen-sort-select">
            <label>Sort by
              <select value={query.sort} onChange={(event) => sortBy(event.target.value as SortKey)} className={FIELD}>
                <option value="name">Company</option>
                <option value="sector">Sector</option>
                <option value="method">Method</option>
                {METRICS.map((metric) => <option key={metric} value={metric}>{METRIC_INFO[metric].short}</option>)}
              </select>
            </label>
            <button type="button" className={TEXT_BUTTON} onClick={() => sortBy(query.sort)} aria-label="Reverse sort order">
              {query.descending ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
            </button>
          </div>
        </div>
      )}
      <Medians summary={summary} query={query} />
      {query.view !== "table" ? (
        <ScreenField universe={rows} rows={sorted} mode={query.view} query={query} onQuery={set} spotlight={spotlight} empty={empty} />
      ) : filtered.length > 0 ? (
        <Table rows={sorted} query={query} onSort={sortBy} onPick={pick} />
      ) : (
        <p className="border-t border-rule py-6 text-ink-2">
          {empty}{" "}
          <button type="button" onClick={clear} className="market-clear">Clear filters</button>
        </p>
      )}
      <details className="market-methodology">
        <summary>Sources and methodology</summary>
        <p>
          Model vs. Price is the saved base-case value per share divided by the market price, minus one. Positive means implied upside.
          The strongest colors start at ±50%. Other measures use the filtered median. Teal means lower multiples and leverage,
          prices closer to the 52-week high, or higher growth, margin, yield and return on equity.
          An amber corner or dashed ring marks a company under review. Hatched tiles lack the selected figure.
          Medians exclude missing figures. Extremes follow the same filters.
        </p>
        <p>
          Fit allocates 75% of map area by company count and 25% by Market Cap, or 90% and 10% on a stacked map.
          Tiles adjust to fit their labels. Cap sizes companies proportionally within each sector.
        </p>
        <p>
          Figures use SEC EDGAR filings and saved market prices{priceDate ? ` from ${longDate(priceDate)}` : ""}.
          Market prices appear in green, derived figures in italics and model values in plain type.
          Market Cap uses diluted shares for operating companies and the latest share count for specialists.
          Growth compares the last two fiscal years. EV / EBITDA, EBITDA margin and Net Debt / EBITDA use adjusted trailing EBITDA.
          Net debt includes other claims. Distance from the 52-week high is the saved price divided by that high, minus one.
        </p>
        <p>
          P / E uses trailing earnings. REITs use price to funds from operations (P / FFO) in this column and its filters.
          P / B uses common book value. ROE measures net income against common equity. Dividend yield measures annual dividends
          against price. Specialist figures use each model’s reporting basis.
        </p>
      </details>
    </section>
  );
}
