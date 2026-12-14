"use client";

import { MarketDate } from "@/components/ui/MarketDate";
import { ArrowDown, ArrowUp, ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Segmented } from "@/components/ui/Segmented";
import { longDate, parseFigure } from "@/workspace/format";
import {
  activeScreen,
  applyScreen,
  CAP_BANDS,
  clearFilters,
  COMPANIES_ID,
  COMPARE_LIMIT,
  COLOUR_METRICS,
  type ColourMetric,
  filterRows,
  isFiltered,
  METRIC_INFO,
  METRICS,
  missingReason,
  parseQuery,
  SCREENS,
  slug,
  sortRows,
  summarise,
  writeQuery,
  type CapBand,
  type Metric,
  type Range,
  type ScreenQuery,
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

/** A number typed in, committed as it is typed; what cannot be read as one is marked and left out. */
function NumberField({ label, unit, value, onChange, scale = 1, signed = false }: { label: string; unit: string; value: number | null; onChange: (value: number | null) => void; scale?: number; signed?: boolean }) {
  const written = value === null ? "" : `${Number((value * scale).toPrecision(15))}`;
  const [text, setText] = useState(written);
  const [seen, setSeen] = useState(value);
  const read = (entry: string): number | null | undefined => {
    if (entry.trim() === "") return null;
    const number = parseFigure(entry, unit === "%" ? "percent" : "multiple");
    return number !== null && (signed || number >= 0) ? number : undefined;
  };
  // Cleared or changed from outside the field (Clear the filters, Back): the field shows the new value.
  if (value !== seen) {
    setSeen(value);
    if (read(text) !== value) setText(written);
  }
  const invalid = read(text) === undefined;
  return (
    <label className="grid gap-1">
      <span className="text-note text-ink-2">
        {label} <span className="text-ink-3">· {unit}</span>
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-invalid={invalid || undefined}
        onChange={(event) => {
          setText(event.target.value);
          const next = read(event.target.value);
          if (next !== undefined) onChange(next);
        }}
        className={`${FIELD} figures w-24 text-right aria-invalid:border-error aria-invalid:bg-error-tint`}
      />
    </label>
  );
}

function RangeFields({ label, unit, range, onChange }: { label: string; unit: string; range: Range; onChange: (range: Range) => void }) {
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1 font-semibold">{label}</legend>
      <div className="flex items-end gap-2">
        <NumberField label="From" unit={unit} value={range.min} onChange={(min) => onChange({ ...range, min })} />
        <NumberField label="To" unit={unit} value={range.max} onChange={(max) => onChange({ ...range, max })} />
      </div>
    </fieldset>
  );
}

// ── The table ────────────────────────────────────────────────────────────────

const NUMERIC: { key: Metric; form: "market" | "derived" | "model" }[] = [
  { key: "marketCap", form: "derived" },
  { key: "price", form: "market" },
  { key: "value", form: "model" },
  { key: "gap", form: "model" },
  { key: "evEbitda", form: "derived" },
  { key: "priceEarnings", form: "derived" },
  { key: "priceToBook", form: "derived" },
  { key: "dividendYield", form: "derived" },
  { key: "returnOnEquity", form: "derived" },
  { key: "growth", form: "derived" },
  { key: "margin", form: "derived" },
];

const FORM_CLASS = { market: "text-sourced", derived: "italic", model: "" } as const;

function Figure({ row, metric, form }: { row: ScreenRow; metric: Metric; form: keyof typeof FORM_CLASS }) {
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
  return (
    <td data-col={metric} title={method} className={FORM_CLASS[form]}>
      {METRIC_INFO[metric].format(value)}
      {method && <span className="sr-only"> ({method})</span>}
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

const PAGE_SIZE = 50;

function Table({ rows, query, onSort, onPick }: { rows: ScreenRow[]; query: ScreenQuery; onSort: (key: SortKey) => void; onPick: (ticker: string) => void }) {
  const full = query.compare.length >= COMPARE_LIMIT;
  // Keep comparison selections across pages. Sort and filter the whole
  // universe first, then mount only the visible slice of this result set.
  const key = writeQuery({ ...query, compare: [] });
  const [position, setPosition] = useState({ key, start: 0 });
  if (position.key !== key) setPosition({ key, start: 0 });
  const start = position.start;
  const end = Math.min(rows.length, start + PAGE_SIZE);
  const pager = rows.length > PAGE_SIZE && (
    <div className="flex flex-wrap items-center justify-end gap-2 py-2 text-note">
      <span className="mr-auto tabular-nums" aria-live="polite">{start + 1}–{end} of {rows.length}</span>
      <button type="button" className={`${TEXT_BUTTON} min-h-11 disabled:opacity-50`} disabled={!start}
        onClick={() => setPosition({ key, start: start - PAGE_SIZE })}>Previous</button>
      <button type="button" className={`${TEXT_BUTTON} min-h-11 disabled:opacity-50`} disabled={end === rows.length}
        onClick={() => setPosition({ key, start: end })}>Next</button>
    </div>
  );
  return (
    <>
      {pager}
      <table className="screen figures" data-sort={query.sort}>
        <caption className="sr-only">The companies, one a row: select a name to open its valuation, or tick it to set it beside others.</caption>
        <thead>
          <tr>
            <th scope="col" className="screen-pick">
              <span className="sr-only">Compare</span>
            </th>
            <SortHeader column="name" label="Company" query={query} onSort={onSort} className="screen-company" />
            <SortHeader column="sector" label="Sector" query={query} onSort={onSort} className="text-column" />
            {NUMERIC.map(({ key }) => (
              <SortHeader key={key} column={key} label={METRIC_INFO[key].short} title={METRIC_INFO[key].label} query={query} onSort={onSort} />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(start, end).map((row) => {
            const picked = query.compare.includes(row.ticker);
            return (
              <tr key={row.ticker} data-state={row.state} aria-selected={picked || undefined}>
                <td className="screen-pick">
                  {row.state !== "closed" && (
                    <label className="grid cursor-pointer place-items-center max-[56rem]:size-11">
                      <input
                        type="checkbox"
                        checked={picked}
                        disabled={!picked && full}
                        onChange={() => onPick(row.ticker)}
                        aria-label={`Compare ${row.name}`}
                        title={!picked && full ? `Up to ${COMPARE_LIMIT} side by side` : `Set ${row.name} beside others`}
                        className="size-3.5 accent-(--claret)"
                      />
                    </label>
                  )}
                </td>
                <th scope="row" className="screen-company">
                  <Link href={`/company/${row.ticker}`} prefetch={false} className="screen-name">
                    <CompanyLogo ticker={row.ticker} name={row.name} className="size-6" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{row.name}</span>
                      <span className="block truncate text-note text-ink-3">
                        {row.ticker}
                        {row.note ? ` · ${row.note}` : ""}
                      </span>
                    </span>
                  </Link>
                </th>
                <td data-col="sector" className="text-column text-ink-2">
                  {row.sector}
                </td>
                {NUMERIC.map(({ key, form }) => (
                  <Figure key={key} row={row} metric={key} form={form} />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

// ── Side by side ─────────────────────────────────────────────────────────────

function Compare({ rows, onRemove, onClear }: { rows: ScreenRow[]; onRemove: (ticker: string) => void; onClear: () => void }) {
  return (
    <section aria-labelledby="compare-title" className="screen-compare">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="compare-title" className="font-semibold">
          {rows.length === 1 ? `${rows[0]!.name}, ticked to compare: tick up to ${COMPARE_LIMIT - 1} more` : `${rows.length} companies side by side`}
        </h3>
        <button type="button" onClick={onClear} className={TEXT_BUTTON}>
          Clear the comparison
        </button>
      </div>
      {/* Positioned, so a figure's words for a screen reader stay inside the strip as it scrolls sideways. */}
      <div className="relative mt-2 overflow-x-auto">
        <table className="screen-side figures">
          <thead>
            <tr>
              <td />
              {rows.map((row) => (
                <th key={row.ticker} scope="col">
                  <span className="flex items-center justify-end gap-2">
                    <Link href={`/company/${row.ticker}`} className="flex min-w-0 items-center gap-2 hover:underline">
                      <CompanyLogo ticker={row.ticker} name={row.name} className="size-5" />
                      <span className="truncate text">{row.name}</span>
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
                  {row.method ?? <span className="text-ink-3">{row.state === "closed" ? (row.note ?? "Does not open") : "—"}</span>}
                </td>
              ))}
            </tr>
            {NUMERIC.map(({ key, form }) => (
              <tr key={key}>
                <th scope="row">{METRIC_INFO[key].label}</th>
                {rows.map((row) => (
                  <Figure key={row.ticker} row={row} metric={key} form={form} />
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

function title(rows: ScreenRow[], what: string | null, belowBook: boolean): string {
  const summary = summarise(rows);
  if (summary.count === 0) return belowBook ? "No company in view is priced below its book value" : "No company matches these filters";
  const universe = what ?? "S&P 500";
  if (summary.withValue === 1) return `${universe} / 1 valued company. Model value ${summary.valueAbove ? "exceeds" : "does not exceed"} price.`;
  return `${universe}  /  ${summary.withValue ? `${summary.valueAbove} of ${summary.withValue} valued companies trade below model value.` : "No comparable prices available."}`;
}

/**
 * Why a view of companies below book value is empty, in words: banks and insurers, which are valued against their book,
 * are named with how many do not open yet.
 */
function belowBookEmpty(rows: readonly ScreenRow[], query: ScreenQuery): string {
  // Those the other filters would show, were the companies that do not open listed too.
  const listed = filterRows(rows, { ...query, book: null, closed: true });
  const waiting = (kind: ScreenRow["kind"]): number => listed.filter((row) => row.kind === kind && row.state === "closed").length;
  const [banks, insurers] = [waiting("bank"), waiting("insurer")];
  const named = [banks > 0 ? `${banks} ${banks === 1 ? "bank" : "banks"}` : null, insurers > 0 ? `${insurers} ${insurers === 1 ? "insurer" : "insurers"}` : null].filter(Boolean);
  const notYet = named.length === 0 ? "" : ` The ${named.join(" and ")} here, most often valued against their book, do not open yet.`;
  return `No company in view is priced below its book value per share.${notYet}`;
}

function Medians({ rows }: { rows: ScreenRow[] }) {
  const { medians, count } = summarise(rows);
  if (count < 2) return null;
  const shown: Metric[] = ["marketCap", "gap", "evEbitda", "priceEarnings", "priceToBook", "growth", "margin"];
  return (
    <dl className="screen-medians" aria-label={`Medians of the ${count}`}>
      <span className="text-ink-2">Medians of the {count.toLocaleString("en-US")}</span>
      {shown.map((metric) => (
        <div key={metric} className="flex items-baseline gap-1.5">
          <dt className="text-ink-2">{METRIC_INFO[metric].short}</dt>
          <dd className="figures font-semibold">{METRIC_INFO[metric].format(medians[metric])}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── The page's table ─────────────────────────────────────────────────────────

/** Every company the app values, to filter, sort, chart and set side by side. */
export function Screen({ rows, priceDate }: { rows: ScreenRow[]; priceDate: string | null }) {
  const [query, setQuery] = useScreenQuery();
  const filtered = useMemo(() => filterRows(rows, query), [rows, query]);
  const sorted = useMemo(() => sortRows(filtered, query.sort, query.descending), [filtered, query.sort, query.descending]);

  // The sectors and industries offered, each with how many companies it would show under the other filters.
  const sectorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of filterRows(rows, { ...query, sectors: [], industry: null })) counts.set(row.sector, (counts.get(row.sector) ?? 0) + 1);
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, "en"));
  }, [rows, query]);
  const industries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of filterRows(rows, { ...query, industry: null })) if (row.group) counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, "en"));
  }, [rows, query]);

  const sectorNames = sectorCounts.filter(([sector]) => query.sectors.includes(slug(sector))).map(([sector]) => sector);
  const industryName = industries.find(([group]) => slug(group) === query.industry)?.[0] ?? null;
  const reviewCount = rows.filter((row) => row.state === "review").length;
  const closedCount = rows.filter((row) => row.state === "closed").length;
  const ranges = [query.evEbitda.min, query.evEbitda.max, query.priceEarnings.min, query.priceEarnings.max, query.growthMin].filter((value) => value !== null).length;
  const more = ranges + (query.book ? 1 : 0) + (query.review ? 0 : 1) + (query.closed ? 1 : 0);
  const applied = query.sectors.length + (query.industry ? 1 : 0) + (query.cap ? 1 : 0) + (query.value ? 1 : 0) + more;
  // Keep the most common map settings visible and fold advanced filters into one panel.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // A ready-made screen under the pointer lights up the companies it would keep.
  const [trying, setTrying] = useState<string | null>(null);
  const screenCounts = useMemo(() => new Map(SCREENS.map((screen) => [screen.id, filterRows(rows, applyScreen(query, screen.id))] as const)), [rows, query]);
  const spotlight = useMemo(() => (trying && query.view !== "table" ? new Set((screenCounts.get(trying) ?? []).map((row) => row.ticker)) : null), [trying, screenCounts, query.view]);
  const compared = query.compare.map((ticker) => rows.find((row) => row.ticker === ticker)).filter((row): row is ScreenRow => row !== undefined);

  const set = (change: Partial<ScreenQuery>, typing = false): void => setQuery({ ...query, ...change }, typing);
  const toggleSector = (sector: string): void => {
    const key = slug(sector);
    const sectors = query.sectors.includes(key) ? query.sectors.filter((entry) => entry !== key) : [...query.sectors, key];
    // An industry outside the sectors now chosen would show nothing: it goes with them.
    const keepIndustry = query.industry !== null && rows.some((row) => slug(row.group ?? "") === query.industry && (sectors.length === 0 || sectors.includes(slug(row.sector))));
    set({ sectors, industry: keepIndustry ? query.industry : null });
  };
  const sortBy = (key: SortKey): void =>
    set(query.sort === key ? { descending: !query.descending } : { sort: key, descending: key !== "name" && key !== "sector" });
  const pick = (ticker: string): void =>
    set({ compare: query.compare.includes(ticker) ? query.compare.filter((entry) => entry !== ticker) : [...query.compare, ticker].slice(0, COMPARE_LIMIT) });

  const what = industryName ?? (sectorNames.length === 1 ? sectorNames[0]! : null);
  const dated = priceDate ? ` of ${longDate(priceDate)}` : "";
  const onScreen = activeScreen(query);
  const empty = query.book ? belowBookEmpty(rows, query) : "No company matches these filters.";

  return (
    <section id={COMPANIES_ID}>
      <div className="market-title">
        <h1>{({map: "Market map", spread: "Market spread", chart: "Market chart", table: "Market table"})[query.view]}</h1>
        <p>{title(filtered, what, query.book !== null)}</p>
        {priceDate && <div className="market-date"><MarketDate date={priceDate} /></div>}
      </div>
      <div className="market-tools">
        <Popover active={query.sectors.length > 0} label={query.sectors.length === 0 ? "All sectors" : sectorNames.length === 1 ? sectorNames[0] : `${query.sectors.length} sectors`}>
          <fieldset>
            <legend className="sr-only">Sectors</legend>
            <ul className="grid gap-1">
              {sectorCounts.map(([sector, count]) => (
                <li key={sector}>
                  <Checkbox checked={query.sectors.includes(slug(sector))} onChange={() => toggleSector(sector)}>
                    <span className="flex-1">{sector}</span>
                    <span className="figures text-ink-3">{count}</span>
                  </Checkbox>
                </li>
              ))}
            </ul>
          </fieldset>
          {query.sectors.length > 0 && (
            <button type="button" onClick={() => set({ sectors: [], industry: null })} className={`${TEXT_BUTTON} mt-3`}>
              All sectors
            </button>
          )}
        </Popover>

        {query.view === "map" && (
          <div className="map-settings">
            <select aria-label="Size each company by" value={query.size} onChange={(event) => set({ size: event.target.value as ScreenQuery["size"] })}>
              <option value="fit">Fit tickers</option>
              <option value="cap">Market cap</option>
              <option value="equal">Equal size</option>
            </select>
            <select aria-label="Colour companies by" value={query.colour} onChange={(event) => set({ colour: event.target.value as ColourMetric })}>
              {COLOUR_METRICS.map((metric) => (
                <option key={metric} value={metric}>
                  {METRIC_INFO[metric].short}
                </option>
              ))}
            </select>
          </div>
        )}
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="screen-filters"
          onClick={() => setFiltersOpen((open) => !open)}
          className={`${FIELD} flex items-center gap-1.5 ${applied > 0 ? "font-semibold" : "text-ink-2"}`}
        >
          {applied > 0 ? `Filters (${applied})` : "Filters"}
          <ChevronDown aria-hidden size={14} strokeWidth={2} className={`text-ink-2 ${filtersOpen ? "rotate-180" : ""}`} />
        </button>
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
      <div id="screen-filters" hidden={!filtersOpen}>
        <div role="group" aria-label="Filters" className="my-3 flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="screen-industry">
            Industry
          </label>
          <select
            id="screen-industry"
            value={query.industry ?? ""}
            onChange={(event) => set({ industry: event.target.value || null })}
            className={`${FIELD} max-w-[15rem] max-[40rem]:max-w-[11.5rem] ${query.industry ? "font-semibold" : "text-ink-2"}`}
          >
            <option value="">All industries</option>
            {industries.map(([group, count]) => (
              <option key={group} value={slug(group)}>
                {group} ({count})
              </option>
            ))}
          </select>

          <label className="sr-only" htmlFor="screen-cap">
            Market value
          </label>
          <select
            id="screen-cap"
            value={query.cap ?? ""}
            onChange={(event) => set({ cap: (event.target.value || null) as CapBand | null })}
            className={`${FIELD} ${query.cap ? "font-semibold" : "text-ink-2"}`}
          >
            <option value="">Any market value</option>
            {CAP_BANDS.map((band) => (
              <option key={band.id} value={band.id}>
                {band.label}
              </option>
            ))}
          </select>

          <Segmented
            label="Value against the share price"
            value={query.value ?? "any"}
            onChange={(value) => set({ value: value === "any" ? null : value })}
            options={[
              { value: "any", label: "Any value" },
              { value: "above", label: "Value above price" },
              { value: "below", label: "Below" },
            ]}
          />

          <Popover active={more > 0} label={more > 0 ? `More filters (${more})` : "More filters"}>
            <div className="grid gap-4">
              <RangeFields label="EV / EBITDA" unit="x" range={query.evEbitda} onChange={(evEbitda) => set({ evEbitda }, true)} />
              <RangeFields label="P / E" unit="x" range={query.priceEarnings} onChange={(priceEarnings) => set({ priceEarnings }, true)} />
              <fieldset className="grid gap-1">
                <legend className="mb-1 font-semibold">Revenue growth</legend>
                <NumberField label="At least" unit="%" value={query.growthMin} scale={100} signed onChange={(growthMin) => set({ growthMin }, true)} />
              </fieldset>
              <fieldset className="grid gap-1.5 border-t border-rule pt-3">
                <legend className="sr-only">Which companies</legend>
                <Checkbox checked={query.book !== null} onChange={(below) => set({ book: below ? "below" : null })}>
                  Only those priced below book value
                </Checkbox>
                <Checkbox checked={query.review} onChange={(review) => set({ review })}>
                  With the {reviewCount} whose figures are under review
                </Checkbox>
                <Checkbox checked={query.closed} onChange={(closed) => set({ closed })}>
                  List the {closedCount} that do not open, and why
                </Checkbox>
              </fieldset>
            </div>
          </Popover>

          {isFiltered(query) && (
            <button type="button" onClick={() => setQuery(clearFilters(query))} className={TEXT_BUTTON}>
              <X aria-hidden size={13} strokeWidth={2} />
              Clear the filters
            </button>
          )}
        </div>

        <div role="group" aria-label="Ready-made screens" className="screen-screens" onPointerLeave={() => setTrying(null)}>
          <span className="shrink-0 text-ink-2">Screens</span>
          {SCREENS.map((screen) => {
            const on = onScreen === screen.id;
            const count = screenCounts.get(screen.id)?.length ?? 0;
            return (
              <button
                key={screen.id}
                type="button"
                aria-pressed={on}
                aria-label={`${screen.label}: ${count} ${count === 1 ? "company" : "companies"}`}
                onClick={() => {
                  setTrying(null);
                  setQuery(on ? clearFilters(query) : applyScreen(query, screen.id));
                }}
                onPointerEnter={(event) => event.pointerType === "mouse" && !on && setTrying(screen.id)}
                onFocus={() => !on && setTrying(screen.id)}
                onBlur={() => setTrying(null)}
                className={`flex h-7 shrink-0 items-center gap-1.5 rounded-control border px-2.5 ${on ? "border-claret bg-claret-tint font-semibold text-ink" : "border-field-border text-ink-2 hover:text-ink"}`}
              >
                {screen.label}
                <span className="figures text-ink-3">{count}</span>
              </button>
            );
          })}
          {/* Where most columns have given way, the column to sort by is chosen here; the one chosen is shown. */}
          {query.view === "table" && (
            <label className="screen-sort-select ml-auto flex shrink-0 items-center gap-2 text-ink-2">
              Sort by
              <select value={query.sort} onChange={(event) => sortBy(event.target.value as SortKey)} className={FIELD}>
                <option value="name">Name</option>
                {METRICS.map((metric) => (
                  <option key={metric} value={metric}>
                    {METRIC_INFO[metric].short}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {compared.length > 0 && <Compare rows={compared} onRemove={pick} onClear={() => set({ compare: [] })} />}

      {query.view !== "table" ? (
        <div className="mt-4">
          <ScreenField universe={rows} rows={sorted} mode={query.view} query={query} onQuery={set} spotlight={spotlight} empty={empty} />
          <Medians rows={filtered} />
        </div>
      ) : filtered.length > 0 ? (
        <>
          <Medians rows={filtered} />
          <Table rows={sorted} query={query} onSort={sortBy} onPick={pick} />
        </>
      ) : (
        <p className="border-t border-rule py-6 text-ink-2">
          {empty}{" "}
          <button type="button" onClick={() => setQuery(clearFilters(query))} className="font-semibold text-claret underline underline-offset-2 hover:no-underline">
            Clear the filters
          </button>
        </p>
      )}
      <details className="my-6 max-w-[95ch] text-note text-ink-2">
        <summary className="cursor-pointer font-semibold">Sources and methodology</summary>
        <p className="mt-2">
          Fit tickers allocates 75% of the map by company count and 25% by market cap. Stacked sectors use 90% and 10%.
          Tiles then adjust to fit their labels.
          Choose Market cap for proportional sizing within each sector.
          Tile colours for value vs price are centred on zero. The strongest colours show differences of 50% or more. Other metrics use the median of the companies in view.
          Source: each company&apos;s filings on SEC EDGAR, and saved share prices{dated}. In green, a market price; in italic, a figure derived
          from the filings and the price; upright, the app&apos;s value, by each company&apos;s own method.
          Market value is the price times the diluted shares; EV / EBITDA, P / E and the margin are on the last twelve months, and revenue
          growth is the latest fiscal year on the one before. P / B is the price over common book value per share (shareholders&apos; equity
          less preferred stock), the yield is the last twelve months&apos; dividends paid over the market value of the shares outstanding, and
          return on equity is the last twelve months&apos; net income over common equity. A bank or an insurer has no EV / EBITDA. An
          educational tool, not investment advice.
        </p>
      </details>
    </section>
  );
}
