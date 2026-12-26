import { builtIndexNote } from "@/data/marketStatus";
import { MarketDate } from "@/components/ui/MarketDate";
import { useState, type ReactNode } from "react";
import { longDate } from "@/workspace/format";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  Columns3,
  Download,
  Ellipsis,
  Filter as FilterIcon,
  Link2,
  PanelLeft,
  Search,
  X,
} from "lucide-react";
import { METRICS, type Metric, type ScreenRow } from "./catalog";
import { columnName } from "./CoverageTable";
import { Rules, Watchlists } from "./Controls";
import {
  findRows,
  initial,
  lists,
  positions,
  positionNames,
  specialty,
  type Filter,
  type Screen,
  type Sort,
} from "./filters";
import { availableScope, fresh, shareable, type Prefs } from "./preferences";
import type { Menu } from "./Navigation";
import type { Snapshot } from "./data";

type PrefControls = { p: Prefs; patch: (change: Partial<Prefs>) => void };
type Tools = PrefControls & {
  screen: Screen;
  menu: (next: Menu | null) => void;
  setFilter: (part: Partial<Filter>) => void;
  saveExcel: () => void;
  exporting: boolean;
  share: () => void;
};
type Saved = Prefs["screens"][number];

export function CoverageRail({
  rows,
  p,
  groups,
  restore,
  apply,
  run,
  menu,
}: {
  rows: ScreenRow[];
  p: Prefs;
  groups: Record<string, string[]>;
  restore: (s: Saved) => void;
  apply: (f: Filter) => void;
  run: (q: string) => void;
  menu: Tools["menu"];
}) {
  const scope = (name: string) => (
    <button key={name} aria-pressed={p.filter.scope === name} onClick={() => apply({ ...initial, scope: name })}>
      {name}
      <small>{findRows(rows, { ...initial, scope: name }, groups).length}</small>
    </button>
  );
  return (
    <div className="dv-lists">
      {["All companies", "Sector models", "Review queue", "Starred"].map(scope)}
      <span className="dv-eyebrow">Industries and themes</span>
      {Object.keys(lists).map(scope)}
      <button className="dv-feature" onClick={() => apply(specialty)}>
        Specialty chemicals ≤ 15x <ArrowUpRight size={16} />
      </button>
      {!!p.lists.length && (
        <>
          <span className="dv-eyebrow">Watchlists</span>
          {p.lists.map((l) => scope("List · " + l.name))}
        </>
      )}
      {!!p.screens.length && (
        <>
          <span className="dv-eyebrow">Saved screens</span>
          {p.screens.map((s) => (
            <button key={s.name} disabled={!availableScope(p, s.filter.scope)} onClick={() => restore(s)}>
              {s.name}
              {!availableScope(p, s.filter.scope) && " · Watchlist unavailable"}
            </button>
          ))}
        </>
      )}
      <button onClick={() => menu("save")}>
        Manage saved work <Bookmark size={15} />
      </button>
      {!!p.recent.length && (
        <>
          <span className="dv-eyebrow">Recent</span>
          {p.recent.map((t) => (
            <button key={t} onClick={() => run(t)}>
              {t}
              <small>{rows.find((r) => r.ticker === t)?.name}</small>
            </button>
          ))}
        </>
      )}
    </div>
  );
}

const hasRules = (f: Filter) =>
  [f.sector, f.country, f.maxEV, f.minGrowth, f.hideReview].filter(Boolean).length + (f.rules?.length ?? 0);

function SortControl({ p, patch }: PrefControls) {
  const Arrow = p.desc ? ArrowDown : ArrowUp;
  return (
    <div className="dv-sort">
      <select
        aria-label="Sort companies"
        value={p.sort}
        onChange={(e) => patch({ sort: e.target.value as Sort, desc: e.target.value !== "ticker" })}
      >
        {(["ticker", ...METRICS] as const).map((k) => (
          <option key={k} value={k}>
            {columnName(k)}
          </option>
        ))}
      </select>
      <button aria-label={p.desc ? "Sort ascending" : "Sort descending"} onClick={() => patch({ desc: !p.desc })}>
        <Arrow size={14} />
      </button>
    </div>
  );
}

function Find({ p, setFilter }: Pick<Tools, "p" | "setFilter">) {
  return (
    <div className="dv-find">
      <Search size={14} />
      <input
        aria-label="Filter list"
        value={p.filter.text}
        placeholder="Filter list"
        onChange={(e) => setFilter({ text: e.target.value })}
      />
      {p.filter.text && (
        <button aria-label="Clear search" onClick={() => setFilter({ text: "" })}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

function Actions({ menu, p, screen, share, saveExcel, exporting }: Tools) {
  const canShare = shareable(p.filter.scope);
  return (
    <>
      <button onClick={() => menu("columns")} aria-label="Configure columns" title="Configure columns">
        <Columns3 size={15} />
        <span>Columns</span>
      </button>
      <button onClick={() => menu("save")} aria-label="Save screen" title="Save screen">
        <Bookmark size={15} />
        <span>Save</span>
      </button>
      <button
        disabled={!canShare}
        onClick={share}
        aria-label="Copy screen link"
        title={canShare ? "Copy screen link" : "Personal watchlists stay in this browser"}
      >
        <Link2 size={15} />
        <span>Copy link</span>
      </button>
      <button
        className="dv-export"
        onClick={saveExcel}
        disabled={!screen.visible.length || exporting}
        aria-label="Export frozen screen to Excel"
        title="Frozen screen · Excel"
      >
        <Download size={15} />
        {exporting ? "Preparing…" : "Excel"}
      </button>
    </>
  );
}

export function Toolbar(
  props: Tools & { overview?: ReactNode; full: boolean; setFull: (value: boolean) => void },
) {
  const { menu, p, screen, full, setFull } = props;
  const count = hasRules(p.filter);
  const n = screen.visible.length;
  return (
    <div className="dv-toolbar">
      <button
        aria-label={"Coverage list, " + p.filter.scope}
        onClick={() => menu("coverage")}
        className="dv-scope"
      >
        <PanelLeft size={16} />
        <span>{p.filter.scope}</span>
        <ChevronDown size={13} />
      </button>
      <strong aria-live="polite" aria-atomic="true">
        {n} <span>{n === 1 ? "result" : "results"}</span>
      </strong>
      {props.overview}
      <Find {...props} />
      <button aria-label="Filters" aria-pressed={count > 0} onClick={() => menu("filters")}>
        <FilterIcon size={14} />
        <span>Filters</span>
        {count > 0 ? " " + count : ""}
      </button>
      <button className="dv-show-full" aria-pressed={full} onClick={() => setFull(!full)}>
        {full ? "Summary" : "Full columns"}
      </button>
      <SortControl {...props} />
      <div className="dv-actions">
        <Actions {...props} />
      </div>
      <button className="dv-tool-menu" aria-label="Screen tools" onClick={() => menu("tools")}>
        <Ellipsis size={17} />
      </button>
    </div>
  );
}

export function ToolMenu(props: Tools) {
  return (
    <>
      <Find {...props} />
      <h3>Sort companies</h3>
      <SortControl {...props} />
      <div className="dv-extra">
        <Actions {...props} />
        <button onClick={() => props.menu("basis")}>How to read the figures</button>
        <button onClick={() => props.patch({ compact: !props.p.compact })}>
          {props.p.compact ? "Expand" : "Collapse"} overview
        </button>
      </div>
      <p>
        Excel freezes the visible rows and their saved assumptions. Open a company model for its editable workbook.
      </p>
      {!shareable(props.p.filter.scope) && <p>Personal watchlists can’t be shared by link.</p>}
    </>
  );
}

export function Filters({ p, setFilter, rows, screen, menu }: Tools & { rows: ScreenRow[] }) {
  const f = p.filter;
  return (
    <div className="dv-filter-panel">
      <Find p={p} setFilter={setFilter} />
      <div className="dv-tools dv-filter-fields">
        <label>
          Estimates vs close
          <select
            value={f.position ?? ""}
            onChange={(e) => setFilter({ position: (e.target.value || undefined) as Filter["position"] })}
          >
            <option value="">All positions</option>
            {positions.map((k) => (
              <option key={k} value={k}>
                {positionNames[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          EV / EBITDA ≤{" "}
          <input type="number" step="any" value={f.maxEV} onChange={(e) => setFilter({ maxEV: e.target.value })} />{" "}
          ×
        </label>
        <label>
          FY growth ≥{" "}
          <input
            type="number"
            step="any"
            value={f.minGrowth}
            onChange={(e) => setFilter({ minGrowth: e.target.value })}
          />{" "}
          %
        </label>
        <label>
          <input
            type="checkbox"
            checked={f.hideReview}
            onChange={() => setFilter({ hideReview: !f.hideReview })}
          />
          Hide review flags
        </label>
        <Rules rows={rows} f={f} change={setFilter} />
      </div>
      <p>
        {screen.total} match before comparing models. {screen.eligible} have a positive close and two positive
        estimates.
      </p>
      {screen.excluded.length > 0 && (
        <details>
          <summary>{screen.excluded.length} exclusions from other rules</summary>
          {screen.excluded.map(({ row, reason }) => (
            <p key={row.ticker}>
              <b>{row.ticker}</b> · {reason}
            </p>
          ))}
        </details>
      )}
      <div className="dv-sheet-end">
        <button
          onClick={() =>
            setFilter({ ...initial, scope: f.scope, country: "", sector: "", rules: [], position: undefined })
          }
        >
          Clear filters
        </button>
        <button className="dv-primary" onClick={() => menu(null)}>
          Show {screen.visible.length} results
        </button>
      </div>
    </div>
  );
}

const columnSets: [string, Metric[]][] = [
  ["Valuation", ["price", "value", "gap", "dispersion", "evEbitda", "priceEarnings"]],
  ["Growth & margins", ["price", "revenue", "growth", "gross", "ebitdaGrowth", "margin"]],
  ["Debt & coverage", ["price", "leverage", "coverage", "workingCapital", "ebitda", "fcfYield"]],
  ["Income & returns", ["price", "dividendYield", "fcfYield", "roic", "returnOnEquity", "priceToBook"]],
];
export function Columns({ p, patch, show }: PrefControls & { show: () => void }) {
  const columns = p.columns;
  function toggle(k: Metric) {
    const next = columns.includes(k) ? columns.filter((c) => c !== k) : [...columns, k];
    patch({ columns: next.length ? next : ["price"] });
  }
  return (
    <>
      <p>
        The full table always includes the company, saved close and two estimates. Pick a set or add individual
        columns in the order you want.
      </p>
      <div className="dv-column-grid" role="group" aria-label="Column sets">
        {columnSets.map(([name, fields]) => (
          <button
            key={name}
            aria-pressed={columns.join() === fields.join()}
            onClick={() => patch({ columns: fields })}
          >
            {name}
          </button>
        ))}
      </div>
      <p className="dv-column-order" aria-live="polite">
        {columns
          .filter((k) => k !== "price")
          .map(columnName)
          .join(" · ") || "Base columns only"}
      </p>
      <label className="dv-resize">
        Inspector
        <input
          type="range"
          min="300"
          max="540"
          step="10"
          value={p.width}
          onChange={(e) => patch({ width: +e.target.value })}
        />
        {p.width}px
      </label>
      <div className="dv-column-grid">
        {METRICS.filter((k) => k !== "price").map((k) => (
          <button key={k} aria-pressed={columns.includes(k)} onClick={() => toggle(k)}>
            {columnName(k)}
            {columns.includes(k) && <Check size={14} />}
          </button>
        ))}
      </div>
      <div className="dv-sheet-end">
        <button onClick={() => patch({ columns: fresh.columns, width: fresh.width })}>
          Restore default columns
        </button>
        <button className="dv-primary" onClick={show}>
          Show full table
        </button>
      </div>
    </>
  );
}

export function SaveScreen({
  p,
  patch,
  rows,
  selected,
  restore,
  finish,
  screen,
  temporary,
}: PrefControls & {
  rows: ScreenRow[];
  selected?: string;
  restore: (s: Saved) => void;
  finish: () => void;
  screen: Screen;
  temporary: boolean;
}) {
  const [name, naming] = useState("");
  const saved = p.screens.find((s) => s.name === name.trim());
  return (
    <>
      <p>
        {temporary
          ? "Browser storage unavailable. Changes last until you leave Terminal."
          : "Saved screens and watchlists stay in this browser."}
      </p>
      <div className="dv-saved-scope">
        {p.filter.scope} · {screen.visible.length} results · {columnName(p.sort)} {p.desc ? "↓" : "↑"}
      </div>
      <form
        className="dv-tools"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          patch({
            screens: [
              ...p.screens.filter((s) => s !== saved),
              {
                name: name.trim(),
                filter: p.filter,
                selected,
                columns: p.columns,
                sort: p.sort,
                desc: p.desc,
                width: p.width,
                members: screen.visible.map((r) => r.ticker),
              },
            ],
          });
          finish();
        }}
      >
        <input
          aria-label="Screen name"
          placeholder="Name this screen"
          maxLength={40}
          value={name}
          onChange={(e) => naming(e.target.value)}
        />
        <button className="dv-primary" disabled={!name.trim()}>
          {saved ? "Update screen" : temporary ? "Save for now" : "Save locally"}
        </button>
      </form>
      {p.screens.map((s) => (
        <div key={s.name} className="dv-saved">
          <button disabled={!availableScope(p, s.filter.scope)} onClick={() => restore(s)}>
            {s.name}
            {!availableScope(p, s.filter.scope) && " · Watchlist unavailable"}
          </button>
          <button
            aria-label={"Remove screen " + s.name}
            onClick={() => patch({ screens: p.screens.filter((x) => x !== s) })}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <Watchlists rows={rows} ticker={selected} p={p} patch={patch} />
    </>
  );
}

export function Sources({ data }: { data: Snapshot }) {
  return (
    <>
      <p>Saved quotes and SEC EDGAR filings · Snapshot {data.key}</p>
      <dl className="dv-dates">
        <dt>Closing prices</dt>
        <dd>{data.date ? <MarketDate date={data.date} version={data.key} /> : "Mixed dates"}</dd>
        <dt>Index membership</dt>
        <dd>{longDate(data.membership)}</dd>
        <dt>Treasury rates</dt>
        <dd>{longDate(data.treasury)}</dd>
        <dt>Latest beta week starts</dt>
        <dd>{longDate(data.beta)}</dd>
      </dl>
      {builtIndexNote() && <p data-index-note>{builtIndexNote()}</p>}
      <p>
        Only closed weeks and months enter the model.{" "}
        {data.lateBetas == null
          ? "The timing of beta inputs is unavailable."
          : data.lateBetas + " of " + data.betaCount + " weekly labels fall after the close."}{" "}
        Mixed dates prevent a point-in-time backtest.
      </p>
      <p>
        Click a figure to see its definition and source. Commands use saved data and local rules. The Inbox checks
        thresholds when you open the app.
      </p>
      <div className="dv-extra">
        <a href="/valuation-changes-2026-12-12.csv" download>
          Historical changes · Dec 12, 2026 CSV
        </a>
        <a href="/api/terminal?symbols=APD,PPG">Data API ↗</a>
        <a href="/excel/manifest.xml" download>
          Excel pilot manifest
        </a>
      </div>
      <p>For education only. Company logos by Logo.dev.</p>
    </>
  );
}

export function Basis() {
  return (
    <>
      <p>
        Each line joins two estimates of what one share could be worth. The center marks that company’s saved
        closing price in USD. Tap a group to see its companies, then tap it again to remove the filter.
      </p>
      <h3>
        <span className="dv-dot" /> Discounted cash flow (DCF)
      </h3>
      <p>
        The model discounts future cash flows to today and deducts net claims. Open the company to test
        assumptions.
      </p>
      <h3>
        <span className="dv-square" /> Comparable companies
      </h3>
      <p>
        The peer estimate uses the median EV / EBITDA multiple applied to the company’s adjusted earnings. The
        trading multiple column shows the company’s own ratio.
      </p>
      <h3>Reading the scale</h3>
      <p>
        Only positive closes and positive pairs enter the chart. A pair disagrees when the estimates lie on
        opposite sides of the close. A match with the close is counted separately. Lines are ordered by their
        midpoint within each group.
      </p>
      <p>
        The scale stops at ±100%. A chevron marks a capped row. Exact amounts appear in the full columns and
        inspector. The spread is the absolute difference between estimates divided by the close.
      </p>
      <p>
        Value gap uses the named headline method divided by the close, minus one. These differences describe saved
        assumptions and do not predict returns.
      </p>
      <p>
        FY is a fiscal year. LTM is the last twelve months. Select a metric for the period, unit and basis. A dash
        means a figure is unavailable or does not apply.
      </p>
      <h3>Keyboard</h3>
      <p>
        Press / or ⌘/Ctrl K to search. Move through the table with ↑ and ↓. Space checks a company, Enter opens the
        model and Escape returns you to the list.
      </p>
    </>
  );
}
