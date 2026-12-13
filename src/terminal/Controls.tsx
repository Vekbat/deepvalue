import { compareThreshold } from "@/components/landing/screen";
import { useState } from "react";
import { METRICS, METRIC_INFO, scale, units, type Metric, type ScreenRow } from "./catalog";
import type { Filter, Rule } from "./filters";
import type { Prefs } from "./preferences";
export function Rules({ rows, f, change }: { rows: ScreenRow[]; f: Filter; change: (x: Partial<Filter>) => void }) {
  const rules = f.rules ?? [];
  function update(i: number, diff: Partial<Rule>) {
    change({ rules: rules.map((r, j) => (i === j ? { ...r, ...diff } : r)) });
  }
  return (
    <>
      <label>
        Sector
        <select value={f.sector ?? ""} onChange={(e) => change({ sector: e.target.value })}>
          <option value="">All</option>
          {[...new Set(rows.map((r) => r.sector))].sort().map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <label>
        Business address
        <select value={f.country ?? ""} onChange={(e) => change({ country: e.target.value })}>
          <option value="">All</option>
          {[...new Set(rows.map((r) => r.country).filter(Boolean))].sort().map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      {rules.map((r, i) => (
        <div className="dv-rule" key={i + "-" + r.field}>
          <select
            aria-label="Screen field"
            value={r.field}
            onChange={(e) => update(i, { field: e.target.value as Metric })}
          >
            {METRICS.map((k) => (
              <option value={k} key={k}>
                {METRIC_INFO[k].short}
              </option>
            ))}
          </select>
          <select
            aria-label="Comparison"
            value={r.op}
            onChange={(e) => update(i, { op: e.target.value as Rule["op"] })}
          >
            {["<", ">", "<=", ">="].map((op) => (
              <option key={op}>{op}</option>
            ))}
          </select>
          <label>
            <input
              type="number"
              step="any"
              aria-label={"Limit " + r.field}
              value={r.limit ?? ""}
              required
              aria-invalid={r.limit == null}
              onChange={(e) =>
                update(i, { limit: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : null })
              }
            />
            {units(r.field)}
          </label>
          <button aria-label="Remove rule" onClick={() => change({ rules: rules.filter((_, j) => i !== j) })}>
            ×
          </button>
        </div>
      ))}
      <button
        disabled={rules.length >= 24}
        onClick={() => change({ rules: [...rules, { field: "margin", op: ">", limit: 15 }] })}
      >
        + Rule
      </button>
    </>
  );
}
export function Watchlists({
  p,
  patch,
  rows,
  ticker,
}: {
  p: Prefs;
  patch: (d: Partial<Prefs>) => void;
  rows: ScreenRow[];
  ticker?: string;
}) {
  const [name, setName] = useState(""),
    [symbols, setSymbols] = useState("");
  const ids = [...new Set((symbols.trim() || ticker || "").toUpperCase().split(/[ ,]+/).filter(Boolean))];
  const unknown = ids.filter((t) => !rows.some((r) => r.ticker === t));
  return (
    <details>
      <summary>Manage watchlists</summary>
      <div className="dv-tools">
        <input
          aria-label="Watchlist name"
          maxLength={32}
          placeholder="List name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="Symbols"
          placeholder={ticker ?? "Tickers"}
          value={symbols}
          onChange={(e) => setSymbols(e.target.value)}
        />
        <button
          disabled={!ids.length || !!unknown.length || !name.trim() || p.lists.some((l) => l.name === name.trim())}
          onClick={() => {
            patch({ lists: [...p.lists, { name: name.trim(), tickers: ids }] });
            setSymbols("");
            setName("");
          }}
        >
          Create list
        </button>
        {unknown.length > 0 && <span>Unknown · {unknown.join(", ")}</span>}
      </div>
      {p.lists.map((l) => (
        <div className="dv-tools" key={l.name}>
          <b>{l.name}</b>
          {ticker && (
            <button
              onClick={() =>
                patch({
                  lists: p.lists.map((x) =>
                    x === l
                      ? {
                          ...l,
                          tickers: l.tickers.includes(ticker)
                            ? l.tickers.filter((t) => t !== ticker)
                            : [...l.tickers, ticker],
                        }
                      : x,
                  ),
                })
              }
            >
              {l.tickers.includes(ticker) ? "Remove" : "Add"} {ticker}
            </button>
          )}
          <button onClick={() => patch({ lists: p.lists.filter((x) => x !== l) })}>Remove list</button>
        </div>
      ))}
    </details>
  );
}
export function crossings(alerts: Prefs["alerts"], rows: ScreenRow[]) {
  return alerts.map((a) => {
    const n = rows.find((r) => r.ticker === a.ticker)?.[a.field];
    const now = n == null ? null : n * scale(a.field);
    const anchor = compareThreshold(a.anchor, a.limit);
    const current = n == null ? null : compareThreshold(n, a.limit / scale(a.field));
    const crossed =
      current != null && (a.direction === "above" ? anchor <= 0 && current > 0 : anchor >= 0 && current < 0);
    return { ...a, now, crossed };
  });
}
export function Alerts({ p, patch, rows }: { p: Prefs; patch: (d: Partial<Prefs>) => void; rows: ScreenRow[] }) {
  const [ticker, choose] = useState(p.selected),
    [field, setField] = useState<Metric>("price"),
    [direction, setDir] = useState<"above" | "below">("above"),
    [input, setInput] = useState("");
  const n = rows.find((r) => r.ticker === ticker)?.[field];
  const hits = crossings(p.alerts, rows);
  return (
    <>
      <h2>Thresholds · {hits.filter((h) => h.crossed).length} crossed</h2>
      <p>Compares your saved baseline with each new snapshot on load. Acknowledge a change to reset its baseline.</p>
      <div className="dv-tools">
        <select aria-label="Alert ticker" value={ticker} onChange={(e) => choose(e.target.value)}>
          {rows.map((r) => (
            <option key={r.ticker}>{r.ticker}</option>
          ))}
        </select>
        <select aria-label="Alert metric" value={field} onChange={(e) => setField(e.target.value as Metric)}>
          {METRICS.map((k) => (
            <option value={k} key={k}>
              {METRIC_INFO[k].short}
            </option>
          ))}
        </select>
        <select
          aria-label="Alert direction"
          value={direction}
          onChange={(e) => setDir(e.target.value as typeof direction)}
        >
          <option>above</option>
          <option>below</option>
        </select>
        <label>
          <input
            type="number"
            aria-label="Alert threshold"
            step="any"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          {units(field)}
        </label>
        <button
          disabled={n == null || !input || !Number.isFinite(+input)}
          onClick={() => {
            patch({ alerts: [...p.alerts, { ticker, field, direction, anchor: n! * scale(field), limit: +input }] });
            setInput("");
          }}
        >
          Watch
        </button>
        <small>Now · {METRIC_INFO[field].format(n ?? null)}</small>
      </div>
      {hits.map((a, i) => (
        <div className="dv-tools" key={i}>
          <b>
            {a.crossed ? "Crossed" : a.now === null ? "Unavailable" : "Watching"} · {a.ticker}
          </b>{" "}
          {METRIC_INFO[a.field].short} {a.direction} {a.limit}
          {units(a.field)} · {a.anchor.toFixed(2)} → {a.now?.toFixed(2) ?? "—"}
          <button
            disabled={a.now == null || a.now === a.anchor}
            onClick={() => patch({ alerts: p.alerts.map((r, j) => (i === j ? { ...r, anchor: a.now! } : r)) })}
          >
            Acknowledge
          </button>
          <button onClick={() => patch({ alerts: p.alerts.filter((_, j) => j !== i) })}>Remove</button>
        </div>
      ))}
    </>
  );
}
