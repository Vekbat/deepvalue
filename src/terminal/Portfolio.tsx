"use client";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CalendarDays, Download, Pencil, Upload, X } from "lucide-react";
import { z } from "zod";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { longDate } from "@/workspace/format";
import { analyze, examplePositions, importHoldings, parseHolding, shareText, type Holding } from "./holdings";
import type { ScreenRow } from "./catalog";
import { Performance } from "./Performance";
import { reviewSummary } from "./reviewSummary";
import "./portfolio.css";

const storage = "deepvalue:holdings:tab:v1";
const privacy =
  "Positions stay in this tab’s session and out of shared links. Browsers may restore a session. Downloads are plain CSV files. No brokerage connection or trades.";
const schema = z
  .array(
    z.object({
      ticker: z.string().regex(/^[A-Z][A-Z0-9.-]{0,11}$/),
      shares: z.number().positive().max(Number.MAX_SAFE_INTEGER),
    }),
  )
  .max(1000);
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });
const pct = (n: number | null) => (n === null ? "—" : percent.format(n));
const usd = (n: number | null) => (n === null ? "—" : dollars.format(Math.abs(n) < 0.005 ? 0 : n));
type Report = NonNullable<ReturnType<typeof analyze<ScreenRow>>>;

function Bar({ weight }: { weight: number }) {
  return (
    <span className="pf-track" aria-hidden>
      <i style={{ width: weight * 100 + "%" }} />
    </span>
  );
}

function Breakdown({ title, weights }: { title: string; weights: [string, number][] }) {
  return (
    <section>
      <h3>{title}</h3>
      {weights.map(([label, weight]) => (
        <div key={label} className="pf-bar">
          <span>{label}</span>
          <Bar weight={weight} />
          <b>{pct(weight)}</b>
        </div>
      ))}
    </section>
  );
}

// Only the fixed, public example loads marks. A private position list must
// never trigger individual logo requests, prefetches or quote lookups.
export function ExampleBasket({ rows, add }: { rows: ScreenRow[]; add: (next: Holding[]) => void }) {
  let sample: Holding[];
  let report: Report;
  try {
    sample = examplePositions(rows);
    report = analyze(sample, rows, { shockTicker: "", shock: 0, targetTicker: "", target: 0 })!;
  } catch (err) {
    return <p className="dv-warn">Example unavailable. {(err as Error).message} Add another ticker below.</p>;
  }
  const { positions, sectors, review, total } = report;
  return (
    <section className="pf-example" aria-label="Illustrative basket preview">
      <span className="dv-eyebrow">Illustrative basket · Preview</span>
      <h2>One share in each company</h2>
      <p>Compare weights at the saved close. These example positions stay separate until you add them.</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col">Close</th>
            <th scope="col">Weight</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => (
            <tr key={p.ticker}>
              <th scope="row">
                <div className="pf-identity">
                  <CompanyLogo name={p.name} ticker={p.ticker} className="size-6" />
                  <span>
                    <b>{p.ticker}</b>
                    {p.state === "review" && <small className="pf-caution">Review</small>}
                    <small>{p.name}</small>
                  </span>
                </div>
              </th>
              <td>{usd(p.price)}</td>
              <td>
                <span className="pf-weight">
                  <Bar weight={p.weight} />
                  {pct(p.weight)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pf-example-total">
        <span>
          Example value <strong>{usd(total)}</strong>
        </span>
        <span>
          {sectors[0][0]} <strong>{pct(sectors[0][1])}</strong>
        </span>
        <span>
          Under review <strong className={review ? "pf-caution" : ""}>{pct(review)}</strong>
        </span>
      </div>
      <button className="dv-primary" onClick={() => add(sample)}>
        Try one share each of APD, LIN and PPG
      </button>
      {review > 0 && (
        <details>
          <summary>Why these estimates need review</summary>
          {positions
            .filter((p) => p.state === "review")
            .map((p) => (
              <p key={p.ticker}>
                <b>{p.ticker}</b> · {reviewSummary(p)}
              </p>
            ))}
        </details>
      )}
    </section>
  );
}

function Exposures({ report }: { report: Report }) {
  const { positions, total, concentration, sectors, covered, uncovered, review } = report;
  const largest = positions.reduce((a, b) => (a.weight >= b.weight ? a : b));
  return (
    <section className="pf-exposure" aria-label="Portfolio exposure">
      <div>
        <span className="dv-eyebrow">Market value · USD</span>
        <strong className="pf-market">{usd(total)}</strong>
        <span>
          {positions.length} {positions.length === 1 ? "position" : "positions"} in this tab · HHI{" "}
          {Math.round(10000 * concentration).toLocaleString("en-US")}
        </span>
      </div>
      <div>
        <h2>Concentration</h2>
        <div className="pf-line">
          <span>
            Largest issuer · <b>{largest.ticker}</b>
          </span>
          <b>{pct(largest.weight)}</b>
        </div>
        <Bar weight={largest.weight} />
        <div className="pf-line">
          <span>
            Largest sector · <b>{sectors[0][0]}</b>
          </span>
          <b>{pct(sectors[0][1])}</b>
        </div>
        <Bar weight={sectors[0][1]} />
      </div>
      <div>
        <h2>Model coverage</h2>
        <div className="pf-risk">
          <span>Covered</span>
          <span>{usd(report.coveredAmount)}</span>
          <b>{pct(covered)}</b>
          <span>Uncovered</span>
          <span>{usd(report.uncoveredAmount)}</span>
          <b>{pct(uncovered)}</b>
          <span className={review ? "pf-caution" : ""}>Under review</span>
          <span>{usd(report.reviewAmount)}</span>
          <b>{pct(review)}</b>
        </div>
        <small>Review flags can apply to either group.</small>
      </div>
    </section>
  );
}

function Positions({
  report,
  edit,
  remove,
}: {
  report: Report;
  edit: (position: Holding) => void;
  remove: (ticker: string) => void;
}) {
  const { positions, gap } = report;
  return (
    <section className="pf-positions" aria-label="Holdings">
      <div className="pf-line">
        <h2>Positions</h2>
        <span>
          Gap on covered value <b>{pct(gap)}</b>
        </span>
      </div>
      <div className="pf-list" role="region" aria-label="Positions at saved closes" tabIndex={0}>
        <div className="pf-row pf-labels" aria-hidden>
          <span>Company</span>
          <span>Shares</span>
          <span>Close</span>
          <span>Market value</span>
          <span>Weight</span>
          <span>Model / sh</span>
          <span>Gap</span>
          <span />
        </div>
        {positions.map((p) => (
          <article key={p.ticker} aria-label={p.ticker + " position"}>
            <div className="pf-row">
              <button className="pf-edit" aria-label={"Edit " + p.ticker + " " + p.name} onClick={() => edit(p)}>
                <span>
                  <b>{p.ticker}</b> <small>{p.name}</small>
                </span>
                <Pencil size={13} aria-hidden />
              </button>
              <span>
                <small>Shares</small>
                {shareText(p.shares)}
              </span>
              <span>
                <small>Close</small>
                {usd(p.price)}
              </span>
              <span>
                <small>Market value</small>
                {usd(p.amount)}
              </span>
              <span>
                <small>Weight</small>
                <span className="pf-weight">
                  <Bar weight={p.weight} />
                  {pct(p.weight)}
                </span>
              </span>
              <span>
                <small>Model / sh</small>
                {usd(p.value)}
                <em>{p.value === null ? "Unavailable" : (p.method ?? "Method unknown")}</em>
                {p.value !== null && <em>{p.periodEnd ?? "Period unknown"}</em>}
              </span>
              <span>
                <small>Gap</small>
                {pct(p.modelGap)}
              </span>
              <button className="pf-remove" aria-label={"Remove " + p.ticker} onClick={() => remove(p.ticker)}>
                <X size={16} aria-hidden />
              </button>
            </div>
            {(p.state === "review" || p.value === null) && (
              <details>
                <summary>
                  {p.value === null && "Uncovered · "}
                  {reviewSummary(p) || "Check model inputs"}
                </summary>
                <p>{p.valuation?.review ?? p.note ?? "No further review details are available."}</p>
              </details>
            )}
          </article>
        ))}
      </div>
      <p>
        Gap is the saved headline estimate divided by the close in USD per share, less one. The weighted gap
        excludes uncovered positions (—). {gap === null && "No holding has a saved estimate."}
      </p>
    </section>
  );
}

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
  const [storageIssue, setStorageIssue] = useState("");
  const [managing, setManaging] = useState(false);
  const quantity = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = sessionStorage.getItem(storage);
        if (saved) setHoldings(schema.parse(JSON.parse(saved)));
      } catch {
        setStorageIssue("Could not restore positions in this tab. Try importing a saved CSV.");
      }
      setReady(true);
    });
  }, []);

  function save(next: Holding[]) {
    setIssue("");
    setManaging(false);
    setIncoming([]);
    setHoldings(next);
    if (!next.some((p) => p.ticker === shockTicker)) setShockTicker("");
    if (next.length < 2 || !next.some((p) => p.ticker === targetTicker)) setTargetTicker("");
    setNotice(next.length + (next.length === 1 ? " position" : " positions") + " in this tab.");
    try {
      sessionStorage.setItem(storage, JSON.stringify(next));
      setStorageIssue("");
    } catch {
      setStorageIssue("Tab storage unavailable. Download a CSV before leaving this view.");
    }
  }

  function exportCsv() {
    const csv = ["ticker,shares", ...holdings.map((p) => p.ticker + "," + shareText(p.shares))].join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "deepvalue-positions.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const options = holdings.map((p) => <option key={p.ticker}>{p.ticker}</option>);
  const editing = holdings.some((p) => p.ticker === ticker.trim().toUpperCase());
  const invalidShock = shock === "" || !Number.isFinite(+shock) || +shock < -100 || +shock > 10000;
  const invalidTarget =
    !!targetTicker && (target === "" || !Number.isFinite(+target) || +target < 0 || +target > 100);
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
  const remove = (symbol: string) => {
    if (ticker.trim().toUpperCase() === symbol) {
      setTicker("");
      setShares("");
    }
    save(holdings.filter((h) => h.ticker !== symbol));
  };
  const add = (additional: Holding[]) => {
    setTicker("");
    setShares("");
    save([...holdings, ...additional]);
  };
  const edit = (position: Holding) => {
    // Reveal the narrow editor before focusing it, within this touch gesture.
    flushSync(() => {
      setManaging(true);
      setIssue("");
      setTicker(position.ticker);
      setShares(shareText(position.shares));
    });
    quantity.current?.focus();
    quantity.current?.select();
  };
  return (
    <main className="dv-portfolio">
      <div className="pf-title">
        <h1>Portfolio</h1>
        <span>
          <CalendarDays size={14} aria-hidden />{" "}
          {date ? "Saved close · " + longDate(date) : "Quote date unavailable"} · USD
        </span>
      </div>
      {storageIssue && (
        <p role="alert" className="dv-warn">
          {storageIssue}
        </p>
      )}
      {!ready && <p role="status">Restoring this tab’s positions…</p>}
      {report && <Exposures report={report} />}
      {ready && (
        <div className={holdings.length ? "pf-active" : "pf-start"}>
          {!holdings.length && <ExampleBasket rows={rows} add={add} />}
          <section aria-label="Manage positions" className="pf-manage" data-expanded={managing}>
            {!holdings.length && (
              <>
                <h2>Start with your own positions</h2>
                <p>Enter a ticker and share count, or import a list to see concentration and model coverage.</p>
              </>
            )}
            {holdings.length > 0 && (
              <button
                className="pf-toggle"
                aria-expanded={managing}
                aria-controls="pf-editor"
                onClick={() => setManaging(!managing)}
              >
                {managing ? "Hide editor" : "Add or import"}
              </button>
            )}
            <form
              id="pf-editor"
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
            </form>
            {holdings.length > 0 && (
              <button className="pf-download" type="button" onClick={exportCsv}>
                <Download size={14} />
                Download CSV
              </button>
            )}
            <p className="pf-import-tip">
              CSV header <b>ticker,shares</b> · One positive quantity per ticker. Long positions only.
            </p>
            {issue && (
              <p role="alert" className="dv-warn">
                {issue}
              </p>
            )}
            {incoming.length > 0 && (
              <div className="pf-preview">
                <p>
                  Append {incoming.length} {incoming.length === 1 ? "position" : "positions"} ·{" "}
                  {incoming
                    .slice(0, 5)
                    .map((p) => p.ticker + " × " + shareText(p.shares))
                    .join(", ")}
                  {incoming.length > 5 ? "…" : ""}
                </p>
                <div className="dv-buttons">
                  <button
                    onClick={() => {
                      if (incoming.some((p) => holdings.some((h) => h.ticker === p.ticker)))
                        return setIssue("A position changed. Check the file and try again.");
                      add(incoming);
                    }}
                  >
                    Confirm import
                  </button>
                  <button onClick={() => setIncoming([])}>Cancel</button>
                </div>
              </div>
            )}
            {!holdings.length && (
              <div className="pf-storage">
                <h3>Local to this tab</h3>
                <p>{privacy}</p>
              </div>
            )}
          </section>
        </div>
      )}
      {failure && (
        <>
          <p className="dv-warn" role="alert">
            {failure} Totals and weights are unavailable. Remove the affected position or download a copy.
          </p>
          <div className="dv-buttons">
            {holdings.map((h, i) => (
              <button key={i} onClick={() => save(holdings.filter((_, j) => j !== i))}>
                Remove {h.ticker} · {shareText(h.shares)} shares
              </button>
            ))}
          </div>
        </>
      )}
      <span className="sr-only" role="status">
        {notice}
      </span>
      {report && (
        <>
          <Positions report={report} edit={edit} remove={remove} />
          <div className="pf-breakdown">
            <Breakdown title="Sector" weights={report.sectors} />
            <Breakdown title="Business address" weights={report.countries} />
            <Breakdown title="Valuation method" weights={report.methods} />
          </div>
          <section className="pf-tests" aria-label="Portfolio scenarios">
            <span className="dv-eyebrow">Hypothetical scenarios · USD</span>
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
                      Hypothetical impact <b>{usd(report.impact)}</b> · portfolio{" "}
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
                    {["Issuer", "Weight", "Shock impact", "Target", "Δ shares", "Δ USD"].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.positions.map((p) => (
                    <tr key={p.ticker}>
                      <td>{p.ticker}</td>
                      <td>{pct(p.weight)}</td>
                      <td>{invalidShock ? "—" : usd(p.impact)}</td>
                      <td>{invalidTarget ? "—" : pct(p.targetWeight)}</td>
                      <td>
                        {invalidTarget
                          ? "—"
                          : (Math.abs(p.quantityChange) < 0.00005 ? 0 : p.quantityChange).toFixed(4)}
                      </td>
                      <td>{invalidTarget ? "—" : usd(p.trade)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Price shocks hold shares fixed. The separate rebalance uses the original closes. Both leave positions
              unchanged.
            </p>
          </section>
          <details>
            <summary>Sources and simulation assumptions</summary>
            <p>
              Market value equals shares × saved USD close. Dates under each model are fiscal period ends. Weights
              divide by the sum of market values. The concentration index (HHI) sums squared percentage weights on
              a 10,000-point scale. The gap uses the market weights of issuers with saved values. The weighted gap
              is a valuation comparison, independent of the hypothetical price shock.
            </p>
            <p>
              Sector follows saved index membership. Country uses the issuer’s SEC business address. Revenue
              geography may differ. Snapshot dates vary by input.
            </p>
            <p>
              The price simulation holds shares fixed. The separate rebalance uses unshocked closes, fractional
              quantities and full reinvestment. Turnover equals half the absolute dollar changes divided by
              portfolio value. Both simulations exclude taxes, fees, slippage and cash balances.
            </p>
          </details>
          <Performance tickers={holdings.map((h) => h.ticker)} />
        </>
      )}
      {holdings.length > 0 && <p className="pf-privacy">{privacy}</p>}
    </main>
  );
}
