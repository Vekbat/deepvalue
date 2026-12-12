"use client";
import { useEffect, useRef, useState } from "react";
import { Download, Upload, X } from "lucide-react";
import { z } from "zod";
import { analyze, importHoldings, parseHolding, type Holding } from "./holdings";
import type { ScreenRow } from "./catalog";
import { Performance } from "./Performance";
import "./portfolio.css";

const storage = "deepvalue:holdings:tab:v1";
const schema = z
  .array(
    z.object({
      ticker: z.string().regex(/^[A-Z][A-Z0-9.-]{0,11}$/),
      shares: z.number().positive().max(Number.MAX_SAFE_INTEGER),
    }),
  )
  .max(1000);
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", currencySign: "accounting" });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });
const pct = (n: number | null) => (n === null ? "—" : percent.format(n));
const usd = (n: number) => dollars.format(Math.abs(n) < 0.005 ? 0 : n);
const signed = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "");

function Breakdown({ title, weights }: { title: string; weights: [string, number][] }) {
  return (
    <section>
      <h3>{title}</h3>
      {weights.map(([label, weight]) => (
        <div key={label} className="pf-bar">
          <span>{label}</span>
          <span aria-hidden>
            <i style={{ width: 100 * weight + "%" }} />
          </span>
          <b>{pct(weight)}</b>
        </div>
      ))}
    </section>
  );
}

// Keep quantities separate from shareable screens and watchlists. No remote
// lookups, automatic link prefetches, logo requests or analytics for positions.
export default function Portfolio({ rows, date }: { rows: ScreenRow[]; date: string | null }) {
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState("");
  const [notice, setNotice] = useState("");
  const [ticker, setTicker] = useState("");
  const [shares, setShares] = useState("");
  const [shockTicker, setShockTicker] = useState("");
  const [targetTicker, setTargetTicker] = useState("");
  const [shock, setShock] = useState("-10");
  const [target, setTarget] = useState("25");
  const [incoming, setIncoming] = useState<Holding[]>([]);
  const quantity = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = sessionStorage.getItem(storage);
        if (saved) setHoldings(schema.parse(JSON.parse(saved)));
      } catch {
        setIssue("Could not restore positions in this tab.");
      }
      setReady(true);
    });
  }, []);

  function save(next: Holding[]) {
    setIssue("");
    setIncoming([]);
    setHoldings(next);
    if (!next.some((p) => p.ticker === shockTicker)) setShockTicker("");
    if (next.length < 2 || !next.some((p) => p.ticker === targetTicker)) setTargetTicker("");
    setNotice(next.length + " positions in this tab.");
    try {
      sessionStorage.setItem(storage, JSON.stringify(next));
    } catch {
      setIssue("Tab storage unavailable. Download a CSV before you leave this view.");
    }
  }

  function exportCsv() {
    const csv = ["ticker,shares", ...holdings.map((p) => p.ticker + "," + p.shares)].join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "deepvalue-positions.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const options = holdings.map((p) => <option key={p.ticker}>{p.ticker}</option>);
  const editing = holdings.some((p) => p.ticker === ticker.trim().toUpperCase());
  const invalidShock = shock === "" || !Number.isFinite(+shock) || +shock < -100 || +shock > 10000;
  const invalidTarget = !!targetTicker && (target === "" || !Number.isFinite(+target) || +target < 0 || +target > 100);
  let report = null,
    failure = "";
  try {
    report = analyze(holdings, rows, {
      shockTicker,
      targetTicker,
      shock: invalidShock ? 0 : +shock / 100,
      target: invalidTarget || !targetTicker ? 0 : +target / 100,
    });
  } catch (err) {
    failure = (err as Error).message;
  }
  const remove = (symbol: string) => save(holdings.filter((h) => h.ticker !== symbol));
  return (
    <main className="dv-portfolio">
      <span className="dv-eyebrow">Local to this tab · {date ? "Saved close " + date : "Quote date unavailable"}</span>
      <h1>Portfolio</h1>
      <p>Long positions in USD. This tab stores quantities locally. Download a CSV to keep a copy after closing it.</p>
      <form
        className="pf-entry"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const item = parseHolding(ticker, shares, rows);
            save(editing ? holdings.map((h) => (h.ticker === item.ticker ? item : h)) : [...holdings, item]);
            setTicker("");
            setShares("");
          } catch (err) {
            setIssue((err as Error).message);
          }
        }}
      >
        <label>
          Ticker
          <input
            required
            list="pf-names"
            placeholder="APD"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
          />
        </label>
        <datalist id="pf-names">
          {rows.map((r) => (
            <option key={r.ticker} value={r.ticker}>
              {r.name}
            </option>
          ))}
        </datalist>
        <label>
          Shares
          <input
            ref={quantity}
            required
            inputMode="decimal"
            value={shares}
            placeholder="Quantity"
            onChange={(e) => setShares(e.target.value)}
          />
        </label>
        <button className="dv-primary" disabled={!ready}>
          {editing ? "Update quantity" : "Add position"}
        </button>
        <button type="button" disabled={!ready} onClick={() => file.current?.click()}>
          <Upload size={14} />
          Import CSV
        </button>
        <input
          hidden
          ref={file}
          aria-label="Holdings CSV"
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const item = e.target.files?.[0];
            e.target.value = "";
            if (!item) return;
            setIssue("");
            setIncoming([]);
            try {
              if (item.size > 100000) throw new Error("Choose a CSV smaller than 100 KB.");
              setIncoming(importHoldings(await item.text(), rows, holdings));
            } catch (err) {
              setIssue((err as Error).message);
            }
          }}
        />
        {holdings.length > 0 && (
          <button type="button" onClick={exportCsv}>
            <Download size={14} />
            Download CSV
          </button>
        )}
      </form>
      {issue && (
        <p role="alert" className="dv-warn">
          {issue}
        </p>
      )}
      {incoming.length > 0 && (
        <div className="pf-preview">
          <p>
            Append {incoming.length} positions ·{" "}
            {incoming
              .slice(0, 5)
              .map((p) => p.ticker + " × " + p.shares)
              .join(", ")}
            {incoming.length > 5 ? "…" : ""}
          </p>
          <div className="dv-buttons">
            <button
              onClick={() => {
                if (incoming.some((p) => holdings.some((h) => h.ticker === p.ticker)))
                  return setIssue("A position changed. Check the file and try again.");
                save([...holdings, ...incoming]);
              }}
            >
              Confirm import
            </button>
            <button onClick={() => setIncoming([])}>Cancel</button>
          </div>
        </div>
      )}
      {ready && !holdings.length && (
        <div className="pf-example">
          <h2>Build a position list</h2>
          <p>
            Add a ticker or import a CSV with two columns, <b>ticker,shares</b>. Every row needs a positive quantity and
            a saved close. Use one row per issuer.
          </p>
          <button
            onClick={() => {
              try {
                save(importHoldings("ticker,shares\nAPD,1\nLIN,1\nPPG,1", rows, []));
              } catch (err) {
                setIssue((err as Error).message);
              }
            }}
          >
            Try one share each of APD, LIN and PPG
          </button>
          <p>Illustrative quantities. No brokerage connection or trading.</p>
        </div>
      )}
      {failure && (
        <>
          <p className="dv-warn" role="alert">
            {failure}
          </p>
          {holdings.map((h) => (
            <button key={h.ticker} onClick={() => remove(h.ticker)}>
              Remove {h.ticker} · {h.shares} shares
            </button>
          ))}
        </>
      )}
      <span className="sr-only" role="status">
        {notice}
      </span>
      {report && (
        <>
          <div className="dv-kpis">
            <span>
              Market value<strong>{usd(report.total)}</strong>
            </span>
            <span>
              Largest weight<strong>{pct(Math.max(...report.positions.map((p) => p.weight)))}</strong>
            </span>
            <span>
              Concentration · HHI<strong>{Math.round(10000 * report.concentration).toLocaleString("en-US")}</strong>
            </span>
            <span>
              Model coverage<strong>{pct(report.covered)}</strong>
            </span>
            <span>
              Gap on covered value<strong className={signed(report.gap ?? 0)}>{pct(report.gap)}</strong>
            </span>
          </div>
          <section className="pf-sim">
            <div>
              <h3>Price shock</h3>
              <div className="dv-buttons">
                <select
                  aria-label="Shock applies to"
                  value={shockTicker}
                  onChange={(e) => setShockTicker(e.target.value)}
                >
                  <option value="">All holdings</option>
                  {options}
                </select>
                <label>
                  Move %
                  <input
                    type="number"
                    step="any"
                    min="-100"
                    max="10000"
                    value={shock}
                    aria-invalid={invalidShock}
                    onChange={(e) => setShock(e.target.value)}
                  />
                </label>
              </div>
              <p aria-live="polite">
                {invalidShock ? (
                  "Enter a move from −100% to 10,000%."
                ) : (
                  <>
                    Hypothetical impact <b className={signed(report.impact)}>{usd(report.impact)}</b> · portfolio{" "}
                    {usd(report.total + report.impact)}
                  </>
                )}
              </p>
            </div>
            <div>
              <h3>Rebalance at saved closes</h3>
              <div className="dv-buttons">
                <select
                  aria-label="Rebalance target"
                  value={targetTicker}
                  onChange={(e) => setTargetTicker(e.target.value)}
                >
                  <option value="">Equal weights</option>
                  {holdings.length > 1 ? options : null}
                </select>
                {targetTicker && (
                  <label>
                    Target %
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      value={target}
                      aria-invalid={invalidTarget}
                      onChange={(e) => setTarget(e.target.value)}
                    />
                  </label>
                )}
              </div>
              <p aria-live="polite">
                {invalidTarget ? (
                  "Enter a target from 0% to 100%."
                ) : (
                  <>
                    One-way turnover <b>{pct(report.turnover)}</b>
                    {targetTicker && " · other weights scale proportionally"}
                  </>
                )}
              </p>
            </div>
          </section>
          <div className="dv-scroll" role="region" aria-label="Position and scenario table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    "Issuer",
                    "Weight",
                    "Shares",
                    "Close",
                    "Market value",
                    "Model / sh",
                    "Gap",
                    "Impact",
                    "Target",
                    "Δ shares",
                    "Δ USD",
                    "Edit",
                  ].map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.positions.map((p) => (
                  <tr key={p.ticker}>
                    <td>
                      <button
                        aria-label={"Edit " + p.ticker}
                        onClick={() => {
                          setTicker(p.ticker);
                          setShares(String(p.shares));
                          quantity.current?.focus();
                        }}
                      >
                        {p.ticker}
                        {p.state === "review" && <small className="dv-flag">Review</small>}
                      </button>
                    </td>
                    <td>{pct(p.weight)}</td>
                    <td>{p.shares}</td>
                    <td>{usd(p.price)}</td>
                    <td>{usd(p.amount)}</td>
                    <td>{p.value === null ? "—" : usd(p.value)}</td>
                    <td className={signed(p.modelGap ?? 0)}>{pct(p.modelGap)}</td>
                    <td>{invalidShock ? "—" : usd(p.impact)}</td>
                    <td>{invalidTarget ? "—" : pct(p.targetWeight)}</td>
                    <td>{invalidTarget ? "—" : p.quantityChange.toFixed(4)}</td>
                    <td>{invalidTarget ? "—" : usd(p.trade)}</td>
                    <td>
                      <button aria-label={"Remove " + p.ticker} onClick={() => remove(p.ticker)}>
                        <X size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Choose an issuer to edit shares. Gap compares each saved headline with its close. Missing model values (—)
            are excluded from the weighted gap. {pct(report.review)} of market value carries a review flag.
          </p>
          <div className="pf-breakdown">
            <Breakdown title="Sector" weights={report.sectors} />
            <Breakdown title="Business address" weights={report.countries} />
            <Breakdown title="Valuation method" weights={report.methods} />
          </div>
          <details>
            <summary>Sources and simulation assumptions</summary>
            <p>
              Market value equals shares × saved USD close. Weights divide by the sum of market values. HHI sums squared
              percentage weights on a 10,000-point scale. The gap uses the market weights of issuers with saved values.
              The weighted gap is a valuation comparison, independent of the hypothetical price shock.
            </p>
            <p>
              Sector follows saved index membership. Country uses the issuer’s SEC business address. Revenue geography
              may differ. Snapshot dates vary by input.
            </p>
            <p>
              The price simulation holds shares fixed. The separate rebalance uses unshocked closes, fractional
              quantities and full reinvestment. Turnover equals half the absolute dollar changes divided by portfolio
              value. Both simulations exclude taxes, fees, slippage and cash balances.
            </p>
          </details>
          <Performance tickers={holdings.map((h) => h.ticker)} />
        </>
      )}
    </main>
  );
}
