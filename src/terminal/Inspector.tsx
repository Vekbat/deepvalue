import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ExternalLink, Star } from "lucide-react";
import type { Research } from "./data";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { METRIC_INFO, type ScreenRow, type Metric } from "./catalog";
import type { SavedCase } from "./preferences";
import { Attribution } from "./Attribution";
import { metricPeriodEnd, metrics } from "./catalog";
import { split } from "./filters";
import type { SourcedValue } from "@/data/model";
const usd = (n: number | null) => (n === null ? "—" : "$" + n.toFixed(2));
const mm = (n: number | null) => (n === null ? "—" : (n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }));
function Source({ d, v }: { d: Research; v: SourcedValue | null }) {
  if (!v) return <>Unavailable</>;
  const src = v.source;
  if (src.kind !== "reported") return <>{src.kind === "derived" ? src.formula : src.label}</>;
  const doc = d.docs.find((f) => f.accession === d.filings[src.filing]?.accession);
  return doc ? (
    <a href={doc.url} target="_blank" rel="noreferrer">
      {src.tag} · {doc.filed} ↗
    </a>
  ) : (
    <>Source unavailable</>
  );
}

function History({ d }: { d: Research }) {
  const [field, setField] = useState<"revenue" | "ocf" | "capex">("revenue");
  const values = d.history.map((s) => s[field]?.value ?? null);
  const peak = Math.max(1, ...values.map((v) => (v === null ? 0 : Math.abs(v))));
  const [prior, last] = d.history.slice(-2);
  const sum = (s: typeof last) => (s?.ocf && s.capex ? s.ocf.value + s.capex.value : null);
  const start = sum(prior),
    end = sum(last);
  return (
    <>
      <div className="dv-row">
        <h3>Fiscal history</h3>
        <small>{d.currency} m</small>
      </div>
      <div className="dv-buttons">
        {(["revenue", "ocf", "capex"] as const).map((key, i) => (
          <button key={key} aria-pressed={field === key} onClick={() => setField(key)}>
            {["Sales", "Operating CF", "Capex"][i]}
          </button>
        ))}
      </div>
      <div className="dv-chart">
        {d.history.map((s, i) => (
          <div key={s.date} className="dv-bar">
            <small>{s.date.slice(0, 4)}</small>
            <span>
              {values[i] !== null && (
                <i
                  style={{
                    width: (Math.abs(values[i]!) / peak) * 100 + "%",
                    background: values[i]! < 0 ? "var(--salmon)" : "var(--mint)",
                  }}
                />
              )}
            </span>
            <b>{mm(values[i])}</b>
          </div>
        ))}
      </div>
      {end !== null && start !== null && (
        <p>
          Free cash flow moved from {mm(start)}m to {mm(end)}m using operating cash flow plus signed capex.
        </p>
      )}
      {prior?.ocf?.source.kind === "reported" &&
        last?.ocf?.source.kind === "reported" &&
        prior.ocf.source.tag !== last.ocf.source.tag && (
          <p className="dv-warn">
            Operating cash flow tag changed from {prior.ocf.source.tag} to {last.ocf.source.tag}. Check comparability.
          </p>
        )}
      {d.balanceNote && (
        <p className="dv-warn">
          {d.balanceNote.note}{" "}
          <a href={d.balanceNote.url} target="_blank" rel="noreferrer">10-Q · Balance sheet ↗</a>
        </p>
      )}
      {d.cash && (
        <details>
          <summary>Reconcile cash · {d.cash.date}</summary>
          <p>USD m · {d.cash.continuing ? "Continuing operations included" : "Saved activities"}</p>
          <div className="dv-row">
            <span>Operating + investing + financing</span>
            <b>{d.cash.total.toFixed(3)}</b>
          </div>
          {d.cash.ref && (
            <>
              {d.cash.ref.exchange !== undefined && (
                <div className="dv-row">
                  <span>Exchange effects</span>
                  <b>{d.cash.ref.exchange.toFixed(3)}</b>
                </div>
              )}
              {d.cash.ref.discontinued && (
                <div className="dv-row">
                  <span>Discontinued operations</span>
                  <b>{d.cash.ref.discontinued.reduce((a, b) => a + b).toFixed(3)}</b>
                </div>
              )}
            </>
          )}
          <div className="dv-row">
            <span>Reported change</span>
            <b>{d.cash.net.toFixed(3)}</b>
          </div>
          <p>
            {Math.abs(d.cash.residual) < 1e-6
              ? "Reconciled to $1."
              : "Unexplained difference · " + d.cash.residual.toFixed(3) + "m. Review FX and operating scope."}
          </p>
          {d.cash.ref && (
            <a href={d.cash.ref.url} target="_blank" rel="noreferrer">
              10-K · Statement of cash flows ↗
            </a>
          )}
        </details>
      )}
      <details>
        <summary>Annual sources</summary>
        {d.history.map((s) => (
          <p key={s.date}>
            {s.date} · <Source d={d} v={s[field]} />
          </p>
        ))}
      </details>
      <details>
        <summary>Filing history · {d.docs.length}</summary>
        {d.docs.map((f) => (
          <p key={f.accession}>
            <a target="_blank" rel="noreferrer" href={f.url}>
              {f.form} · {f.filed} <ExternalLink size={12} />
            </a>
          </p>
        ))}
      </details>
    </>
  );
}
function PeerTest({ d, price }: { d: Research; price: number | null }) {
  if (!d.peers) return <p>See the company model for sector-specific methods.</p>;
  const { sets, bridge, note } = d.peers;
  return (
    <>
      <h3>Peer sensitivity</h3>
      <p>Median EV / EBITDA · omit one peer at a time. The base case stays unchanged.</p>
      <table>
        <thead>
          <tr>
            <th>Omit</th>
            <th>Peers</th>
            <th>Median</th>
            <th>Per share</th>
          </tr>
        </thead>
        <tbody>
          {sets.map((s) => (
            <tr key={s.excluded ?? "base"}>
              <td>{s.excluded ?? "Base"}</td>
              <td>{s.n}</td>
              <td>
                {s.multiple?.toFixed(2) ?? "—"}
                {s.multiple !== null ? "x" : ""}
              </td>
              <td className={s.price !== null && price !== null ? (s.price >= price ? "up" : "down") : ""}>
                {usd(s.price)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>Quartiles &amp; differences from close</summary>
        {sets.map((s) => (
          <p key={s.excluded ?? "base"}>
            {s.excluded ? "Without " + s.excluded : "Base"} · {s.q1?.toFixed(2) ?? "—"}x – {s.q3?.toFixed(2) ?? "—"}x ·{" "}
            {price && price > 0 && s.price != null ? ((s.price / price - 1) * 100).toFixed(1) + "%" : "—"}
          </p>
        ))}
      </details>
      {note && <p>{note}</p>}
      <details>
        <summary>Equity bridge</summary>
        <p>
          Median × {mm(bridge.ebitda)}m EBITDA less {mm(bridge.netDebtAndOtherClaims)}m net claims, divided by{" "}
          {mm(bridge.dilutedShares)}m diluted shares. Display rounded. Requires at least three eligible peers.
        </p>
      </details>
    </>
  );
}

export function Inspector({
  row,
  initialPanel,
  trace,
  cases,
  saveCase,
  version,
  star,
  toggle,
  field,
}: {
  row: ScreenRow;
  initialPanel: string;
  trace: number;
  cases: SavedCase[];
  saveCase: (c: SavedCase) => void;
  version: string;
  star: boolean;
  toggle: () => void;
  field: Metric;
}) {
  const [detail, update] = useState<Research | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [panel, show] = useState(initialPanel);
  const ticker = row.ticker;
  const metric = metrics.find((m) => m.field === field);
  const period = metric?.periods[0];
  useEffect(() => {
    if (trace > 0) queueMicrotask(() => show("Overview"));
  }, [trace]);
  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/terminal?detail=1&symbols=" + encodeURIComponent(ticker) + "&snapshot=" + version, {
      signal: abort.signal,
    })
      .then(async (r) => {
        if (!r.ok)
          throw Error(r.status === 409 ? "Data changed. Reload this page." : "Could not load the saved filings.");
        const data = await r.json();
        if (!data.results[0].detail) throw Error("No saved details.");
        update(data.results[0].detail);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [ticker, version, attempt]);
  const v = row.valuation;
  return (
    <aside className="dv-side">
      <div className="dv-row">
        <span className="dv-eyebrow">
          {ticker} / {row.kind}
        </span>
        <button aria-pressed={star} aria-label={star ? "Remove from starred" : "Star company"} onClick={toggle}>
          <Star size={17} fill={star ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="dv-name">
        <CompanyLogo ticker={ticker} name={row.name} className="size-9" />
        <div>
          <h2>{row.name}</h2>
          <small>{row.group ?? row.sector}</small>
        </div>
      </div>
      <div className="dv-row dv-quote">
        <strong>{usd(row.price)}</strong>
        <small>Saved close · USD</small>
      </div>
      <div className="dv-buttons">
        {["Overview", "Peers", "Filings"].map((x) => (
          <button key={x} aria-pressed={x === panel} onClick={() => show(x)}>
            {x}
          </button>
        ))}
      </div>
      {panel === "Overview" && (
        <>
          <div className="dv-row dv-selected">
            <small>{METRIC_INFO[field].label}</small>
            <b>{METRIC_INFO[field].format(row[field])}</b>
          </div>
          <details key={trace} open={trace > 0}>
            <summary>Trace {METRIC_INFO[field].short}</summary>
            <p>
              {metric?.formula} · {metric?.unit} ·{" "}
              {period} · {row.ticker} · {version}
            </p>
            <p>
              {detail?.priceSource} {detail?.priceDate}
              {period === "LTM" && detail?.period && ` · ${detail.period}`}
              {period !== "CLOSE" && ` · SEC EDGAR · ${metricPeriodEnd(row, field, detail?.priceDate ?? null) ?? "Period unavailable"}`}
            </p>
            <Link href={"/company/" + ticker + "?view=financials"}>Trace statement lines ↗</Link>
          </details>
          {detail && (
            <details>
              <summary>Capitalization &amp; reporting basis</summary>
              <p>
                {detail.industry} · {detail.exchange} · SEC business address {row.country ?? "unavailable"}
              </p>
              <p>
                Saved close {detail.priceDate} · financials retrieved {detail.retrievedAt.slice(0, 10)} · USD m
              </p>
              <div className="dv-row">
                <span>Market capitalization</span>
                <b>{mm(row.marketCap)}</b>
              </div>
              <div className="dv-row">
                <span>Enterprise value</span>
                <b>{mm(row.enterprise)}</b>
              </div>
              <div className="dv-row">
                <span>Unadjusted FY EBITDA</span>
                <b>{mm(detail.history.at(-1)?.ebitda?.value ?? null)}</b>
              </div>
              <div className="dv-row">
                <span>Adjusted {detail.period} EBITDA</span>
                <b>{mm(row.ebitda)}</b>
              </div>
              <p>
                Fiscal-year EBITDA uses operating income plus D&amp;A. The LTM peer basis can differ by date and
                one-time adjustments. Dashes indicate unavailable or inapplicable inputs.
              </p>
            </details>
          )}
          <h3>Valuation range</h3>
          {v ? (
            [
              ["Base DCF", v.dcf],
              ["Peer EV / EBITDA", v.evEbitda],
              ["Peer P/E", v.priceEarnings],
            ].map(([label, val]) => (
              <div key={label} className="dv-row dv-line">
                <span>{label}</span>
                <b>{usd(val as number | null)}</b>
              </div>
            ))
          ) : (
            <div className="dv-row">
              <span>{row.method}</span>
              <b>{usd(row.value)}</b>
            </div>
          )}
          {split(row) && <p className="dv-note">DCF and peer EV / EBITDA fall on opposite sides of the close.</p>}
          {row.state === "review" && <p className="dv-warn">{v?.review ?? row.note ?? "Review assumptions"}</p>}
        </>
      )}
      {!detail ? (
        error ? (
          <button
            onClick={() => {
              setError("");
              retry(attempt + 1);
            }}
          >
            {error} Retry
          </button>
        ) : (
          <p>Reading saved filings…</p>
        )
      ) : (
        <>
          {row.kind === "operating" && panel === "Overview" && (
            <Attribution ticker={ticker} version={version} cases={cases} saveCase={saveCase} />
          )}
          {panel === "Overview" && ticker === "APD" && detail.peers && (
            <button className="dv-influence" onClick={() => show("Peers")}>
              Peer test · Without Linde {usd(detail.peers.sets.find((x) => x.excluded === "LIN")?.price ?? null)} ↗
            </button>
          )}
          {panel === "Peers" ? <PeerTest d={detail} price={row.price} /> : <History d={detail} />}
          <p>
            {detail.priceSource ?? "Source unavailable"} · {detail.period ?? "See company financials"} · CIK{" "}
            {detail.cik}
          </p>
        </>
      )}
      <Link className="dv-primary" href={"/company/" + ticker}>
        Open company model <ArrowUpRight size={16} />
      </Link>
    </aside>
  );
}
