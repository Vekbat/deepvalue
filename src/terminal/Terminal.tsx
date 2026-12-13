"use client";
import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ChartNoAxesCombined,
  BriefcaseBusiness,
  BookOpen,
  Search,
  Columns3,
  Link2,
  Download,
  ArrowRight,
  PanelLeft,
  FileText,
  Inbox,
  ArrowUpRight,
} from "lucide-react";
import { Wordmark } from "@/components/shell/Wordmark";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { METRICS, METRIC_INFO, type Metric, type ScreenRow } from "./catalog";
import { lists, initial, specialty, findRows, ranked, requestFilter, screenReason, type Filter } from "./filters";
import type { Snapshot } from "./data";
import { fresh, changes, restore, type Prefs } from "./preferences";
import { download } from "./download";
import { Inspector } from "./Inspector";
const Deals = dynamic(() => import("./Deals"), { loading: () => <p>Loading announcements…</p> });
import { Rules, Watchlists, Alerts } from "./Controls";
import { scale, units } from "./catalog";
const ResearchDesk = dynamic(() => import("./ResearchDesk").then((x) => x.ResearchDesk));
const Charts = dynamic(() => import("./Charts"));
const Portfolio = dynamic(() => import("./Portfolio"));
const storage = "deepvalue:terminal:v1";
const desks = ["Monitor", "Charts", "Deals", "Research", "Portfolio", "Inbox"] as const;
type Desk = (typeof desks)[number];
function Range({ r }: { r: ScreenRow }) {
  const a = r.valuation?.dcf,
    b = r.valuation?.evEbitda,
    p = r.price;
  if (a == null || b == null || p == null || p <= 0) return <>—</>;
  const x = (v: number) => Math.min(98, Math.max(2, 50 + 50 * (v / p - 1)));
  return (
    <svg viewBox="0 0 100 20" width="100" role="img" aria-label={"DCF $" + a + " and peers $" + b + " vs close $" + p}>
      <path d="M50 1 V19" stroke="#718185" />
      <line x1={x(a)} y1="10" x2={x(b)} y2="10" stroke="#899c9e" strokeWidth="1.6" />
      <circle cx={x(a)} cy="10" r="3" fill="var(--salmon)" />
      <rect x={x(b) - 2.6} y="7.4" width="5.2" height="5.2" fill="var(--mint)" />
    </svg>
  );
}
export function Terminal({ data }: { data: Snapshot }) {
  const router = useRouter();
  const [p, update] = useState(fresh),
    [ready, setReady] = useState(false),
    [desk, open] = useState<Desk>("Monitor");
  const [feedback, say] = useState(""),
    [command, type] = useState(""),
    [edit, editing] = useState(""),
    [name, naming] = useState(""),
    [drawer, expand] = useState(false),
    [field, show] = useState<Metric>("price"),
    [drafts, write] = useState<Record<string, string>>({});
  const [compare, setCompare] = useState<string[]>([]);
  const [trace, setTrace] = useState(0);
  const [suggest, setSuggest] = useState(false),
    [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const { filter: f, selected, columns, sort, desc, stars, screens } = p;
  const { rows, key, date } = data;
  const patch = (diff: Partial<Prefs>) => update((s) => ({ ...s, ...diff }));
  const setFilter = (part: Partial<Filter>) => patch({ filter: { ...f, ...part } });
  const remember = (t: string) => [t, ...p.recent.filter((v) => v !== t)].slice(0, 6);
  const select = (t: string) => {
    patch({ selected: t, recent: remember(t) });
    expand(true);
  };
  const groups = {
    ...lists,
    Starred: stars,
    ...Object.fromEntries(p.lists.map((l) => ["List · " + l.name, l.tickers])),
  };
  const scopes = [...Object.keys(groups), "All companies", "Method gaps", "Review queue"];
  const base = findRows(rows, f, groups),
    visible = ranked(
      base.filter((r) => !screenReason(r, f)),
      sort,
      desc,
    );
  const current = visible.find((r) => r.ticker === selected) ?? visible[0];
  const note = current ? (drafts[current.ticker] ?? "") : "";
  const activeRules = !!(f.maxEV || f.minGrowth || f.hideReview || f.rules?.length || f.sector || f.country);
  const checks = desk === "Inbox" ? changes(rows, p.checkpoint) : [];
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    let raw = null;
    try {
      raw = localStorage.getItem(storage);
    } catch {}
    // Hydrate browser-local work only after the server markup is visible.
    queueMicrotask(() => {
      const restored = restore(raw, query);
      update(restored);
      if (query.has("screen") && restored.filter.symbols) {
        const members = restored.filter.symbols.filter((t) => rows.some((r) => r.ticker === t));
        if (members.length > 1) setCompare(members);
        else if (members.length === 1) expand(true);
      }
      setReady(true);
      if (query.get("desk") === "deals") open("Deals");
      if (query.has("screen")) history.replaceState(history.state, "", location.pathname);
    });
    const keys = (e: KeyboardEvent) => {
      if (
        (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) ||
        ((e.metaKey || e.ctrlKey) && e.key === "k")
      ) {
        e.preventDefault();
        expand(false);
        input.current?.focus();
        input.current?.select();
        setActive(-1);
        setSuggest(true);
      }
      if (e.key === "Escape") {
        setSuggest(false);
        setActive(-1);
        expand(false);
        editing("");
        say("");
      }
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [rows]);
  useEffect(() => {
    if (ready)
      try {
        localStorage.setItem(storage, JSON.stringify(p));
      } catch {
        queueMicrotask(() => say("Browser storage unavailable. Changes are temporary."));
      }
  }, [ready, p]);
  function scope(s: string) {
    patch({ filter: { ...initial, scope: s } });
    editing("");
    expand(false);
    say("");
    open("Monitor");
  }
  const choices = command.trim()
    ? rows
        .filter(
          (r) =>
            r.ticker.startsWith(command.trim().toUpperCase()) ||
            r.name.toLowerCase().includes(command.trim().toLowerCase()),
        )
        .slice(0, 6)
        .map((r) => r.ticker)
    : [
        ...p.recent.slice(0, 3),
        "APD financials",
        "MSFT comps",
        "NVDA chart",
        "Chemicals transactions",
        "Show valuation disagreements",
        "Compare AMZN MSFT GOOGL",
      ];
  function run(raw = command) {
    const q = raw.trim(),
      parsed = requestFilter(q),
      [symbol, action, ...rest] = q.toUpperCase().split(/\s+/),
      found = rows.find((r) => r.ticker === symbol);
    const item = desks.find((x) => x.toLowerCase() === q.toLowerCase());
    setTrace(0);
    setSuggest(false);
    setActive(-1);
    expand(false);
    say("");
    editing("");
    if (item) open(item);
    else if (/^(chemicals )?transactions$/i.test(q)) open("Deals");
    else if (parsed) {
      patch({ filter: parsed });
      open("Monitor");
      say("Applied saved-data rules. Review each threshold below.");
    } else if (
      symbol === "COMPARE" &&
      action &&
      rest.length >= 1 &&
      rest.length <= 3 &&
      [action, ...rest].every((t) => rows.some((r) => r.ticker === t))
    ) {
      const names = [...new Set([action, ...rest])];
      if (names.length < 2) {
        say("Select at least two distinct tickers.");
        return;
      }
      setCompare(names);
      open("Monitor");
      patch({ filter: { ...initial, scope: "All companies" }, selected: action, recent: remember(action) });
      router.push("/?compare=" + names.join(",") + "&view=table");
    } else if (
      found &&
      !rest.length &&
      (!action || ["FINANCIALS", "COMPS", "DCF", "LBO", "VALUATION", "CHART", "MEMO", "FILINGS"].includes(action))
    ) {
      patch({
        selected: symbol,
        recent: remember(symbol),
        ...(!visible.includes(found) ? { filter: { ...initial, scope: "All companies", text: symbol } } : {}),
      });
      if (action === "CHART") open("Charts");
      else if (action && action !== "FILINGS")
        router.push("/company/" + symbol + "?view=" + (action === "VALUATION" ? "overview" : action.toLowerCase()));
      else {
        open("Monitor");
        expand(true);
        show("price");
        editing(action === "FILINGS" ? "filings" : "");
      }
    } else if (
      q &&
      rows.some((r) => [r.name, r.sector, r.group].some((v) => v?.toLowerCase().includes(q.toLowerCase())))
    ) {
      patch({ filter: { ...initial, scope: "All companies", text: q } });
      open("Monitor");
    } else {
      say(
        "Unrecognized command. Try APD financials, NVDA chart or Specialty chemicals up to 15x with nonnegative sales growth.",
      );
      return;
    }
    type("");
    input.current?.blur();
  }
  function restoreScreen(s: Prefs["screens"][number]) {
    patch({
      filter: s.filter,
      columns: s.columns,
      selected: s.selected ?? selected,
      sort: s.sort ?? sort,
      desc: s.desc ?? desc,
      width: s.width ?? p.width,
    });
    editing("");
    open("Monitor");
    expand(false);
  }
  const hide = () => {
    setTrace(0);
    editing("");
    say("");
  };
  async function share() {
    const query = new URLSearchParams({
      screen: JSON.stringify({ filter: f, selected: current?.ticker ?? selected, columns, sort, desc }),
    });
    const link = location.origin + location.pathname + "?" + query;
    try {
      await navigator.clipboard.writeText(link);
      say("Screen link copied. Personal notes stay local.");
    } catch {
      say(link);
    }
  }
  const star = (t: string) => patch({ stars: stars.includes(t) ? stars.filter((v) => v !== t) : [...stars, t] });
  function mark(t: string) {
    setCompare((a) => (a.includes(t) ? a.filter((v) => v !== t) : [...a.slice(-3), t]));
  }
  function saveExcel() {
    const fields = Array.from(new Set([...columns, "price", "value"] as Metric[]));
    download(
      "Coverage",
      [
        [
          "Ticker",
          "Company",
          "Method",
          "Review",
          ...fields.map((k) => METRIC_INFO[k].short + " (" + units(k) + ")"),
          "Base DCF USD",
          "Peer EV / EBITDA USD",
          "Valuation link",
        ],
        ...visible.map((r) => [
          r.ticker,
          r.name,
          r.value == null ? null : r.method,
          r.state,
          ...fields.map((k) => (r[k] == null ? null : r[k]! * scale(k))),
          r.valuation?.dcf ?? null,
          r.valuation?.evEbitda ?? null,
          location.origin + "/company/" + r.ticker,
        ]),
      ],
      [
        "Frozen USD results · " + key,
        "Saved close " + date + " · Treasury " + data.treasury + " · Latest beta week starts " + data.beta,
        "Percent columns use percentage points, multiples in turns. Missing fields are blank.",
        "Saved base cases. No personal overrides. SEC EDGAR and saved prices.",
        JSON.stringify(f),
      ],
    ).catch(() => say("Workbook export failed. Please retry."));
  }
  const sizes = (s: string) => findRows(rows, { ...initial, scope: s }, groups).length;
  return (
    <div className="dv-terminal" style={{ "--inspector": p.width + "px" } as React.CSSProperties}>
      <header>
        <Link href="/">
          <Wordmark />
        </Link>
        <Link className="dv-markets" href="/">
          Markets
        </Link>
        <form
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setSuggest(false);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            run(active >= 0 ? choices[active] : command);
          }}
        >
          <Search size={16} />
          <input
            ref={input}
            aria-label="Command or company"
            value={command}
            onFocus={() => setSuggest(true)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setSuggest(true);
                setActive((i) => Math.max(-1, Math.min(choices.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
              }
            }}
            onChange={(e) => {
              type(e.target.value);
              setActive(-1);
              setSuggest(true);
            }}
            placeholder="Company or command"
          />
          <kbd>⌘ K</kbd>
          <button aria-label="Run command">
            <ArrowRight size={16} />
          </button>
          {suggest && choices.length > 0 && (
            <div className="dv-palette">
              <span className="dv-eyebrow">{command ? "Companies" : "Recent & commands"}</span>
              {choices.map((q, i) => (
                <button type="button" key={q} aria-pressed={active === i} onClick={() => run(q)}>
                  {q}
                  <small>{rows.find((r) => r.ticker === q)?.name}</small>
                </button>
              ))}
            </div>
          )}
        </form>
        <small className="dv-stamp">Saved close · {date ?? "Mixed dates"}</small>
      </header>
      <nav>
        {desks.map((s, i) => {
          const Icon = [PanelLeft, ChartNoAxesCombined, FileText, BookOpen, BriefcaseBusiness, Inbox][i];
          return (
            <button
              key={s}
              aria-pressed={desk === s}
              onClick={() => {
                hide();
                open(s);
                expand(false);
              }}
            >
              <Icon size={15} />
              {s}
            </button>
          );
        })}
        <button className="dv-sources" onClick={() => editing(edit === "about" ? "" : "about")}>
          <FileText size={15} />
          Sources
        </button>
      </nav>
      {feedback && (
        <div className="dv-message" role="status">
          {feedback}
          <button onClick={() => say("")}>Dismiss</button>
        </div>
      )}
      {edit === "about" && (
        <div className="dv-message">
          Saved market rows {key} · SEC EDGAR · Close {date} · Index {data.membership} · Treasury {data.treasury} ·
          Latest beta week starts {data.beta}. Only closed weeks and months enter the model. {data.lateBetas} of {data.betaCount} weekly labels fall after the close. Mixed
          dates. This view cannot be used as a point-in-time backtest. Commands use local rules.{" "}
          <a href="/valuation-changes-2026-12-12.csv" download>Valuation changes · Dec 12 CSV</a> ·{" "}
          <a href="/api/terminal?symbols=APD,PPG">Data API ↗</a> ·{" "}
          <a href="/excel/manifest.xml" download>
            Excel pilot manifest
          </a>
        </div>
      )}
      {desk === "Research" ? (
        <ResearchDesk rows={rows} selected={current?.ticker ?? selected} version={key} />
      ) : desk === "Charts" ? (
        <Charts version={key} rows={rows} ticker={current?.ticker ?? selected} compare={compare} />
      ) : desk === "Portfolio" ? (
        <Portfolio rows={rows} date={date} />
      ) : desk === "Deals" ? (
        <Deals />
      ) : desk === "Inbox" ? (
        <div className="dv-deals dv-inbox">
          <h1>Research inbox</h1>
          <Alerts p={p} patch={patch} rows={rows} />
          <h2>Snapshot changes</h2>
          <p>
            Stored in this browser. Freeze a copy of all {rows.length} headline results and compare it with a later
            load.
          </p>
          {p.checkpoint && (
            <p>
              Frozen {p.checkpoint.key} · close {p.checkpoint.date} · {checks.length} changes
            </p>
          )}
          <button
            className="dv-primary"
            onClick={() =>
              patch({
                checkpoint: {
                  key,
                  date,
                  rows: rows.map(({ ticker, price, value, method, state, accession, latestFiled }) => ({
                    ticker,
                    price,
                    value,
                    method,
                    state,
                    accession,
                    latestFiled,
                  })),
                },
              })
            }
          >
            {p.checkpoint ? "Replace frozen comparison" : "Freeze current results"}
          </button>
          {checks.map((t) => (
            <p key={t}>{t}</p>
          ))}
          {screens.map((s) => {
            const now = findRows(rows, s.filter, groups)
              .filter((r) => !screenReason(r, s.filter))
              .map((r) => r.ticker);
            return s.members ? (
              <p key={s.name}>
                {s.name} · Entered {now.filter((t) => !s.members!.includes(t)).join(", ") || "—"} · Left{" "}
                {s.members.filter((t) => !now.includes(t)).join(", ") || "—"}
              </p>
            ) : null;
          })}
          {p.cases.length > 0 && (
            <>
              <h2>Valuation versions</h2>
              {p.cases.map((c, i) => (
                <div className="dv-tools" key={c.ticker + c.name}>
                  <button onClick={() => run(c.ticker)}>
                    {c.ticker} · {c.name}
                  </button>
                  <span>
                    USD/share · Bear {c.bear?.toFixed(2) ?? "—"} · Base {c.base.toFixed(2)} · Bull{" "}
                    {c.bull?.toFixed(2) ?? "—"}
                  </span>
                  <small>
                    {c.date.slice(0, 10)} · {c.snapshot}
                  </small>
                  <button onClick={() => patch({ cases: p.cases.filter((_, j) => i !== j) })}>Remove version</button>
                </div>
              ))}
            </>
          )}
          <h2>Saved questions</h2>
          {!p.notes.length && <p>Use the company inspector to save a research question.</p>}
          {p.notes.map((n, i) => (
            <div className="dv-review" key={i}>
              <Link href={"/company/" + n.ticker}>{n.ticker} ↗</Link> · {n.version}
              <p>{n.body}</p>
              <button onClick={() => patch({ notes: p.notes.filter((_, j) => j !== i) })}>Resolve</button>
            </div>
          ))}
        </div>
      ) : (
        <div className="dv-grid">
          <aside className="dv-lists">
            <span className="dv-eyebrow">Coverage</span>
            {scopes.map((s, i) => (
              <div key={s}>
                {i === Object.keys(groups).length && <span className="dv-eyebrow">Research</span>}
                <button aria-pressed={s === f.scope} onClick={() => scope(s)}>
                  {s}
                  <small>{sizes(s)}</small>
                </button>
              </div>
            ))}
            {screens.length > 0 && <span className="dv-eyebrow">Saved screens</span>}
            {screens.map((s) => (
              <button key={s.name} onClick={() => restoreScreen(s)}>
                {s.name}
              </button>
            ))}
            <button className="dv-feature" onClick={() => patch({ filter: specialty })}>
              Specialty chemicals ≤ 15x <ArrowUpRight size={15} />
            </button>
            <span className="dv-eyebrow">Recent</span>
            {p.recent.map((t) => (
              <button key={t} onClick={() => run(t)}>
                {t}
              </button>
            ))}
            <p>Press / to search. Use ↑ ↓ in the grid, Space to compare and Enter to open.</p>
          </aside>
          <main>
            <div className="dv-row">
              <div>
                <h1>{f.scope}</h1>
                <p>
                  {visible.length} {visible.length === 1 ? "security" : "securities"} ·{" "}
                  {visible.filter((r) => r.state === "review").length} for review
                </p>
              </div>
              <div className="dv-buttons">
                <button aria-label="Configure columns" onClick={() => editing(edit === "columns" ? "" : "columns")}>
                  <Columns3 size={16} />
                </button>
                <button
                  aria-label="Copy screen link"
                  disabled={f.scope === "Starred" || f.scope.startsWith("List · ")}
                  onClick={share}
                >
                  <Link2 size={16} />
                </button>
                <button aria-label="Export Excel" onClick={saveExcel} disabled={!visible.length}>
                  <Download size={16} />
                </button>
              </div>
            </div>
            {f.scope === "Method gaps" && (
              <p className="dv-note">
                DCF discounts forecast cash flows. Peers apply a median multiple to adjusted EBITDA. These estimates
                straddle the saved close for {sizes("Method gaps")} of{" "}
                {
                  rows.filter(
                    (r) => r.price && r.price > 0 && (r.valuation?.dcf ?? 0) > 0 && (r.valuation?.evEbitda ?? 0) > 0,
                  ).length
                }{" "}
                positive pairs. Select a name to inspect the assumptions.
              </p>
            )}
            <div className="dv-mobile">
              <select aria-label="Coverage list" value={f.scope} onChange={(e) => scope(e.target.value)}>
                {scopes.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <button onClick={() => patch({ filter: specialty })}>Specialty ≤ 15x</button>
            </div>
            <div className="dv-tools">
              {f.symbols && (
                <button onClick={() => setFilter({ symbols: undefined })} aria-label="Clear ticker filter">
                  {f.symbols.join(", ")} ×
                </button>
              )}
              <input
                placeholder="Filter list"
                aria-label="Filter list"
                value={f.text}
                onChange={(e) => setFilter({ text: e.target.value })}
              />
              <button
                aria-pressed={edit === "filters" || activeRules}
                onClick={() => editing(edit === "filters" ? "" : "filters")}
              >
                Filters
              </button>
              <button onClick={() => editing(edit === "save" ? "" : "save")}>Save screen</button>
            </div>
            <Watchlists rows={rows} ticker={current?.ticker} p={p} patch={patch} />
            {(edit === "filters" || activeRules) && (
              <div className="dv-tools">
                <label>
                  EV / EBITDA ≤{" "}
                  <input type="number" value={f.maxEV} onChange={(e) => setFilter({ maxEV: e.target.value })} />
                </label>
                <label>
                  FY growth ≥{" "}
                  <input type="number" value={f.minGrowth} onChange={(e) => setFilter({ minGrowth: e.target.value })} />
                  %
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={f.hideReview}
                    onChange={() => setFilter({ hideReview: !f.hideReview })}
                  />{" "}
                  Hide flags
                </label>
                <Rules rows={rows} f={f} change={setFilter} />
                <button onClick={() => scope(f.scope)}>Reset</button>
              </div>
            )}
            {edit === "columns" && (
              <div className="dv-tools">
                <label className="dv-resize">
                  Inspector{" "}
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
                {METRICS.map((k) => (
                  <button
                    key={k}
                    aria-pressed={columns.includes(k)}
                    disabled={columns.includes(k) && columns.length === 1}
                    onClick={() =>
                      patch({ columns: columns.includes(k) ? columns.filter((v) => v !== k) : [...columns, k] })
                    }
                  >
                    {METRIC_INFO[k].short}
                  </button>
                ))}
              </div>
            )}
            {edit === "save" && (
              <div className="dv-tools">
                <input
                  aria-label="Screen name"
                  placeholder="Name this screen"
                  value={name}
                  maxLength={40}
                  onChange={(e) => naming(e.target.value)}
                />
                <button
                  disabled={!name.trim()}
                  onClick={() => {
                    patch({
                      screens: [
                        ...screens.filter((s) => s.name !== name.trim()),
                        {
                          name: name.trim(),
                          filter: f,
                          columns,
                          sort,
                          desc,
                          width: p.width,
                          selected: current?.ticker ?? selected,
                          members: visible.map((r) => r.ticker),
                        },
                      ],
                    });
                    naming("");
                    hide();
                  }}
                >
                  Save locally
                </button>
                {screens.map((s) => (
                  <div className="dv-buttons" key={s.name}>
                    <button onClick={() => restoreScreen(s)}>{s.name}</button>
                    <button
                      aria-label={"Remove screen " + s.name}
                      onClick={() => patch({ screens: screens.filter((x) => x !== s) })}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            {base.length > visible.length && (
              <details>
                <summary>{base.length - visible.length} exclusions</summary>
                {base.map(
                  (r) =>
                    screenReason(r, f) && (
                      <p key={r.ticker}>
                        {r.ticker} · {screenReason(r, f)}
                      </p>
                    ),
                )}
              </details>
            )}
            {compare.length > 0 && (
              <div className="dv-tools">
                {compare.map((t) => (
                  <button key={t} onClick={() => mark(t)}>
                    {t} ×
                  </button>
                ))}
                {compare.length > 1 && <Link href={"/?compare=" + compare.join(",") + "&view=table"}>Compare ↗</Link>}
              </div>
            )}

            {!visible.length ? (
              <div className="dv-review">
                No matching companies. <button onClick={() => scope("All companies")}>Show all companies</button>
              </div>
            ) : (
              <>
                <div className="dv-scroll">
                  <table>
                    <thead>
                      <tr>
                        {(["ticker", ...columns] as const).map((k) => (
                          <th key={k} aria-sort={sort === k ? (desc ? "descending" : "ascending") : "none"}>
                            <button onClick={() => patch({ sort: k, desc: sort === k ? !desc : k !== "ticker" })}>
                              {k === "ticker"
                                ? "Company"
                                : ((
                                    {
                                      evEbitda: "EV / EBITDA",
                                      growth: "Sales YoY",
                                      margin: "Margin",
                                      gap: "Value gap",
                                    } as Partial<Record<Metric, string>>
                                  )[k] ?? METRIC_INFO[k].short)}
                              {sort === k ? (desc ? " ↓" : " ↑") : ""}
                            </button>
                          </th>
                        ))}
                        <th>DCF vs peers</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((r, i) => (
                        <tr
                          key={r.ticker}
                          tabIndex={current === r ? 0 : -1}
                          aria-selected={current === r}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                              e.preventDefault();
                              const next = i + (e.key === "ArrowDown" ? 1 : -1);
                              if (visible[next]) {
                                patch({ selected: visible[next].ticker });
                                setTrace(0);
                                (e.currentTarget.parentElement?.children[next] as HTMLElement).focus();
                              }
                            }
                            if (e.key === "Enter") router.push("/company/" + r.ticker);
                            if (e.key === " ") {
                              e.preventDefault();
                              mark(r.ticker);
                            }
                          }}
                          onClick={() => select(r.ticker)}
                        >
                          <td>
                            <div className="dv-ticker">
                              <input
                                aria-label={"Compare " + r.ticker}
                                type="checkbox"
                                checked={compare.includes(r.ticker)}
                                disabled={compare.length >= 4 && !compare.includes(r.ticker)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => mark(r.ticker)}
                              />
                              <CompanyLogo ticker={r.ticker} name={r.name} />
                              <button
                                onClick={() => {
                                  setTrace(0);
                                  show("price");
                                }}
                                title={r.name}
                                aria-label={"Inspect " + r.name}
                              >
                                {r.ticker}
                              </button>
                              {r.state === "review" && (
                                <span title="Review flag" className="dv-flag">
                                  !
                                </span>
                              )}
                            </div>
                          </td>
                          {columns.map((k) => (
                            <td
                              key={k}
                              title={METRIC_INFO[k].label}
                              onClick={() => {
                                show(k);
                                setTrace((v) => v + 1);
                              }}
                              className={
                                ["gap", "growth"].includes(k) && r[k] != null ? (r[k]! < 0 ? "down" : "up") : ""
                              }
                            >
                              <button
                                className="dv-cell"
                                aria-label={r.ticker + " " + METRIC_INFO[k].label + " " + METRIC_INFO[k].format(r[k])}
                                tabIndex={current === r ? 0 : -1}
                              >
                                {METRIC_INFO[k].format(r[k])}
                              </button>
                            </td>
                          ))}
                          <td>
                            <Range r={r} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="dv-legend">
                  <span className="down">● DCF</span> <span className="up">■ Peer EV / EBITDA</span> · Center = close ·
                  ±100% scale, clipped · ! Review
                </div>
                <p>
                  USD · LTM multiples and EBITDA margin · Annual sales growth · Value gap compares the headline with the
                  saved close.
                </p>
              </>
            )}
          </main>
          {current && (
            <div className={"dv-inspector " + (drawer ? "expanded" : "")}>
              <button className="dv-back" onClick={() => expand(false)}>
                ← Back to list
              </button>
              <Inspector
                key={current.ticker + String(edit === "filings")}
                trace={trace}
                initialPanel={edit === "filings" ? "Filings" : "Overview"}
                cases={p.cases.filter((c) => c.ticker === current.ticker)}
                saveCase={(c) => patch({ cases: [c, ...p.cases] })}
                field={field}
                row={current}
                version={key}
                star={stars.includes(current.ticker)}
                toggle={() => star(current.ticker)}
              />
              <form
                className="dv-tools"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) {
                    patch({ notes: [{ ticker: current.ticker, body: note.trim(), version: key }, ...p.notes] });
                    write({ ...drafts, [current.ticker]: "" });
                    say("Saved to inbox");
                  }
                }}
              >
                <input
                  aria-label="Question"
                  value={note}
                  placeholder="Question for later"
                  onChange={(e) => write({ ...drafts, [current.ticker]: e.target.value })}
                />
                <button disabled={!note.trim()}>Save</button>
              </form>
            </div>
          )}
        </div>
      )}
      <footer>DeepValue · Saved research for education only. This is not investment advice. · Logos by Logo.dev</footer>
    </div>
  );
}
