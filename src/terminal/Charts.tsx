"use client";
import { useEffect, useRef, useState } from "react";
import { aggregate, multipleBands, parsePrices, type Bar, type Interval } from "./prices";
import type { Research } from "./data";
import type { ScreenRow } from "./catalog";
import { download } from "./download";
import "./charts.css";
const colors = ["#ffbe99", "#8ddac1", "#a1bfff", "#e3ce80"];
type Point = { label: string; date: string; value: number | null; source: string; event?: string; url?: string };
type Line = { ticker: string; points: Point[] };
const fmt = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const financial = [
  "Revenue",
  "EBITDA",
  "EBITDA margin",
  "Operating cash flow",
  "Capex",
  "Free cash flow",
  "Net income",
];
function fiscal(d: Research, period: string, field: string): Line {
  const series = period === "Annual" ? d.history : d.quarters;
  return {
    ticker: d.ticker,
    points: series.map((p) => {
      const values = [p.revenue, p.ebitda, p.ebitda, p.ocf, p.capex, p.ocf, p.profit];
      const v = values[financial.indexOf(field)];
      const value =
        field === "Free cash flow"
          ? p.ocf && p.capex
            ? (p.ocf.value + p.capex.value) / 1e6
            : null
          : field === "EBITDA margin"
            ? p.ebitda && p.revenue && p.revenue.value > 0
              ? (100 * p.ebitda.value) / p.revenue.value
              : null
            : v
              ? v.value / 1e6
              : null;
      const parts = field === "Free cash flow" ? [p.ocf, p.capex] : field === "EBITDA margin" ? [v, p.revenue] : [v];
      const s = v?.source;
      const file = s?.kind === "reported" ? d.filings[s.filing] : null;
      const url = file ? d.docs.find((f) => f.accession === file.accession)?.url : undefined;
      return {
        label: "FY" + p.fiscalYear + (period === "Annual" ? "" : p.period),
        date: p.date,
        value,
        source: parts
          .map((item) =>
            !item
              ? "Unavailable"
              : item.source.kind === "reported"
                ? item.source.tag + " · " + d.filings[item.source.filing]?.filed
                : item.source.kind === "derived"
                  ? item.source.formula
                  : item.source.label,
          )
          .join(field === "Free cash flow" ? " + " : " / "),
        url,
      };
    }),
  };
}
export function indexSeries(lines: Line[]) {
  const anchors = lines.map(
    (l) => new Map(l.points.filter((p) => p.value != null && p.value > 0).map((p) => [p.label, p.value!])),
  );
  const common = lines[0]?.points.find((p) => anchors.every((a) => a.has(p.label)))?.label;
  if (!common) return [];
  return lines.map((l, i) => ({
    ...l,
    points: l.points
      .filter((p) => p.label >= common)
      .map((p) => ({ ...p, value: p.value == null ? null : (100 * p.value) / anchors[i].get(common)! })),
  }));
}
function Plot({ lines, unit, title, source }: { lines: Line[]; unit: string; title: string; source: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [selected, pick] = useState<number | null>(null),
    [error, fail] = useState("");
  const labels = [...new Set(lines.flatMap((l) => l.points.map((p) => p.label)))].sort();
  const series = lines.map((l) => new Map(l.points.map((p) => [p.label, p])));
  const extent = lines.flatMap((l) => l.points.flatMap((p) => (p.value == null ? [] : [p.value])));
  if (!extent.length)
    return (
      <p className="dv-warn">No usable observations at this interval. Check periods, series and overlapping dates.</p>
    );
  const max = extent.reduce((m, v) => Math.max(m, v), -Infinity),
    min = extent.reduce((m, v) => Math.min(m, v), Infinity);
  const pad = (max - min || Math.abs(max) || 1) * 0.12;
  const top = max + pad,
    bottom = min - pad;
  const x = (i: number) => 100 + (840 * i) / Math.max(1, labels.length - 1),
    y = (n: number) => 54 + (245 * (top - n)) / (top - bottom);
  const cursor = Math.min(labels.length - 1, selected ?? labels.length - 1);
  const headers = ["Period", ...lines.flatMap((l) => [l.ticker + " · " + unit, "End", "Evidence", "Link"])];
  const cells = labels.map((label) => [
    label,
    ...series.flatMap((m) => {
      const p = m.get(label);
      return [p?.value ?? null, p?.date ?? null, p?.source ?? null, p?.url ?? null];
    }),
  ]);
  function save() {
    if (!ref.current) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(ref.current)], { type: "image/svg+xml" }),
    );
    a.download = "DeepValue-chart.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <>
      <div className="dv-row">
        <h2>
          {title} · {unit}
        </h2>
        <div className="dv-buttons">
          <button onClick={save}>SVG</button>
          <button
            onClick={() =>
              download("Chart", [headers, ...cells], [title + " · " + unit, source]).catch(() => fail("Export failed."))
            }
          >
            Excel
          </button>
        </div>
      </div>
      <div className="dv-tools">
        <b>{labels[cursor]}</b>
        {series.map((m, i) => (
          <span key={i} style={{ color: colors[i] }}>
            {lines[i].ticker} · {fmt(m.get(labels[cursor])?.value ?? null)}
          </span>
        ))}
      </div>
      <svg
        className="dv-plot"
        ref={ref}
        viewBox="0 0 1000 365"
        role="img"
        aria-label={title + " · " + unit}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          pick(Math.max(0, Math.round(((((e.clientX - r.left) / r.width) * 1000 - 100) / 840) * (labels.length - 1))));
        }}
        fontFamily="Arial,sans-serif"
        fontSize="13"
        fill="#c6cecf"
      >
        <rect width="1000" height="365" fill="#171c1e" />
        <text x="20" y="26" fontSize="16">
          {title} · {unit} · {lines.map((l) => l.ticker).join(" / ")}
        </text>
        {Array.from({ length: 6 }, (_, i) => {
          const n = bottom + ((top - bottom) * i) / 5;
          return (
            <g key={i}>
              <path stroke="#374043" d={"M100 " + y(n) + "h840"} />
              <text x="95" y={y(n) + 4} textAnchor="end">
                {Math.abs(n) >= 1000
                  ? Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)
                  : Number(n.toPrecision(3))}
              </text>
            </g>
          );
        })}
        {labels.map(
          (l, i) =>
            i % Math.ceil(labels.length / 7) === 0 && (
              <text x={x(i)} y={325} key={l} textAnchor="middle">
                {l}
              </text>
            ),
        )}
        {series.map((m, i) => {
          let pen = false;
          const path = labels
            .map((l, j) => {
              const n = m.get(l)?.value;
              if (n == null) {
                pen = false;
                return "";
              }
              const cmd = pen ? "L" : "M";
              pen = true;
              return cmd + x(j) + " " + y(n);
            })
            .join(" ");
          return (
            <g key={i}>
              <path d={path} stroke={colors[i]} strokeWidth="2.5" fill="none" />
              {labels.map((l, j) => {
                const n = m.get(l)?.value;
                return (
                  n != null &&
                  (labels.length < 60 || j === cursor) && (
                    <circle key={l} fill={colors[i]} cx={x(j)} cy={y(n)} r={j === cursor ? 6 : 3} />
                  )
                );
              })}
              <text x={100 + i * 210} fill={colors[i]} y={351}>
                {lines[i].ticker} · {fmt(m.get(labels[cursor])?.value ?? null)}
              </text>
            </g>
          );
        })}
        {labels.map((label, j) => {
          const events = series.flatMap((m, i) =>
            m.get(label)?.event ? [lines[i].ticker + " · " + m.get(label)!.event] : [],
          );
          return events.length ? (
            <g key={label}>
              <title>{events.join(" / ")}</title>
              <path fill="#e3ce80" d={"M" + x(j) + " 46l-5 -8h10z"} />
            </g>
          ) : null;
        })}
        <path d={"M" + x(cursor) + " 46v258"} stroke="#c9c9c9" strokeDasharray="4 5" />
      </svg>
      <input
        className="dv-cursor"
        type="range"
        aria-label="Inspect period"
        min="0"
        max={labels.length - 1}
        value={cursor}
        onChange={(e) => pick(+e.target.value)}
      />
      {series.map((m, i) => {
        const p = m.get(labels[cursor]);
        return (
          <p key={i}>
            {lines[i].ticker} · {p?.date} ·{" "}
            {p?.url ? (
              <a href={p.url} target="_blank" rel="noreferrer">
                {p.source} ↗
              </a>
            ) : (
              (p?.source ?? "No observation")
            )}
          </p>
        );
      })}
      <p>
        {source} {error}
      </p>
      <div className="dv-scroll">
        <table>
          <thead>
            <tr>
              <th>Period</th>
              {lines.map((l) => (
                <th key={l.ticker}>
                  {l.ticker} · {unit}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={l} aria-selected={cursor === i} onClick={() => pick(i)}>
                <td>
                  <button onFocus={() => pick(i)}>{l}</button>
                </td>
                {series.map((m, j) => (
                  <td key={j}>{fmt(m.get(l)?.value ?? null)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
export default function Charts({
  rows,
  ticker,
  version,
  compare,
}: {
  rows: ScreenRow[];
  ticker: string;
  version: string;
  compare: string[];
}) {
  const [picked, set] = useState([...new Set([ticker, ...compare])].slice(0, 4)),
    [period, interval] = useState("Annual"),
    [field, choose] = useState("Revenue"),
    [details, load] = useState<Research[]>([]),
    [error, fail] = useState(""),
    [bars, save] = useState<Bar[]>([]),
    [start, from] = useState(""),
    [end, to] = useState(""),
    [indexed, index] = useState(false);
  const market = !["Annual", "Quarterly"].includes(period);
  const ids = picked.join(",");
  useEffect(() => {
    if (market) return;
    const ctrl = new AbortController();
    fetch("/api/terminal?detail=1&symbols=" + ids + "&snapshot=" + version, { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok)
          throw Error(
            r.status === 409 ? "Saved snapshot changed. Reload the terminal." : "Could not read saved history.",
          );
        const body = await r.json();
        const data = body.results.map((r: { detail: Research }) => r.detail);
        if (data.some((r: Research) => !r || r.currency !== "USD"))
          throw Error("Missing or non-USD financials. Remove the affected ticker.");
        if (!ctrl.signal.aborted) load(data);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(e.message);
      });
    return () => ctrl.abort();
  }, [ids, market, version]);
  const list = market ? [...new Set(bars.map((b) => b.ticker))] : rows.map((r) => r.ticker);
  const filtered = market
    ? aggregate(
        bars.filter((b) => (!start || b.date >= start) && (!end || b.date <= end)),
        period as Interval,
      )
    : [];
  const bands = field === "EV / EBITDA bands";
  const isMultiple = bands || field === "EV / EBITDA";
  const lines: Line[] = market
    ? (bands ? picked.slice(0, 1) : picked).flatMap((t) => {
        const observations = filtered.filter((b) => b.ticker === t);
        const multiples = isMultiple ? multipleBands(observations) : [];
        const keys = bands ? (["multiple", "low", "mid", "high"] as const) : (["multiple"] as const);
        return keys.map((key, i) => ({
          ticker: [t, "P25", "Median", "P75"][i],
          points: observations.map((b, j) => {
            const v = b.valuation;
            const m = multiples[j];
            const event = i === 0 ? b.events?.join(" / ") : undefined;
            const evidence = isMultiple
              ? !v
                ? "No supplied valuation"
                : i === 0
                  ? "EV $" +
                    fmt(v.ev) +
                    " ÷ LTM EBITDA $" +
                    fmt(v.ebitda) +
                    " · published " +
                    v.published +
                    " · " +
                    v.source +
                    (m.percentile == null ? "" : " · trailing rank " + fmt(m.percentile) + "%")
                  : "Trailing 20 observations · inclusive quartile"
              : "Private daily CSV · " + period;
            return {
              date: b.date,
              label: b.date,
              value: isMultiple ? m[key] : field === "Adjusted" ? b.adjusted : field === "Volume" ? b.volume : b.close,
              event,
              source: evidence + (event ? " · " + event : ""),
            };
          }),
        }));
      })
    : details.map((d) => fiscal(d, period, field));
  const canIndex = ["Adjusted", "Close", "Revenue", "EBITDA"].includes(field);
  const unit =
    indexed && canIndex
      ? "Start = 100"
      : market
        ? isMultiple
          ? "x"
          : field === "Volume"
            ? "shares"
            : "USD"
        : field === "EBITDA margin"
          ? "%"
          : "USD m";
  return (
    <section className="dv-deals dv-charts">
      <h1>Historical series</h1>
      <div className="dv-tools">
        {["Annual", "Quarterly", "Daily", "Weekly", "Monthly"].map((x) => (
          <button
            key={x}
            aria-pressed={period === x}
            onClick={() => {
              interval(x);
              fail("");
              if (market !== !["Annual", "Quarterly"].includes(x)) {
                choose(market ? "Revenue" : "Adjusted");
                set(market ? [ticker] : [...new Set(bars.map((b) => b.ticker))].slice(0, 4));
                index(false);
              }
            }}
          >
            {x}
          </button>
        ))}
      </div>
      {market && (
        <>
          <p>
            Import authorized daily USD prices. No price history ships with this snapshot. The last observation sets
            each period’s price. Volume sums require every row. Comparisons use exact dates.
          </p>
          <details>
            <summary>Optional valuation and event columns</summary>
            <p>
              Append <code>ev,ltm_ebitda,published,source,event</code> in that order. Supply enterprise value at the
              close and trailing EBITDA in USD, the date the financials became public (before the close date), and a
              source. Leave all four blank when unavailable. Enter dated events such as earnings in the last column.
              Gold triangles mark events.
            </p>
            <p>
              Use consistent adjustments and currency across periods. This file stays in the browser. Supplied
              publication dates and provider calculations are unverified.
            </p>
          </details>
          <label>
            CSV · date,ticker,close,adjusted,volume
            <input
              type="file"
              accept=".csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  if (f.size > 5000000) throw Error("Choose a file under 5 MB.");
                  const b = parsePrices(await f.text());
                  save(b);
                  set([...new Set(b.map((x) => x.ticker))].slice(0, 4));
                  fail("");
                } catch (e) {
                  fail((e as Error).message);
                }
              }}
            />
          </label>
          <div className="dv-tools">
            <label>
              Start
              <input type="date" value={start} onChange={(e) => from(e.target.value)} />
            </label>
            <label>
              End
              <input type="date" value={end} onChange={(e) => to(e.target.value)} />
            </label>
          </div>
        </>
      )}
      <div className="dv-tools">
        <select aria-label="Series" value={field} onChange={(e) => choose(e.target.value)}>
          {(market ? ["Adjusted", "Close", "Volume", "EV / EBITDA", "EV / EBITDA bands"] : financial).map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        {bands && <span>20-period quartiles · first ticker only</span>}
        {picked.map((t, i) => (
          <button
            key={t}
            disabled={picked.length === 1}
            style={{ color: colors[i] }}
            onClick={() => {
              fail("");
              set(picked.filter((x) => x !== t));
            }}
          >
            {t} {picked.length > 1 ? "×" : ""}
          </button>
        ))}
        <select
          aria-label="Overlay"
          disabled={bands || picked.length >= 4}
          value=""
          onChange={(e) => {
            fail("");
            set([...picked, e.target.value]);
          }}
        >
          <option value="" disabled>
            + Compare
          </option>
          {list
            .filter((t) => !picked.includes(t))
            .map((t) => (
              <option key={t}>{t}</option>
            ))}
        </select>
        {canIndex && (
          <label>
            <input type="checkbox" checked={indexed} onChange={(e) => index(e.target.checked)} />
            Index from first shared positive observation
          </label>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !market && details.map((d) => d.ticker).join(",") !== ids ? (
        <p role="status">Reading saved filings…</p>
      ) : (
        <Plot
          lines={indexed && canIndex ? indexSeries(lines) : lines}
          title={field + " · " + period}
          unit={unit}
          source={
            market
              ? isMultiple
                ? "Private CSV · period-end EV divided by positive LTM EBITDA. Nonpositive EV excluded. Ranks and quartiles require 20 consecutive usable observations in the selected range including the current one."
                : "Private CSV · held only while this desk is open. Supply adjusted closes including splits and dividends."
              : "SEC EDGAR · " +
                version +
                " · Matched by fiscal label. Year ends can differ. Signed capex. EBITDA before analyst adjustments. Fiscal changes are not price returns."
          }
        />
      )}
    </section>
  );
}
