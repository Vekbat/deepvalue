"use client";
import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Search, Columns3, Link2, Download, ArrowRight, PanelLeft, FileText, Inbox, ArrowUpRight } from "lucide-react";
import { Wordmark } from "@/components/shell/Wordmark";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { METRICS, METRIC_INFO, type Metric, type ScreenRow } from "@/components/landing/screen";
import { lists, initial, specialty, findRows, ranked, requestFilter, screenReason, type Filter } from "./filters";
import type { Snapshot } from "./data";
import { fresh, changes, restore, type Prefs } from "./preferences";
import { download } from "./download";
import { Inspector } from "./Inspector";
const Deals = dynamic(() => import("./Deals"), { loading: () => <p>Loading announcements…</p> });
const storage = "deepvalue:terminal:v1";
const desks = ["Monitor", "Deals", "Inbox"] as const;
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
    [note, write] = useState("");
  const [compare, setCompare] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const { filter: f, selected, columns, sort, desc, stars, screens } = p;
  const { rows, key, date } = data;
  const patch = (diff: Partial<Prefs>) => update((s) => ({ ...s, ...diff }));
  const setFilter = (part: Partial<Filter>) => patch({ filter: { ...f, ...part } });
  const select = (t: string) => {
    patch({ selected: t });
    expand(true);
  };
  const groups = { ...lists, Starred: stars };
  const scopes = [...Object.keys(groups), "All companies", "Method gaps", "Review queue"];
  const base = findRows(rows, f, groups),
    visible = ranked(
      base.filter((r) => !screenReason(r, f)),
      sort,
      desc,
    );
  const current = visible.find((r) => r.ticker === selected) ?? visible[0];
  const checks = changes(rows, p.checkpoint);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    let raw = null;
    try {
      raw = localStorage.getItem(storage);
    } catch {}
    // Hydrate browser-local work only after the server markup is visible.
    queueMicrotask(() => {
      update(restore(raw, query));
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
        input.current?.focus();
      }
      if (e.key === "Escape") {
        expand(false);
        editing("");
        say("");
      }
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, []);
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
  function run() {
    const q = command.trim(),
      parsed = requestFilter(q);
    const found = rows.find((r) => r.ticker === q.toUpperCase());
    if (q.toLowerCase() === "deals") {
      open("Deals");
    } else if (q.toLowerCase() === "inbox") {
      open("Inbox");
    } else if (parsed) {
      patch({ filter: parsed });
      open("Monitor");
      say("Saved-data rules applied. Check the filters below.");
    } else if (found) {
      patch({ filter: { ...initial, scope: "All companies" }, selected: found.ticker });
      expand(true);
      open("Monitor");
    } else if (
      q &&
      rows.some((r) => [r.name, r.sector, r.group].some((s) => s?.toLowerCase().includes(q.toLowerCase())))
    ) {
      patch({ filter: { ...initial, scope: "All companies", text: q } });
      open("Monitor");
    } else {
      say("Try APD, Deals, Method gaps, or “Specialty chemicals up to 15x with nonnegative sales growth”.");
      return;
    }
    type("");
    editing("");
  }
  const hide = () => {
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
          ...fields.map((k) => METRIC_INFO[k].label),
          "Base DCF USD",
          "Peer EV / EBITDA USD",
          "Valuation link",
        ],
        ...visible.map((r) => [
          r.ticker,
          r.name,
          r.value == null ? null : r.method,
          r.state,
          ...fields.map((k) => (k === "marketCap" && r[k] != null ? r[k]! / 1e9 : r[k])),
          r.valuation?.dcf ?? null,
          r.valuation?.evEbitda ?? null,
          location.origin + "/company/" + r.ticker,
        ]),
      ],
      [
        "Frozen USD results · " + key,
        "Saved close " + date + " · Treasury " + data.treasury + " · Latest beta end " + data.beta,
        "Ratios are fractions, multiples in turns. Missing fields are blank.",
        "Saved base cases. No personal overrides. SEC EDGAR and saved prices.",
        JSON.stringify(f),
      ],
    ).catch(() => say("Workbook export failed. Please retry."));
  }
  const sizes = (s: string) => findRows(rows, { ...initial, scope: s }, groups).length;
  return (
    <div className="dv-terminal">
      <header>
        <Link href="/">
          <Wordmark />
        </Link>
        <Link className="dv-markets" href="/">
          Markets
        </Link>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            say("");
            run();
          }}
        >
          <Search size={16} />
          <input
            ref={input}
            aria-label="Command or company"
            value={command}
            onChange={(e) => type(e.target.value)}
            placeholder="Ticker, company or screen…"
          />
          <kbd>⌘ K</kbd>
          <button aria-label="Run command">
            <ArrowRight size={16} />
          </button>
        </form>
        <small className="dv-stamp">Saved close · {date ?? "Mixed dates"}</small>
      </header>
      <nav>
        {desks.map((s, i) => {
          const Icon = [PanelLeft, FileText, Inbox][i];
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
        <button onClick={() => editing(edit === "about" ? "" : "about")}>Sources</button>
      </nav>
      {feedback && (
        <div className="dv-message" role="status">
          {feedback}
          <button onClick={() => say("")}>Dismiss</button>
        </div>
      )}
      {edit === "about" && (
        <div className="dv-message">
          Saved market rows {key} · SEC EDGAR · Close {date} · Index {data.membership} · Treasury {data.treasury} · Latest
          beta window {data.beta}. Mixed dates. This view cannot be used as a point-in-time backtest. Commands use local
          rules. <a href="/api/terminal?symbols=APD,PPG">Data API ↗</a>
        </div>
      )}
      {desk === "Deals" ? (
        <Deals />
      ) : desk === "Inbox" ? (
        <div className="dv-deals">
          <h1>Research inbox</h1>
          <p>
            Stored in this browser. Freeze a copy of all {rows.length} headline results and compare it with a later load.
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
                  rows: rows.map(({ ticker, price, value, method, state }) => ({ ticker, price, value, method, state })),
                },
              })
            }
          >
            {p.checkpoint ? "Replace frozen comparison" : "Freeze current results"}
          </button>
          {checks.map((t) => (
            <p key={t}>{t}</p>
          ))}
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
                {i === 4 && <span className="dv-eyebrow">Research</span>}
                <button aria-pressed={s === f.scope} onClick={() => scope(s)}>
                  {s}
                  <small>{sizes(s)}</small>
                </button>
              </div>
            ))}
            {screens.length > 0 && <span className="dv-eyebrow">Saved screens</span>}
            {screens.map((s) => (
              <button key={s.name} onClick={() => patch({ filter: s.filter, columns: s.columns })}>
                {s.name}
              </button>
            ))}
            <button className="dv-feature" onClick={() => patch({ filter: specialty })}>
              Specialty chemicals ≤ 15x <ArrowUpRight size={15} />
            </button>
            <p>Press / to search. Use ↑ ↓ in the grid, Space to compare and Enter to open.</p>
          </aside>
          <main>
            <div className="dv-row">
              <div>
                <h1>{f.scope}</h1>
                <p>
                  {visible.length} securities · {visible.filter((r) => r.state === "review").length} for review
                </p>
              </div>
              <div className="dv-buttons">
                <button aria-label="Configure columns" onClick={() => editing(edit === "columns" ? "" : "columns")}>
                  <Columns3 size={16} />
                </button>
                <button aria-label="Copy screen link" disabled={f.scope === "Starred"} onClick={share}>
                  <Link2 size={16} />
                </button>
                <button aria-label="Export Excel" onClick={saveExcel} disabled={!visible.length}>
                  <Download size={16} />
                </button>
              </div>
            </div>
            <div className="dv-mobile">
              <select aria-label="Coverage list" value={f.scope} onChange={(e) => scope(e.target.value)}>
                {scopes.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <button onClick={() => patch({ filter: specialty })}>Specialty ≤ 15x</button>
            </div>
            <div className="dv-tools">
              <input
                placeholder="Filter list"
                aria-label="Filter list"
                value={f.text}
                onChange={(e) => setFilter({ text: e.target.value })}
              />
              <button
                aria-pressed={edit === "filters" || !!(f.maxEV || f.minGrowth || f.hideReview)}
                onClick={() => editing(edit === "filters" ? "" : "filters")}
              >
                Filters
              </button>
              <button onClick={() => editing(edit === "save" ? "" : "save")}>Save screen</button>
            </div>
            {(edit === "filters" || !!(f.maxEV || f.minGrowth || f.hideReview)) && (
              <div className="dv-tools">
                <label>
                  EV / EBITDA ≤{" "}
                  <input type="number" value={f.maxEV} onChange={(e) => setFilter({ maxEV: e.target.value })} />
                </label>
                <label>
                  FY growth ≥{" "}
                  <input type="number" value={f.minGrowth} onChange={(e) => setFilter({ minGrowth: e.target.value })} />%
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={f.hideReview}
                    onChange={() => setFilter({ hideReview: !f.hideReview })}
                  />{" "}
                  Hide flags
                </label>
                <button onClick={() => scope(f.scope)}>Reset</button>
              </div>
            )}
            {edit === "columns" && (
              <div className="dv-tools">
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
                        { name: name.trim(), filter: f, columns },
                      ],
                    });
                    naming("");
                    hide();
                  }}
                >
                  Save locally
                </button>
                {screens.map((s) => (
                  <button key={s.name} onClick={() => patch({ filter: s.filter, columns: s.columns })}>
                    {s.name}
                  </button>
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
                                      growth: "FY sales",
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
                              <button title={r.name} aria-label={"Inspect " + r.name}>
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
                              onClick={() => show(k)}
                              className={["gap", "growth"].includes(k) && r[k] != null ? (r[k]! < 0 ? "down" : "up") : ""}
                            >
                              {METRIC_INFO[k].format(r[k])}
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
                key={current.ticker}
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
                    write("");
                    say("Saved to inbox");
                  }
                }}
              >
                <input
                  aria-label="Question"
                  value={note}
                  placeholder="Question for later"
                  onChange={(e) => write(e.target.value)}
                />
                <button disabled={!note.trim()}>Save</button>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
