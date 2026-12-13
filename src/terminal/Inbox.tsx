"use client";

import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { longDate } from "@/workspace/format";
import { metricPeriodEnd, metrics, type Metric, type ScreenRow } from "./catalog";
import { Alerts, SavedDate } from "./Controls";
import type { Snapshot } from "./data";
import { findRows, normalizeFilter, screenReason } from "./filters";
import { availableScope, checkpointChanges, type Prefs } from "./preferences";
import "./inbox.css";

type Screen = Prefs["screens"][number];
type Props = {
  p: Prefs;
  patch: (d: Partial<Prefs>) => void;
  data: Snapshot;
  run: (ticker: string) => void;
  groups: Record<string, string[]>;
  restoreScreen: (screen: Screen) => void;
};
type Change = ReturnType<typeof checkpointChanges>[number];
type Frozen = NonNullable<Prefs["checkpoint"]>["rows"][number];
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (n: number | null) => (n === null ? "—" : currency.format(n));

function Questions({ p, patch, data, run }: Pick<Props, "p" | "patch" | "data" | "run">) {
  const [ticker, choose] = useState(data.rows.some((r) => r.ticker === p.selected) ? p.selected : "");
  const [body, write] = useState("");
  return (
    <section className="ib-questions">
      <h2>
        Saved questions <small role="status">{p.notes.length} open</small>
      </h2>
      {!p.notes.length && (
        <p>Pick a company and save a question. Reopen the company when you’re ready to investigate.</p>
      )}
      <form
        className="ib-compose"
        onSubmit={(e) => {
          e.preventDefault();
          if (ticker && body.trim()) {
            patch({ notes: [{ ticker, body: body.trim(), version: data.key }, ...p.notes] });
            write("");
          }
        }}
      >
        <select aria-label="Question ticker" required value={ticker} onChange={(e) => choose(e.target.value)}>
          <option value="">Ticker</option>
          {data.rows.map((r) => (
            <option key={r.ticker}>{r.ticker}</option>
          ))}
        </select>
        <input
          required
          aria-label="Inbox question"
          value={body}
          onChange={(e) => write(e.target.value)}
          placeholder="What should you check?"
        />
        <button disabled={!ticker || !body.trim()}>Save question</button>
      </form>
      {p.notes.map((note, i) => {
        const issuer = data.rows.find((r) => r.ticker === note.ticker);
        return (
          <article key={i} aria-label={note.ticker + " question"}>
            <div className="ib-row">
              <strong>
                {note.ticker} · {issuer?.name ?? "Outside coverage"}
              </strong>
              <small>Snapshot {note.version}</small>
            </div>
            <p className="ib-body">{note.body}</p>
            <div className="ib-actions">
              {issuer && (
                <>
                  <button className="ib-link" onClick={() => run(note.ticker)}>
                    Open {note.ticker} →
                  </button>
                  {issuer.state !== "closed" && (
                    <a href={"/company/" + encodeURIComponent(note.ticker)}>Company model ↗</a>
                  )}
                </>
              )}
              <button onClick={() => patch({ notes: p.notes.filter((_, j) => j !== i) })}>Resolve</button>
            </div>
          </article>
        );
      })}
    </section>
  );
}

function ScreenActivity({ p, data, run, groups, restoreScreen }: Omit<Props, "patch">) {
  const active = new Set(data.rows.map((row) => row.ticker));
  function movement(label: string, tickers: string[]) {
    if (!tickers.length) return null;
    return (
      <div className="ib-actions">
        <small>
          {label} · {tickers.length}
        </small>
        {tickers.map((ticker) =>
          active.has(ticker) ? (
            <button className="ib-link" key={ticker} onClick={() => run(ticker)}>
              {ticker} →
            </button>
          ) : (
            <span key={ticker}>{ticker} · Outside coverage</span>
          ),
        )}
      </div>
    );
  }
  return (
    <section className="ib-screens">
      <h2>
        Saved screens <small>{p.screens.length}</small>
      </h2>
      {!p.screens.length && <p>Save a screen in Monitor to track which companies enter or leave the list.</p>}
      {p.screens.map((s) => {
        const filter = normalizeFilter(s.filter);
        const current = findRows(data.rows, filter, groups)
          .filter((r) => !screenReason(r, filter))
          .map((r) => r.ticker);
        const previous = new Set(s.members);
        const entered = current.filter((t) => !previous.has(t));
        const left = [...previous].filter((t) => !current.includes(t));
        const missingList = !availableScope(p, filter.scope);
        return (
          <article key={s.name}>
            <div className="ib-row">
              <button className="ib-link" disabled={missingList} onClick={() => restoreScreen(s)}>
                {s.name}
                {!missingList && " →"}
              </button>
              {!missingList && <small>{current.length} now</small>}
            </div>
            {missingList ? (
              <p>The original watchlist is unavailable. Restore it to check membership.</p>
            ) : !s.members ? (
              <p>No saved membership. Save this screen again to track changes.</p>
            ) : !entered.length && !left.length ? (
              <p>Membership unchanged since saving.</p>
            ) : (
              <>
                {movement("Entered", entered)}
                {movement("Left", left)}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}

function Versions({ p, patch, run, data }: Pick<Props, "p" | "patch" | "data" | "run">) {
  return (
    <section className="ib-versions">
      <h2>
        Valuation versions <small>{p.cases.length}</small>
      </h2>
      {!p.cases.length && <p>Save a DCF case in the company inspector to revisit its assumptions and range.</p>}
      {p.cases.map((c, i) => (
        <article key={i} aria-label={c.ticker + " valuation version"}>
          <div className="ib-row">
            <strong>
              {c.ticker} · {c.name}
            </strong>
            <small>
              <SavedDate date={c.date} /> · {c.snapshot}
            </small>
          </div>
          <p>{c.stress ? "Analyst stress" : "Saved DCF"} · USD/share</p>
          <div className="ib-values">
            <span>
              Bear <b>{money(c.bear)}</b>
            </span>
            <span>
              Base <b>{money(c.base)}</b>
            </span>
            <span>
              Bull <b>{money(c.bull)}</b>
            </span>
          </div>
          <div className="ib-actions">
            {data.rows.some((r) => r.ticker === c.ticker) ? (
              <button className="ib-link" onClick={() => run(c.ticker)}>
                Open {c.ticker} →
              </button>
            ) : (
              <span>Outside coverage</span>
            )}
            <button onClick={() => patch({ cases: p.cases.filter((_, j) => i !== j) })}>Remove version</button>
          </div>
        </article>
      ))}
    </section>
  );
}

// Older checkpoints can hold rounded dollar amounts. Show additional digits
// when rounding both observations to cents would conceal a real difference.
function changedValue(change: Change, side: "before" | "after", row?: Frozen) {
  const value = change[side];
  if (value === null) return "—";
  if (typeof value === "number") {
    const other = change[side === "before" ? "after" : "before"];
    if (typeof other === "number" && money(other) === money(value)) {
      const digits = value.toFixed(6) === other.toFixed(6) ? String(Math.abs(value)) : Math.abs(value).toFixed(6);
      return (value < 0 ? "−$" : "$") + digits;
    }
    return money(value);
  }
  if (change.field === "accession")
    return (
      <>
        {value}
        <small>{row?.latestFiled ?? "Filing date unavailable"}</small>
      </>
    );
  if (change.field === "state") {
    const states: Record<string, string> = {
      open: "Available",
      lens: "Alternative method",
      review: "Review",
      closed: "Unavailable",
    };
    return Object.hasOwn(states, value) ? states[value] : value;
  }
  return value;
}

const changeNames = {
  price: "Saved close",
  value: "Headline estimate",
  method: "Method",
  state: "Review status",
  accession: "SEC filing",
  new: "New coverage",
  left: "Left coverage",
};
function SnapshotActivity({ p: { checkpoint }, data, patch, run }: Pick<Props, "p" | "patch" | "data" | "run">) {
  const [query, filter] = useState("");
  const [limit, show] = useState(12);
  const [replace, confirm] = useState(false);
  const changes = checkpointChanges(data.rows, checkpoint);
  const before = new Map(checkpoint?.rows.map((row) => [row.ticker, row]));
  const after = new Map(data.rows.map((row) => [row.ticker, row]));
  const visible = changes.filter((c) => c.ticker.includes(query.trim().toUpperCase()));
  const freeze = () => {
    patch({
      checkpoint: {
        key: data.key,
        date: data.date,
        rows: data.rows.map(({ ticker, price, value, method, state, accession, latestFiled }) => ({
          ticker,
          price,
          value,
          method,
          state,
          accession,
          latestFiled,
        })),
      },
    });
    filter("");
    show(12);
    confirm(false);
  };
  return (
    <section className="ib-snapshot">
      <h2>Snapshot changes</h2>
      {checkpoint ? (
        <>
          <p role="status">
            <b>
              {changes.length} {changes.length === 1 ? "change" : "changes"}
            </b>
            {!changes.length && " · No changes since the frozen snapshot."}
          </p>
          <div className="ib-baseline">
            <span>
              Frozen close{" "}
              <b>
                <SavedDate date={checkpoint.date} />
              </b>
              <small>{checkpoint.key}</small>
            </span>
            <span>
              Current close{" "}
              <b>
                <SavedDate date={data.date} />
              </b>
              <small>{data.key}</small>
            </span>
          </div>
        </>
      ) : (
        <p>
          <b>No baseline yet.</b> Freeze all {data.rows.length} companies in this browser. On a later load, compare
          prices, headline estimates, methods, review status and SEC filings.
        </p>
      )}
      {changes.length > 0 && (
        <>
          <p>
            Prices and model estimates in USD/share. A dash means unavailable. Extra decimals show differences
            smaller than a cent.
          </p>
          {changes.length > 12 && (
            <input
              type="search"
              aria-label="Filter changes by ticker"
              placeholder="Filter by ticker"
              value={query}
              onChange={(e) => {
                filter(e.target.value);
                show(12);
              }}
            />
          )}
          {!visible.length && (
            <button className="ib-link" onClick={() => filter("")}>
              No matching ticker · Clear search
            </button>
          )}
          {visible.length > 0 && (
            <div className="ib-deltas" role="region" aria-label="Frozen and current values" tabIndex={0}>
              <div className="ib-delta ib-head">
                <span>Company</span>
                <span>Frozen</span>
                <span>Current</span>
              </div>
              {visible.slice(0, limit).map((c) => {
                const issuer = after.get(c.ticker);
                const old = before.get(c.ticker);
                const membership = c.field === "new" || c.field === "left";
                return (
                  <div className="ib-delta" key={c.ticker + c.field}>
                    <div>
                      {issuer ? (
                        <button className="ib-link" onClick={() => run(c.ticker)}>
                          Open {c.ticker} →
                        </button>
                      ) : (
                        <b>{c.ticker}</b>
                      )}
                      <small>{changeNames[c.field]}</small>
                    </div>
                    <span>
                      {membership ? (old ? "Covered" : "Outside coverage") : changedValue(c, "before", old)}
                      {c.field === "value" && <small>{old?.method}</small>}
                    </span>
                    <span>
                      {membership ? (issuer ? "Covered" : "Outside coverage") : changedValue(c, "after", issuer)}
                      {c.field === "value" && <small>{issuer?.method}</small>}
                    </span>
                  </div>
                );
              })}
              {visible.length > limit && (
                <button onClick={() => show(limit + 12)}>Show more · {visible.length - limit} remaining</button>
              )}
            </div>
          )}
        </>
      )}
      {replace ? (
        <>
          <p>
            Replace the frozen results and clear this comparison? Saved questions, screens and thresholds will
            stay.
          </p>
          <div className="ib-actions">
            <button className="dv-primary" onClick={freeze}>
              Confirm replacement
            </button>
            <button onClick={() => confirm(false)}>Cancel</button>
          </div>
        </>
      ) : (
        <button className={checkpoint ? "" : "dv-primary"} onClick={() => (checkpoint ? confirm(true) : freeze())}>
          {checkpoint ? "Replace frozen comparison" : "Freeze current results"}
        </button>
      )}
    </section>
  );
}

export default function Inbox({ p, patch, data, run, groups, restoreScreen }: Props) {
  function observation(row: ScreenRow, field: Metric) {
    const date = metricPeriodEnd(row, field, data.date);
    const period = metrics.find((m) => m.field === field)?.periods[0];
    const basis =
      period === "CLOSE"
        ? "Saved close"
        : field === "priceToFfo"
          ? "FFO period"
          : field === "dispersion"
            ? "DCF and peers · Period"
            : period === "BASE"
              ? (row.method ?? "Model") + " · Period"
              : period;
    return { date, label: " · " + basis + " " + (date ? longDate(date) : "date unavailable") };
  }
  return (
    <main className="dv-inbox">
      <div className="ib-title">
        <h1>Research inbox</h1>
        <span>
          <CalendarDays size={14} aria-hidden />
          {data.date ? "Saved close · " + longDate(data.date) : "Quote date unavailable"}
        </span>
      </div>
      <div className="ib-columns">
        <div>
          <Questions p={p} patch={patch} data={data} run={run} />
          <ScreenActivity p={p} data={data} run={run} groups={groups} restoreScreen={restoreScreen} />
          <Versions p={p} patch={patch} run={run} data={data} />
        </div>
        <div>
          <Alerts p={p} patch={patch} rows={data.rows} run={run} observation={observation} />
          <SnapshotActivity p={p} patch={patch} run={run} data={data} />
        </div>
      </div>
      <p className="ib-privacy">
        Personal work stays in this browser profile. Clearing site data removes it. No cloud sync.
      </p>
    </main>
  );
}
