"use client";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import type { ScreenRow } from "./catalog";
import type { EvidenceField } from "./inspectorView";
import type { Snapshot } from "./data";
import { initial, lists, normalizeFilter, requestFilter, type Filter } from "./filters";
import { availableScope, publicView, screenQuery, type MonitorVisit, type Prefs } from "./preferences";
import { Header, Sheet, ExtraDesks, desks, type Desk, type Menu } from "./Navigation";
import { Inspector } from "./Inspector";
import { CoverageTable, revealRow } from "./CoverageTable";
import { ValuationMap } from "./ValuationMap";
import { Toolbar, Filters, ToolMenu, CoverageRail, SaveScreen, Basis, Columns, Sources } from "./MonitorTools";
import { useTerminalLayout, useWorkspace } from "./useWorkspace";
import { companyMatches, replaceCompany, selectedSymbols, toggleCompany } from "./selection";

const Comparison = dynamic(() => import("./Comparison"));
const Deals = dynamic(() => import("./Deals"), { loading: () => <p>Loading announcements…</p> });
const ResearchDesk = dynamic(() => import("./ResearchDesk").then((x) => x.ResearchDesk));
const Charts = dynamic(() => import("./Charts"));
const Portfolio = dynamic(() => import("./Portfolio"));
const Inbox = dynamic(() => import("./Inbox"));

const titles: Record<Menu, string> = {
  coverage: "Coverage",
  filters: "Filter companies",
  columns: "Table and inspector",
  save: "Saved work",
  sources: "Sources and dates",
  more: "More in Terminal",
  tools: "Screen tools",
  replace: "Replace a company",
  share: "Copy screen link",
  basis: "How to read the figures",
};

function PersonalQuestion({
  ticker,
  p,
  patch,
  version,
  temporary,
}: {
  ticker: string;
  p: Prefs;
  patch: (change: Partial<Prefs>) => void;
  version: string;
  temporary: boolean;
}) {
  const [drafts, write] = useState<Record<string, string>>({});
  const [saved, mark] = useState("");
  const note = drafts[ticker] ?? "";
  return (
    <form
      className="dv-tools dv-question"
      onSubmit={(e) => {
        e.preventDefault();
        if (!note.trim()) return;
        patch({ notes: [{ ticker, body: note.trim(), version }, ...p.notes] });
        write({ ...drafts, [ticker]: "" });
        mark(ticker);
      }}
    >
      <input
        aria-label="Question"
        value={note}
        placeholder="Question for later"
        onChange={(e) => {
          write({ ...drafts, [ticker]: e.target.value });
          mark("");
        }}
      />
      <button disabled={!note.trim()}>Save to Inbox</button>
      {saved === ticker && (
        <p role="status">{temporary ? "Added to Inbox for this visit." : "Question saved to Inbox."}</p>
      )}
    </form>
  );
}

export function Terminal({ data }: { data: Snapshot }) {
  const router = useRouter();
  const {
    p,
    patch,
    desk,
    open,
    message,
    say,
    persistence,
    temporary,
    names,
    groups,
    screen,
    current,
    select,
    previousView,
    endPreview,
    takeArrival,
    checked,
    pick,
    full,
    setFull,
    target,
    setTarget,
  } = useWorkspace(data);
  const { rows, key, date } = data;
  const layout = useTerminalLayout();
  const narrow = layout !== "wide";
  const short = layout === "short";
  const [replacement, replace] = useState("");
  const [chartPreview, chart] = useState<string[] | null>(null);
  const [panel, menu] = useState<Menu | null>(null);
  const [link, setLink] = useState("");
  const [exporting, setExporting] = useState(false);
  const [dismissed, dismiss] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const openEvidence = useRef<() => MonitorVisit["evidence"]>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const restoreVisibleRow = useRef(false);
  const { filter: f, columns, sort, desc, stars } = p;
  const { visible } = screen;
  const active = (target && rows.find((r) => r.ticker === target.ticker)) || current;
  const detached = active !== current;
  const focused = desk === "Monitor" && narrow && !!target;
  const symbols = useMemo(() => selectedSymbols(checked, active?.ticker), [checked, active?.ticker]);

  // The browser can remount Terminal on Back. Save only what this history entry needs.
  const remember = useCallback(() => {
    const table = grid.current?.querySelector(".dv-coverage");
    const visit: MonitorVisit = {
      version: key,
      ticker: current?.ticker ?? null,
      checked,
      full,
      evidence: desk === "Monitor" ? openEvidence.current?.() : undefined,
      top: Math.max(0, table?.scrollTop ?? 0),
      left: Math.max(0, table?.scrollLeft ?? 0),
      preview: previousView || temporary ? publicView(p, current?.ticker ?? "") : undefined,
    };
    try {
      history.replaceState({ ...history.state, dvMonitor: visit }, "");
    } catch {
      // If the browser restricts history writes, the company link should still open.
    }
  }, [current, key, checked, full, desk, previousView, temporary, p]);

  const openModel = useCallback(
    (ticker: string) => {
      remember();
      router.push("/company/" + ticker);
    },
    [remember, router],
  );

  useLayoutEffect(() => {
    if (persistence === "loading") return;
    const visit = takeArrival();
    if (!visit) return;
    const table = grid.current?.querySelector(".dv-coverage");
    const row = table?.querySelector<HTMLElement>("tr[aria-selected=true]");
    if (!table || !row) {
      if (!visit.evidence)
        grid.current?.querySelector<HTMLElement>(".dv-empty button")?.focus({ preventScroll: true });
      return;
    }
    if (row.dataset.ticker !== visit.ticker) return;
    table.scrollTop = visit.top;
    table.scrollLeft = visit.left;
    revealRow(row);
    if (!visit.evidence) row.focus({ preventScroll: true });
  }, [takeArrival, persistence]);

  function focusList(reveal = false) {
    requestAnimationFrame(() => {
      const row = grid.current?.querySelector<HTMLElement>("tr[aria-selected=true]");
      const prior = lastFocus.current;
      const element = prior?.isConnected && row?.contains(prior) ? prior : row;
      element?.focus({ preventScroll: true });
      if (reveal) revealRow(row);
    });
  }
  function back() {
    setTarget(null);
    focusList(!detached);
  }
  function go(next: Desk) {
    if (desk === "Monitor" && next !== "Monitor") {
      const table = grid.current?.querySelector(".dv-coverage");
      const activeRow = table?.querySelector("tr[aria-selected=true]")?.getBoundingClientRect();
      const viewport = table?.getBoundingClientRect();
      // Keep an intentional scroll away from the highlight. Reveal it on return only if it was on screen.
      restoreVisibleRow.current = !!(
        viewport &&
        activeRow &&
        activeRow.bottom <= viewport.bottom + 1 &&
        activeRow.top >= viewport.top + (table?.querySelector("thead")?.getBoundingClientRect().height ?? 0) - 1
      );
    }
    if (next === "Monitor" && desk === "Monitor" && target) back();
    if (next === "Monitor" && desk !== "Monitor") {
      if (narrow) setTarget(null);
      focusList(restoreVisibleRow.current);
    }
    menu(null);
    chart(null);
    say("");
    open(next);
    window.scrollTo(0, 0);
  }
  function apply(filter: Filter) {
    patch({ filter: normalizeFilter(filter), selected: "" });
    setTarget(null);
    go("Monitor");
    if (document.activeElement?.closest(".dv-command")) focusList(true);
  }
  function setFilter(change: Partial<Filter>) {
    setTarget(null);
    patch({ filter: { ...f, ...change } });
    say("");
  }
  function restoreScreen(saved: Prefs["screens"][number]) {
    if (!availableScope(p, saved.filter.scope)) return;
    // Choosing a named local screen ends a link preview. Ordinary edits stay temporary.
    if (previousView) endPreview(true);
    patch({
      filter: normalizeFilter(saved.filter),
      columns: saved.columns,
      selected: saved.selected ?? "",
      sort: saved.sort ?? sort,
      desc: saved.desc ?? desc,
      width: saved.width ?? p.width,
    });
    setTarget(null);
    go("Monitor");
    if (document.activeElement?.closest(".dv-command")) focusList(true);
  }
  const highlight = useCallback(
    (ticker: string) => {
      patch({ selected: ticker });
      setTarget(null);
    },
    [patch, setTarget],
  );
  const inspect = useCallback(
    (r: ScreenRow, field?: EvidenceField, filings = false) => {
      const inList = visible.includes(r);
      const focusedElement = document.activeElement;
      lastFocus.current = focusedElement instanceof HTMLElement ? focusedElement : null;
      select(r.ticker, inList);
      setTarget((prev) => ({
        ticker: r.ticker,
        field,
        filingsTrace: filings ? (prev?.filingsTrace ?? 0) + 1 : 0,
        trace: field ? (prev?.trace ?? 0) + 1 : 0,
      }));
      menu(null);
      open("Monitor");
      say("");
      chart(null);
      if (inList && !focusedElement?.closest(".dv-coverage"))
        requestAnimationFrame(() => {
          const row = grid.current?.querySelector<HTMLElement>("tr[aria-selected=true]");
          // A keyboard command should hand the arrow keys and Space straight to the result.
          if (!narrow && !field && !filings) row?.focus({ preventScroll: true });
          revealRow(row);
        });
    },
    [visible, select, say, open, narrow, setTarget],
  );

  useLayoutEffect(() => {
    const box = inspector.current;
    if (!box) return;
    if (target?.trace) return;
    box.scrollTop = 0;
    if (focused || detached) box.querySelector<HTMLElement>(".dv-back")?.focus({ preventScroll: true });
  }, [active?.ticker, target, focused, detached]);

  const mark = useCallback(
    (ticker: string) => {
      const next = toggleCompany(checked, ticker);
      if (next) pick(next);
      else {
        replace(ticker);
        menu("replace");
      }
    },
    [checked, pick],
  );

  function run(raw: string) {
    const q = raw.trim();
    const parsed = requestFilter(q);
    const [symbol, action, ...rest] = q.toUpperCase().split(/[\s,]+/);
    const found = rows.find((r) => r.ticker === symbol);
    const item = desks.find((d) => d.toLowerCase() === q.toLowerCase());
    const coverage = [...Object.keys(lists), "All companies", "Sector models", "Review queue", "Starred"].find(
      (name) => name.toLowerCase() === q.toLowerCase(),
    );
    if (item) go(item);
    else if (/^(chemicals )?transactions$/i.test(q)) go("Deals");
    else if (parsed) apply(parsed);
    else if (coverage) apply({ ...initial, scope: coverage });
    else if (symbol === "COMPARE") {
      const tickers = [action, ...rest];
      if (
        tickers.length < 2 ||
        tickers.length > 4 ||
        new Set(tickers).size !== tickers.length ||
        !tickers.every((t) => Object.hasOwn(names, t))
      ) {
        say("Compare two to four different covered tickers. Try Compare AMZN MSFT GOOGL.");
        return false;
      }
      pick(tickers);
      go("Compare");
    } else if (
      found &&
      !rest.length &&
      (!action || ["FINANCIALS", "COMPS", "DCF", "LBO", "VALUATION", "CHART", "MEMO", "FILINGS"].includes(action))
    ) {
      if (action === "CHART") {
        go("Charts");
        chart([symbol]);
      } else if (action && action !== "FILINGS") {
        if (found.state === "closed") {
          say(found.note ?? "Company model unavailable.");
          return false;
        }
        remember();
        router.push(
          "/company/" + symbol + "?view=" + (action === "VALUATION" ? "overview" : action.toLowerCase()),
        );
      } else inspect(found, undefined, action === "FILINGS");
    } else {
      const matches = companyMatches(rows, q);
      const first = matches[0];
      if (first && (matches.length === 1 || first.name.toLowerCase() === q.toLowerCase())) inspect(first);
      else if (
        q &&
        (matches.length ||
          rows.some((r) => [r.group, r.sector].some((v) => v?.toLowerCase().includes(q.toLowerCase()))))
      )
        apply({ ...initial, text: q });
      else {
        say(
          "Unrecognized command. Try a company name, APD financials, NVDA chart or Specialty chemicals up to 15x.",
        );
        return false;
      }
    }
    return true;
  }

  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || panel || e.isComposing || document.querySelector("dialog[open]")) return;
    const editing = (e.target as HTMLElement)?.closest(
      "input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]",
    );
    if ((e.key === "/" && !editing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
      e.preventDefault();
      if (focused) setTarget(null);
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    } else if (e.key === "Escape" && (!editing || editing.tagName === "SELECT")) {
      if (message) say("");
      else if (desk !== "Monitor") go("Monitor");
      else if (target) back();
    }
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcut(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  async function share() {
    const query = screenQuery(p, current?.ticker ?? "");
    if (!query) return;
    const url = location.origin + location.pathname + "?" + query;
    try {
      await navigator.clipboard.writeText(url);
      menu(null);
      say("Screen link copied. Personal notes and lists stay local.");
    } catch {
      setLink(url);
      menu("share");
    }
  }
  async function saveExcel() {
    if (exporting || !visible.length) return;
    setExporting(true);
    menu(null);
    try {
      const { exportCoverage } = await import("./coverageExport");
      await exportCoverage({ data, rows: visible, columns, filter: f, sort, desc, screen });
    } catch {
      say("Workbook export failed. Please retry.");
    } finally {
      setExporting(false);
    }
  }
  const overview = (
    <ValuationMap
      screen={screen}
      filter={f}
      date={date}
      compact={p.compact}
      toggle={() => patch({ compact: !p.compact })}
      apply={(position) => setFilter({ position })}
      explain={() => menu("basis")}
    />
  );
  const controls = { p, patch, setFilter, screen, menu, saveExcel, exporting, share };
  const nav = { desk, go, count: checked.length, menu };
  const linked = { rows, date, symbols, version: key, onSymbolsChange: pick };
  const last = p.screens.findLast((saved) => availableScope(p, saved.filter.scope));
  const warning =
    temporary && !dismissed
      ? persistence === "corrupt"
        ? "Saved work could not be read. The original data is untouched. Changes are temporary."
        : "Browser storage is unavailable. Changes are temporary."
      : "";

  return (
    <div
      className={
        "dv-terminal" + (desk === "Monitor" ? " dv-monitor-active" : "") + (focused ? " dv-in-detail" : "")
      }
      onClickCapture={(event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (event.target instanceof Element && event.target.closest('a[href^="/company/"]')) remember();
      }}
      style={{ "--inspector": p.width + "px" } as React.CSSProperties}
    >
      <Header
        {...nav}
        input={input}
        rows={rows}
        run={run}
        recent={p.recent}
        closeDate={short && desk === "Monitor" ? date : undefined}
        resume={last ? () => restoreScreen(last) : undefined}
      />
      {previousView && desk === "Monitor" && !focused && (
        <div className="dv-message dv-preview-actions" role="region" aria-label="Shared screen preview">
          <span>Shared screen</span>
          <button
            aria-label="Restore previous view"
            onClick={() => {
              endPreview(false);
              setTarget(null);
              setFull(false);
              go("Monitor");
              focusList(true);
            }}
          >
            Restore<span> previous view</span>
          </button>
          <button aria-label="Keep this view" onClick={() => endPreview(true)}>
            Keep<span> this view</span>
          </button>
        </div>
      )}
      {(message || warning) && (
        <div className="dv-message" role="status">
          {message || warning}
          <button aria-label="Dismiss" onClick={() => (message ? say("") : dismiss(true))}>
            <X size={16} />
          </button>
        </div>
      )}

      <div className="dv-monitor" hidden={desk !== "Monitor"}>
        {!short && overview}
        <div className={"dv-grid" + (!active ? " dv-no-detail" : "")} ref={grid}>
          <main>
            <Toolbar {...controls} full={full} setFull={setFull} overview={short && overview} />
            {checked.length > 0 && (
              <div className="dv-selection">
                {checked.map((t) => (
                  <button key={t} aria-label={"Remove " + t} onClick={() => mark(t)}>
                    {t} <X size={12} />
                  </button>
                ))}
                <button onClick={() => go("Compare")}>
                  Compare <ArrowRight size={13} />
                </button>
              </div>
            )}
            {visible.length > 0 ? (
              <CoverageTable
                rows={visible}
                selected={current?.ticker}
                compare={checked}
                columns={columns}
                sort={sort}
                desc={desc}
                sortBy={(k) => patch({ sort: k, desc: k === sort ? !desc : k !== "ticker" })}
                full={full}
                mark={mark}
                inspect={inspect}
                highlight={highlight}
                openModel={openModel}
                explain={() => menu("basis")}
              />
            ) : (
              <div className="dv-empty">
                <h2>
                  {f.scope === "Starred" && !stars.length
                    ? "Star a company to start this list"
                    : "No matching companies"}
                </h2>
                <p>Try clearing one condition or browse all saved companies.</p>
                <div className="dv-buttons">
                  {f.text && <button onClick={() => setFilter({ text: "" })}>Clear search</button>}
                  {f.position && (
                    <button onClick={() => setFilter({ position: undefined })}>Clear comparison</button>
                  )}
                  <button onClick={() => menu("filters")}>Edit filters</button>
                  <button onClick={() => apply(initial)}>Show all companies</button>
                </div>
              </div>
            )}
          </main>
          {active && (
            <div
              ref={inspector}
              className={"dv-inspector" + (target ? " expanded" : "") + (detached ? " dv-external" : "")}
            >
              <div className="dv-return">
                <button className="dv-back" onClick={back}>
                  <ArrowLeft size={16} /> Back to list
                </button>
                {detached && <span>Outside this screen</span>}
                <button
                  className="dv-add-current"
                  aria-pressed={checked.includes(active.ticker)}
                  onClick={() => mark(active.ticker)}
                >
                  {checked.includes(active.ticker) ? "Checked" : "Compare"} {active.ticker}
                </button>
                <ThemeToggle />
              </div>
              <Inspector
                row={active}
                version={key}
                date={date}
                names={names}
                field={target?.field ?? "price"}
                openEvidence={openEvidence}
                restoredPeer={target?.omitted}
                trace={target?.trace ?? 0}
                filingsTrace={target?.filingsTrace ?? 0}
                cases={p.cases.filter((c) => c.ticker === active.ticker)}
                saveCase={(c) => patch({ cases: [c, ...p.cases] })}
                star={stars.includes(active.ticker)}
                toggle={() =>
                  patch({
                    stars: stars.includes(active.ticker)
                      ? stars.filter((t) => t !== active.ticker)
                      : [...stars, active.ticker],
                  })
                }
              />
              <PersonalQuestion p={p} patch={patch} ticker={active.ticker} version={key} temporary={temporary} />
            </div>
          )}
        </div>
      </div>

      {desk === "Compare" && (
        <Comparison
          data={data}
          selected={checked}
          active={active}
          go={go}
          pick={pick}
          mark={mark}
          inspect={inspect}
        />
      )}
      {desk === "Charts" && (
        <Charts {...linked} symbols={chartPreview ?? symbols} onSymbolsChange={chartPreview ? chart : pick}>
          {chartPreview && (
            <div className="dv-message dv-preview-actions">
              <span>
                {chartPreview.length === 1 ? chartPreview[0] + " · Single-company chart" : "Temporary chart"}
              </span>
              {chartPreview.length > 0 && (
                <button
                  onClick={() => {
                    pick(chartPreview);
                    chart(null);
                  }}
                >
                  Use as comparison
                </button>
              )}
              <button onClick={() => chart(null)}>
                Return to {checked.length ? "comparison" : "Monitor selection"}
              </button>
            </div>
          )}
        </Charts>
      )}
      {desk === "Research" && <ResearchDesk {...linked} />}
      {desk === "Portfolio" && <Portfolio rows={rows} date={date} />}
      {desk === "Deals" && <Deals />}
      {desk === "Inbox" && (
        <Inbox p={p} data={data} patch={patch} groups={groups} run={run} restoreScreen={restoreScreen} />
      )}
      {panel && (
        <Sheet title={titles[panel]} key={panel} close={() => menu(null)} side={panel === "coverage"}>
          {panel === "more" && <ExtraDesks {...nav} />}
          {panel === "coverage" && (
            <CoverageRail
              rows={rows}
              groups={groups}
              p={p}
              restore={restoreScreen}
              apply={apply}
              run={run}
              menu={menu}
            />
          )}
          {panel === "tools" && <ToolMenu {...controls} />}
          {panel === "filters" && <Filters {...controls} rows={rows} />}
          {panel === "columns" && (
            <Columns
              p={p}
              patch={patch}
              show={() => {
                setFull(true);
                menu(null);
              }}
            />
          )}
          {panel === "save" && (
            <SaveScreen
              p={p}
              patch={patch}
              rows={rows}
              selected={current?.ticker}
              screen={screen}
              temporary={temporary}
              restore={restoreScreen}
              finish={() => {
                menu(null);
                say(temporary ? "Screen saved for this visit." : "Screen saved in this browser.");
              }}
            />
          )}
          {panel === "sources" && <Sources data={data} />}
          {panel === "basis" && <Basis />}
          {panel === "share" && (
            <>
              <p>Copy this public view. Private lists, questions and positions stay in your browser.</p>
              <input aria-label="Screen link" readOnly value={link} onFocus={(e) => e.target.select()} />
            </>
          )}
          {panel === "replace" && (
            <>
              <p>Four companies are checked. Which one should {replacement} replace?</p>
              <div className="dv-extra">
                {checked.map((t) => (
                  <button
                    key={t}
                    aria-label={"Replace " + t}
                    onClick={() => {
                      pick(replaceCompany(checked, t, replacement));
                      menu(null);
                    }}
                  >
                    {t} <span>{names[t]}</span>
                  </button>
                ))}
              </div>
              <button onClick={() => menu(null)}>Cancel</button>
            </>
          )}
        </Sheet>
      )}
      <footer>DeepValue · Saved research for education only · Logos by Logo.dev</footer>
    </div>
  );
}
