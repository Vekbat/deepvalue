import { compareThreshold } from "@/components/landing/screen";
import { useState } from "react";
import { METRICS, METRIC_INFO, scale, units, type Metric, type ScreenRow } from "./catalog";
import type { Filter, Rule } from "./filters";
import { activeFilter, type Prefs } from "./preferences";
import { longDate } from "@/workspace/format";

// Earlier local records may have no date or an invalid timestamp.
export function SavedDate({ date }: { date?: string | null }) {
  const iso = date?.slice(0, 10);
  if (
    !iso ||
    !/^\d{4}-\d{2}-\d{2}$/.test(iso) ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso).toISOString().slice(0, 10) !== iso
  )
    return <>Date unavailable</>;
  return <time dateTime={iso}>{longDate(iso)}</time>;
}
export function Rules({
  rows,
  f,
  change,
}: {
  rows: ScreenRow[];
  f: Filter;
  change: (x: Partial<Filter>) => void;
}) {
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
          <button
            onClick={() => {
              const lists = p.lists.filter((x) => x !== l);
              patch({ lists, filter: activeFilter({ lists }, p.filter) });
            }}
          >
            Remove list
          </button>
        </div>
      ))}
    </details>
  );
}
export function crossings(alerts: Prefs["alerts"], rows: ScreenRow[]) {
  return alerts.map((a) => {
    const n = rows.find((r) => r.ticker === a.ticker)?.[a.field];
    const scaled = n == null ? NaN : n * scale(a.field);
    const now = Number.isFinite(scaled) ? scaled : null;
    const anchor = compareThreshold(a.anchor, a.limit);
    const current = n == null || now == null ? null : compareThreshold(n, a.limit / scale(a.field));
    const crossed =
      current != null && (a.direction === "above" ? anchor <= 0 && current > 0 : anchor >= 0 && current < 0);
    return { ...a, now, crossed };
  });
}

// Alert values and anchors are already in display units. Preserve enough
// precision for opposite sides of a threshold to look different on screen.
function alertValue(field: Metric, value: number | null, compare: number[] = [], exact = false) {
  if (value === null) return "Unavailable";
  const unit = units(field);
  const collides = (digits: number) =>
    compare.some((n) => compareThreshold(n, value) !== 0 && n.toFixed(digits) === value.toFixed(digits));
  const digits = collides(2) || exact ? 8 : 2;
  const raw = collides(digits) || (exact && Number(value.toFixed(digits)) !== value);
  const magnitude = raw
    ? String(Math.abs(value))
    : Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits });
  const amount = unit === "$m" || unit === "USD/share" ? "$" + magnitude : magnitude;
  const suffix = unit === "x" ? "×" : unit === "$m" ? "m" : unit === "USD/share" ? "" : "%";
  return (value < 0 ? "−" : "") + amount + suffix;
}

export function Alerts({
  p,
  patch,
  rows,
  run,
  observation,
}: {
  p: Prefs;
  patch: (d: Partial<Prefs>) => void;
  rows: ScreenRow[];
  run?: (ticker: string) => void;
  observation?: (row: ScreenRow, field: Metric) => { date: string | null; label: string };
}) {
  const [ticker, choose] = useState(rows.some((r) => r.ticker === p.selected) ? p.selected : ""),
    [field, setField] = useState<Metric>("price"),
    [direction, setDir] = useState<"above" | "below">("above"),
    [input, setInput] = useState("");
  const row = rows.find((r) => r.ticker === ticker);
  const n = row?.[field];
  const scaled = n == null ? NaN : n * scale(field);
  const current = Number.isFinite(scaled) ? scaled : null;
  const period = row && observation?.(row, field);
  const hits = crossings(p.alerts, rows);
  const crossed = hits.filter((a) => a.crossed).length;
  const valid = current !== null && input !== "" && Number.isFinite(+input / scale(field));
  const sign = valid && n != null ? compareThreshold(n, +input / scale(field)) : 0;
  const beyond = direction === "above" ? sign > 0 : sign < 0;
  return (
    <section className="ib-thresholds">
      <h2>
        Thresholds{" "}
        <small role="status">
          {hits.length ? crossed + " crossed · " + hits.length + " saved" : "Checked on load"}
        </small>
      </h2>
      <p>Thresholds are checked on load against your saved baseline. No background checks or notifications.</p>
      <form
        className="ib-rule"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || current === null) return;
          patch({
            alerts: [
              ...p.alerts,
              { ticker, field, direction, anchor: current, limit: +input, date: period?.date },
            ],
          });
          setInput("");
        }}
      >
        <label>
          Company
          <select aria-label="Alert ticker" value={ticker} onChange={(e) => choose(e.target.value)}>
            <option value="">Ticker</option>
            {rows.map((r) => (
              <option key={r.ticker}>{r.ticker}</option>
            ))}
          </select>
        </label>
        <label>
          Metric
          <select
            aria-label="Alert metric"
            value={field}
            onChange={(e) => {
              setField(e.target.value as Metric);
              setInput("");
            }}
          >
            {METRICS.map((k) => (
              <option value={k} key={k}>
                {METRIC_INFO[k].short}
              </option>
            ))}
          </select>
        </label>
        <label>
          Direction
          <select
            aria-label="Alert direction"
            value={direction}
            onChange={(e) => setDir(e.target.value as typeof direction)}
          >
            <option>above</option>
            <option>below</option>
          </select>
        </label>
        <label>
          Limit · {units(field) === "$m" ? "USD m" : units(field)}
          <input
            type="number"
            aria-label="Alert threshold"
            step="any"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <button className="dv-primary" disabled={!valid}>
          Watch
        </button>
      </form>
      <p aria-live="polite">
        {!row ? (
          "Select a ticker to see the starting value."
        ) : current === null ? (
          ticker + " has no saved " + METRIC_INFO[field].short + ". Choose another metric."
        ) : (
          <>
            <b>
              {ticker} · {alertValue(field, current, valid ? [+input] : [])}
            </b>{" "}
            {period?.label}
            {beyond &&
              " · Already " + direction + " the limit. A future crossing needs a baseline on the other side."}
          </>
        )}
      </p>
      {hits
        .map((a, i) => ({ a, i }))
        .sort((l, r) => Number(r.a.crossed) - Number(l.a.crossed))
        .map(({ a, i }) => {
          const issuer = rows.find((r) => r.ticker === a.ticker);
          const now = issuer && observation?.(issuer, a.field);
          const values = [a.anchor, a.limit, ...(a.now === null ? [] : [a.now])];
          return (
            <article
              className="ib-hit"
              key={i}
              aria-label={a.ticker + " " + METRIC_INFO[a.field].short + " threshold"}
            >
              <div className="ib-row">
                <strong className={a.crossed ? "ib-attention" : ""}>
                  {a.crossed ? "Crossed" : a.now === null ? "Unavailable" : "Watching"} · {a.ticker}
                </strong>
                <span>
                  {METRIC_INFO[a.field].short} {a.direction} {alertValue(a.field, a.limit, values, true)}
                </span>
              </div>
              <p>
                Baseline {alertValue(a.field, a.anchor, values)} · <SavedDate date={a.date} />
                <br />
                Current {alertValue(a.field, a.now, values)} {now?.label}
              </p>
              <div className="ib-actions">
                {issuer && run && (
                  <button className="ib-link" onClick={() => run(a.ticker)}>
                    Open {a.ticker} →
                  </button>
                )}
                <button
                  disabled={a.now == null || compareThreshold(a.now, a.anchor) === 0}
                  onClick={() =>
                    patch({
                      alerts: p.alerts.map((r, j) => (i === j ? { ...r, anchor: a.now!, date: now?.date } : r)),
                    })
                  }
                >
                  Acknowledge
                </button>
                <button onClick={() => patch({ alerts: p.alerts.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            </article>
          );
        })}
      {hits.length > 0 && <small>Acknowledge to replace that threshold’s baseline with the current value.</small>}
    </section>
  );
}
