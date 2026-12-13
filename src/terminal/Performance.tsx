"use client";

import { useRef, useState } from "react";
import { parsePrices, type Bar } from "./prices";
import { performance } from "./returns";

const pct = (n: number | null) => (n === null ? "—" : (n * 100).toFixed(2) + "%");
type Analysis = ReturnType<typeof performance>;

function History({ report, benchmark }: { report: Analysis; benchmark: string }) {
  const { calendar, portfolio, comparison } = report;
  const [cursor, choose] = useState(calendar.length - 1);
  const series = comparison ? [portfolio, comparison] : [portfolio];
  let low = 1,
    high = 1;
  for (const points of series)
    for (const point of points) {
      low = Math.min(point, low);
      high = Math.max(point, high);
    }
  const x = (i: number) => (800 * i) / (calendar.length - 1);
  const y = (value: number) => (high === low ? 90 : 170 - (160 * (value - low)) / (high - low));
  return (
    <figure>
      <figcaption>
        {calendar[cursor]} · index from 100
        <span style={{ color: "var(--salmon)" }}> · Portfolio {(portfolio[cursor] * 100).toFixed(2)}</span>
        {comparison && (
          <span style={{ color: "var(--mint)" }}>
            {" "}
            · {benchmark} {(comparison[cursor] * 100).toFixed(2)}
          </span>
        )}
      </figcaption>
      <svg
        className="pf-series"
        viewBox="0 0 800 180"
        preserveAspectRatio="none"
        role="img"
        aria-label="Portfolio index and optional dashed benchmark, in trading order"
      >
        <line x2="800" y1={y(1)} y2={y(1)} stroke="var(--dim)" strokeDasharray="2 3" />
        {series.map((values, i) => (
          <polyline
            key={i}
            points={values.map((p, j) => x(j) + "," + y(p)).join(" ")}
            fill="none"
            stroke={i ? "var(--mint)" : "var(--salmon)"}
            strokeDasharray={i ? "5 4" : undefined}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line x1={x(cursor)} x2={x(cursor)} y2="180" stroke="var(--dim)" vectorEffect="non-scaling-stroke" />
      </svg>
      <input
        aria-label="Inspect performance date"
        type="range"
        min={0}
        max={calendar.length - 1}
        value={cursor}
        aria-valuetext={
          calendar[cursor] +
          " · portfolio index " +
          (100 * portfolio[cursor]).toFixed(2) +
          (comparison ? " · " + benchmark + " index " + (100 * comparison[cursor]).toFixed(2) : "")
        }
        onChange={(event) => choose(event.target.valueAsNumber)}
      />
      <div className="dv-row">
        <small>{calendar[0]}</small>
        <small>{calendar.at(-1)}</small>
      </div>
    </figure>
  );
}

function Matrix({ report }: { report: Analysis }) {
  const [offset, show] = useState(0);
  const columns = report.attribution.slice(offset, offset + 12);
  return (
    <details>
      <summary>Return correlations</summary>
      <p>
        Pearson correlation of aligned simple returns. A flat series or fewer than two return observations leaves the
        correlation unavailable.
      </p>
      {report.attribution.length > 12 && (
        <label>
          Columns
          <select value={offset} onChange={(event) => show(+event.target.value)}>
            {report.attribution.map(
              (p, i) =>
                i % 12 === 0 && (
                  <option key={p.ticker} value={i}>
                    {p.ticker} – {report.attribution[Math.min(i + 11, report.attribution.length - 1)].ticker}
                  </option>
                ),
            )}
          </select>
        </label>
      )}
      <div className="dv-scroll" role="region" aria-label="Return correlations" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Issuer</th>
              {columns.map((p) => (
                <th key={p.ticker}>{p.ticker}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.attribution.map((p, i) => (
              <tr key={p.ticker}>
                <td>{p.ticker}</td>
                {columns.map((q, j) => (
                  <td key={q.ticker}>{report.correlation(i, j + offset)?.toFixed(3) ?? "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function Performance({ tickers }: { tickers: string[] }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [bars, setBars] = useState<Bar[]>([]);
  const [start, setStart] = useState("");
  const [benchmark, setBenchmark] = useState("");
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [equal, setEqual] = useState(true);
  const [issue, setIssue] = useState("");
  const [run, setRun] = useState<{ report: Analysis; members: string } | null>(null);
  const members = tickers.join(",");
  const report = run?.members === members ? run.report : null;
  const symbols = [...new Set(bars.map((b) => b.ticker))].sort();
  const dates = [...new Set(bars.map((b) => b.date))].sort();
  const missing = tickers.filter((ticker) => !symbols.includes(ticker));

  function clearHistory() {
    setRun(null);
    setBars([]);
    setIssue("");
    setBenchmark("");
    setStart("");
    setWeights({});
    setEqual(true);
  }

  return (
    <section className="pf-performance">
      <h2>Historical performance</h2>
      <p>
        Import daily USD prices adjusted for splits and dividends. Use the same dates for every holding and any
        benchmark. This hypothetical study uses your tickers and independent starting weights.
      </p>
      <p>
        CSV header <b>date,ticker,close,adjusted,volume</b> · Use YYYY-MM-DD. Raw close and volume may be blank. Price
        history stays in memory until you clear it or leave Portfolio.
      </p>
      <label>
        Price history
        <input
          ref={fileInput}
          type="file"
          disabled={loading}
          accept=".csv,text/csv"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            clearHistory();
            setLoading(true);
            try {
              if (file.size > 5000000) throw new Error("Choose a file under 5 MB.");
              setBars(parsePrices(await file.text()));
            } catch (err) {
              setIssue((err as Error).message);
              if (fileInput.current) fileInput.current.value = "";
            } finally {
              setLoading(false);
            }
          }}
        />
      </label>
      {loading && <p role="status">Reading price history…</p>}
      {bars.length > 0 && (
        <div className="dv-tools">
          <span>
            {bars.length.toLocaleString("en-US")} observations · {dates[0]} to {dates.at(-1)}
          </span>
          <button
            onClick={() => {
              clearHistory();
              if (fileInput.current) fileInput.current.value = "";
            }}
          >
            Clear history
          </button>
        </div>
      )}
      {bars.length > 0 && missing.length > 0 && (
        <p role="alert" className="dv-warn">
          Missing price history for {missing.join(", ")}. Include every holding in the CSV.
        </p>
      )}
      {bars.length > 0 && (
        <form
          onChange={() => {
            setRun(null);
            setIssue("");
          }}
          onSubmit={(event) => {
            event.preventDefault();
            setRun(null);
            setIssue("");
            try {
              const positions = tickers.map((ticker) => ({
                ticker,
                weight: equal ? 1 / tickers.length : weights[ticker]?.trim() ? Number(weights[ticker]) / 100 : NaN,
              }));
              setRun({ members, report: performance(bars, start, positions, benchmark) });
            } catch (err) {
              setIssue((err as Error).message);
            }
          }}
        >
          <div className="dv-tools">
            <label>
              Weight date
              <select required value={start} onChange={(e) => setStart(e.target.value)}>
                <option value="">Select date</option>
                {dates.map((date) => (
                  <option key={date}>{date}</option>
                ))}
              </select>
            </label>
            <label>
              Benchmark
              <select value={benchmark} onChange={(e) => setBenchmark(e.target.value)}>
                <option value="">None</option>
                {symbols.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Starting weights
              <select value={equal ? "equal" : "manual"} onChange={(event) => setEqual(event.target.value === "equal")}>
                <option value="equal">Assume equal</option>
                <option value="manual">Enter weights</option>
              </select>
            </label>
          </div>
          {!equal && (
            <div className="dv-tools">
              {tickers.map((ticker) => (
                <label key={ticker}>
                  {ticker} %
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    required
                    value={weights[ticker] ?? ""}
                    onChange={(event) => setWeights({ ...weights, [ticker]: event.target.value })}
                  />
                </label>
              ))}
            </div>
          )}
          <button className="dv-primary" disabled={missing.length > 0}>
            Calculate performance
          </button>
          <p>
            {equal ? "Each ticker starts at equal weight." : "Starting weights must total 100%."} Weights drift from the
            selected close. No deposits, withdrawals or interim trades. Selecting today’s holdings can bias results.
          </p>
        </form>
      )}
      {issue && (
        <p role="alert" className="dv-warn">
          {issue}
        </p>
      )}
      {report && (
        <>
          <div className="dv-kpis">
            <span>
              Period return<strong>{pct(report.result.total)}</strong>
            </span>
            <span>
              Annualized volatility<strong>{pct(report.result.volatility)}</strong>
            </span>
            <span>
              Maximum drawdown<strong>{pct(report.result.drawdown)}</strong>
            </span>
            {report.reference && (
              <>
                <span>
                  {benchmark} return<strong>{pct(report.reference.total)}</strong>
                </span>
                <span>
                  Excess return<strong>{((report.result.total - report.reference.total) * 100).toFixed(2)} pp</strong>
                </span>
              </>
            )}
          </div>
          <History report={report} benchmark={benchmark} />
          <p>
            {report.calendar.length - 1} close-to-close returns. Volatility uses sample standard deviation × √252 and
            assumes complete daily trading sessions. Weekend observations, gaps longer than four calendar days or fewer
            than two returns disable it. Drawdown measures loss from the running peak at observed closes.
          </p>
          <h3>Return attribution</h3>
          <div className="dv-scroll" role="region" aria-label="Return attribution" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Issuer</th>
                  <th>Start weight</th>
                  <th>Return</th>
                  <th>Contribution</th>
                </tr>
              </thead>
              <tbody>
                {report.attribution.map((p) => (
                  <tr key={p.ticker}>
                    <td>{p.ticker}</td>
                    <td>{pct(p.weight)}</td>
                    <td>{pct(p.change)}</td>
                    <td>{(100 * p.contribution).toFixed(3)} pp</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Each contribution multiplies starting weight by total return. The unrounded contributions sum to the
            portfolio return.
          </p>
          <Matrix report={report} />
        </>
      )}
    </section>
  );
}
