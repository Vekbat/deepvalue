"use client";
import { terminalSources } from "@/export/market";
import { useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { COMPARE_LIMIT } from "@/components/landing/screen";
import { longDate } from "@/workspace/format";
import { citation } from "./researchData";
import { replaceCompany, toggleCompany } from "./selection";
import { Sheet } from "./Navigation";
import { SavedFilings } from "./SavedFilings";
import type { LinkedDesk } from "./linkedResearch";
import { aggregate, multipleBands, parsePrices, type Bar, type Interval } from "./prices";
import type { Research } from "./data";
import { download } from "./download";
import "./charts.css";
const colors = ["var(--salmon)", "var(--mint)", "var(--dv-blue)", "var(--dv-gold)"];
type Point = { label: string; date: string; value: number | null; source: string; event?: string; urls?: string[] };
type Line = { ticker: string; points: Point[] };
const fmt = (n: number | null) => {
  if (n == null || !Number.isFinite(n)) return "—";
  const amount = Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return n < 0 ? "(" + amount + ")" : amount;
};
const financial = [
  "Revenue",
  "EBITDA",
  "EBITDA margin",
  "Operating cash flow",
  "Capex",
  "Free cash flow",
  "Net income",
];
export function fiscal(d: Research, period: string, field: string): Line {
  const series = period === "Annual" ? d.history : d.quarters;
  return {
    ticker: d.ticker,
    points: series.map((p) => {
      const entry = [p.revenue, p.ebitda, p.ebitda, p.ocf, p.capex, p.ocf, p.profit][financial.indexOf(field)];
      const cash = field === "Free cash flow",
        margin = field === "EBITDA margin";
      const terms = cash ? [p.ocf, p.capex] : margin ? [p.ebitda, p.revenue] : [entry];
      const refs = terms.map((t) => citation(d, t, p.date));
      const value =
        !entry || refs.some((r) => !r)
          ? null
          : cash
            ? (entry.value + p.capex!.value) / 1e6
            : margin
              ? p.revenue!.value > 0
                ? (100 * entry.value) / p.revenue!.value
                : null
              : entry.value / 1e6;
      const basis = refs.map((r) => r?.text ?? "Source unavailable").join(cash ? " + signed capex · " : " ÷ ");
      // A calculated EBITDA has no filing of its own. Link its actual inputs.
      const inputs =
        (field === "EBITDA" || margin) && entry?.source.kind === "derived"
          ? [p.operatingIncome, p.da].map((item) => citation(d, item, p.date))
          : [];
      const urls = [...new Set([...refs, ...inputs].flatMap((r) => (r?.url ? [r.url] : [])))];
      return {
        label: "FY" + p.fiscalYear + (period === "Annual" ? "" : p.period),
        date: p.date,
        value,
        source: [basis, ...inputs.map((r) => r?.text ?? "Input source unavailable")].join(" · "),
        urls,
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
// The same coordinates drive the screen, pointer inspection and standalone SVG.
const left = 150;
const plotWidth = 940 - left;

// Each ISO date needs about 90 SVG units, including the gap. For longer
// histories use quarter points so the first, middle and last always survive
// when the narrow layout hides the intermediate labels.
export function chartPeriods(count: number) {
  const last = count - 1;
  const intervals = last * 90 <= plotWidth ? last : 4;
  return Array.from({ length: intervals + 1 }, (_, i) => Math.floor((last * i) / (intervals || 1)));
}

export function chartScale(values: (number | null)[]) {
  let min = Infinity;
  let max = -Infinity;
  for (const n of values) {
    if (n === null || !Number.isFinite(n)) continue;
    min = Math.min(min, n);
    max = Math.max(max, n);
  }
  if (min === Infinity) return null;
  // Padding must not imply a sign change. A constant zero series still needs a span.
  const pad = (max - min || Math.abs(max) || 1) * 0.12;
  const bottom = min >= 0 ? Math.max(0, min - pad) : min - pad;
  const top = max <= 0 && min < 0 ? Math.min(0, max + pad) : max + pad;
  const span = top - bottom;
  const ticks = Array.from({ length: 6 }, (_, i) => {
    if (i === 0) return bottom;
    if (i === 5) return top;
    const tick = bottom + (span * i) / 5;
    // Only normalize interpolation noise. Keep actual observations and the axis bounds intact.
    return Math.abs(tick) < span * 1e-9 ? 0 : tick;
  });
  return { bottom, top, ticks };
}

function tickLabel(n: number) {
  const amount = Math.abs(n);
  const label = amount >= 1000
    ? Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(amount)
    : String(Number(amount.toPrecision(3)));
  return n < 0 ? "(" + label + ")" : label;
}

// Freeze just the paints. The standalone chart keeps its full-size axes,
// title and legend even when the screen layout hides them on a phone.
function standaloneChart(plot: SVGSVGElement) {
  const copy = plot.cloneNode(true) as SVGSVGElement;
  const painted = "[fill], [stroke]";
  const targets = [copy, ...copy.querySelectorAll(painted)];
  [plot, ...plot.querySelectorAll(painted)].forEach((element, i) => {
    const style = getComputedStyle(element);
    if (element.hasAttribute("fill")) targets[i].setAttribute("fill", style.fill);
    if (element.hasAttribute("stroke")) targets[i].setAttribute("stroke", style.stroke);
  });
  return new XMLSerializer().serializeToString(copy);
}

function Plot({ lines, unit, title, source, page }: {
  lines: Line[];
  unit: string;
  title: string;
  source: string;
  page: { key: string; date: string | null } | null;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [selected, pick] = useState<number | null>(null),
    [error, fail] = useState("");
  const labels = [...new Set(lines.flatMap((l) => l.points.map((p) => p.label)))].sort();
  const series = lines.map((l) => new Map(l.points.map((p) => [p.label, p])));
  const scale = chartScale(lines.flatMap((line) => line.points.map((p) => p.value)));
  if (!scale)
    return (
      <p className="dv-warn">No usable observations at this interval. Check periods, series and overlapping dates.</p>
    );
  const { top, bottom, ticks } = scale;
  const last = labels.length - 1;
  const periods = chartPeriods(labels.length);
  const x = (i: number) => left + (plotWidth * i) / Math.max(1, last),
    y = (n: number) => 54 + (245 * (top - n)) / (top - bottom);
  const cursor = Math.min(labels.length - 1, selected ?? labels.length - 1);
  const headers = ["Period", ...lines.flatMap((l) => [l.ticker + " · " + unit, "End", "Evidence", "Link"])];
  const cells = labels.map((label) => [
    label,
    ...series.flatMap((m) => {
      const p = m.get(label);
      return [p?.value ?? null, p?.date ?? null, p?.source ?? null, p?.urls?.join(" · ") || null];
    }),
  ]);
  function inspect(clientX: number) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect?.width) return;
    const position = (((clientX - rect.left) / rect.width) * 1000 - left) / plotWidth;
    pick(Math.max(0, Math.min(labels.length - 1, Math.round(position * (labels.length - 1)))));
  }
  function save() {
    if (!ref.current) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([standaloneChart(ref.current)], { type: "image/svg+xml" }));
    a.download = "DeepValue-chart.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <>
      <div className="dv-chart-top">
        <h2>
          {title} · {unit}
        </h2>
        <div className="dv-buttons">
          <button onClick={save}>SVG</button>
          <button
            onClick={() =>
              download("Chart", [headers, ...cells], [title + " · " + unit, source, ...terminalSources(page)]).catch(() =>
                fail("Export failed."),
              )
            }
          >
            Excel
          </button>
        </div>
        <div className="dv-values" aria-live="polite">
          <b>{labels[cursor]}</b>
          {series.map((m, i) => (
            <span key={i} style={{ color: colors[i] }}>
              <svg width="17" height="8" aria-hidden>
                <path
                  d="M0 4h17"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeDasharray={["none", "7 3", "2 2", "7 2 2 2"][i]}
                />
              </svg>
              {lines[i].ticker} · {fmt(m.get(labels[cursor])?.value ?? null)}
            </span>
          ))}
        </div>
      </div>
      <svg
        className="dv-plot"
        ref={ref}
        viewBox="0 0 1000 385"
        role="img"
        aria-label={title + " · " + unit}
        onPointerMove={(e) => inspect(e.clientX)}
        onPointerDown={(e) => inspect(e.clientX)}
        fontFamily="Archivo,system-ui,sans-serif"
        fontSize="13"
        fill="var(--dim)"
      >
        <rect width="1000" height="385" fill="var(--panel)" />
        <text className="dv-svg-label" x="20" y="26" fontSize="16">
          {title} · {unit} · {lines.map((l) => l.ticker).join(" / ")}
        </text>
        {ticks.map((n, i) => (
          <g key={i}>
            <path stroke="var(--line)" d={"M" + left + " " + y(n) + "h" + plotWidth} />
            <text x={left - 14} y={y(n) + 4} textAnchor="end">
              {tickLabel(n)}
            </text>
          </g>
        ))}
        {periods.map((i) => (
          <text
            x={x(i)}
            y={349}
            key={labels[i]}
            className={
              i === 0 || i === Math.floor(last / 2) ? undefined : i === last ? "dv-axis-last" : "dv-axis-detail"
            }
            textAnchor="middle"
          >
            {labels[i]}
          </text>
        ))}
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
              <path
                d={path}
                className="dv-series-trace"
                stroke={colors[i]}
                strokeWidth="2.5"
                strokeDasharray={["none", "12 5", "3 4", "12 4 3 4"][i]}
                fill="none"
              />
              {labels.map((l, j) => {
                const n = m.get(l)?.value;
                return (
                  n != null &&
                  (labels.length < 60 || j === cursor) && (
                    <circle key={l} fill={colors[i]} cx={x(j)} cy={y(n)} r={j === cursor ? 6 : 3} />
                  )
                );
              })}
              <text className="dv-svg-label" x={100 + i * 210} fill={colors[i]} y={374}>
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
              <path fill="var(--dv-gold)" d={"M" + x(j) + " 46l-5 -8h10z"} />
            </g>
          ) : null;
        })}
        <path
          d={"M" + x(cursor) + " 46v258"}
          stroke="var(--dv-axis)"
          strokeDasharray="4 5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <input
        className="dv-cursor"
        type="range"
        aria-label="Inspect period"
        aria-valuetext={labels[cursor]}
        min="0"
        max={labels.length - 1}
        value={cursor}
        onChange={(e) => pick(+e.target.value)}
      />
      <div className="dv-chart-evidence">
        {series.map((m, i) => {
          const p = m.get(labels[cursor]);
          return (
            <p key={i}>
              <b>
                {lines[i].ticker} · {p ? longDate(p.date) : labels[cursor]}
              </b>
              <span>{p?.source ?? "No observation for this period."}</span>
              {p?.urls?.map((url, j) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={lines[i].ticker + " " + p.label + " " + unit + " SEC filing " + (j + 1)}
                >
                  SEC filing {p.urls!.length > 1 ? j + 1 : ""} ↗
                </a>
              ))}
            </p>
          );
        })}
      </div>
      <p>
        {source} {error}
      </p>
      <div className="dv-scroll">
        <table aria-label={title + " · " + unit}>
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
                  <button onFocus={() => pick(i)} onClick={() => pick(i)}>
                    {l}
                  </button>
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
function OverlayPicker({
  picked,
  list,
  set,
  bands,
}: {
  picked: string[];
  list: string[];
  set: (next: string[]) => void;
  bands: boolean;
}) {
  const [candidate, replace] = useState("");
  const choices = list.filter((t) => !picked.includes(t));
  return (
    <>
      <div className="dv-overlays">
        {picked.map((t, i) => (
          <button
            key={t}
            disabled={picked.length === 1}
            style={{ color: colors[i] }}
            aria-label={picked.length > 1 ? "Remove " + t : t}
            onClick={() => set(picked.filter((x) => x !== t))}
          >
            {t} {picked.length > 1 && <X size={13} aria-hidden />}
          </button>
        ))}
        <select
          aria-label="Overlay"
          disabled={bands || !choices.length}
          value=""
          onChange={(e) => {
            const next = toggleCompany(picked, e.target.value);
            if (next) set(next);
            else replace(e.target.value);
          }}
        >
          <option value="" disabled>
            {picked.length === COMPARE_LIMIT ? "Replace…" : "+ Compare"}
          </option>
          {choices.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {candidate && (
        <Sheet title={"Which company should " + candidate + " replace?"} close={() => replace("")}>
          <div className="dv-buttons">
            {picked.map((t) => (
              <button
                key={t}
                onClick={() => {
                  set(replaceCompany(picked, t, candidate));
                  replace("");
                }}
              >
                Replace {t}
              </button>
            ))}
            <button onClick={() => replace("")}>Cancel</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

export default function Charts({
  rows,
  version,
  date,
  symbols,
  onSymbolsChange,
  children,
}: LinkedDesk & { children?: ReactNode }) {
  const [period, interval] = useState("Annual");
  const [financialField, setFinancialField] = useState("Revenue");
  const [financialIndex, setFinancialIndex] = useState(false);
  // Market choices and imports live only in this component. Even a ticker
  // with the same name has no effect on the saved Terminal comparison.
  const [imported, setImported] = useState<string[]>([]);
  const [marketField, setMarketField] = useState("Adjusted");
  const [marketIndex, setMarketIndex] = useState(false);
  const [error, fail] = useState("");
  const [bars, save] = useState<Bar[]>([]);
  const [start, from] = useState("");
  const [end, to] = useState("");
  const upload = useRef(0);
  const market = !["Annual", "Quarterly"].includes(period);
  const [field, choose] = market
    ? ([marketField, setMarketField] as const)
    : ([financialField, setFinancialField] as const);
  const [indexed, index] = market
    ? ([marketIndex, setMarketIndex] as const)
    : ([financialIndex, setFinancialIndex] as const);
  const picked = market ? imported : symbols;
  const list = market
    ? [...new Set(bars.map((b) => b.ticker))]
    : rows.filter((r) => r.state !== "closed").map((r) => r.ticker);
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
              value: isMultiple
                ? m[key]
                : field === "Adjusted"
                  ? b.adjusted
                  : field === "Volume"
                    ? b.volume
                    : b.close,
              event,
              source: evidence + (event ? " · " + event : ""),
            };
          }),
        }));
      })
    : [];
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
  function plot(data: Line[], source: string) {
    const display = indexed && canIndex ? indexSeries(data) : data;
    return (
      <Plot
        key={[period, field, picked.join(","), start, end, indexed].join("/")}
        lines={display}
        title={field + " · " + period}
        unit={unit}
        source={source + (indexed && canIndex ? " Start = 100 at the first shared positive observation." : "")}
        page={market ? null : { key: version, date }}
      />
    );
  }
  return (
    <main className="dv-deals dv-charts" data-market={market}>
      {!market && children}
      <div className="dv-chart-heading">
        <h1>Historical series</h1>
        <small>{market ? "Private CSV · Only in this desk" : "SEC filings · Before model adjustments"}</small>
      </div>
      <div className="dv-tools dv-periods">
        {["Annual", "Quarterly", "Daily", "Weekly", "Monthly"].map((x) => (
          <button key={x} aria-pressed={period === x} onClick={() => interval(x)}>
            {x}
          </button>
        ))}
      </div>
      {market && (
        <>
          <p>
            Import daily USD prices you have permission to use. This snapshot has no price history. Imports stay in
            this desk and leave your Terminal comparison unchanged.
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
                const id = ++upload.current;
                e.target.value = "";
                try {
                  if (f.size > 5000000) throw Error("Choose a file under 5 MB.");
                  const b = parsePrices(await f.text());
                  if (id !== upload.current) return;
                  save(b);
                  setImported([...new Set(b.map((x) => x.ticker))].slice(0, COMPARE_LIMIT));
                  from(b[0].date);
                  to(b[b.length - 1].date);
                  fail("");
                } catch (e) {
                  if (id === upload.current) fail((e as Error).message);
                }
              }}
            />
          </label>
          {error && (
            <p role="alert" className="dv-warn">
              {error} {bars.length > 0 && "The previous import remains in view."}
            </p>
          )}
          {!!bars.length && (
            <div className="dv-tools">
              <span>
                {picked.length} of {list.length} imported tickers · {bars.length.toLocaleString("en-US")} daily
                observations
              </span>
              <button
                onClick={() => {
                  ++upload.current;
                  save([]);
                  setImported([]);
                  fail("");
                  from("");
                  to("");
                }}
              >
                Clear import
              </button>
              <label>
                Start
                <input type="date" value={start} onChange={(e) => from(e.target.value)} />
              </label>
              <label>
                End
                <input type="date" value={end} onChange={(e) => to(e.target.value)} />
              </label>
            </div>
          )}
        </>
      )}
      {(!market || bars.length > 0) && (
        <>
          <div className="dv-tools dv-series">
            <select aria-label="Series" value={field} onChange={(e) => choose(e.target.value)}>
              {(market ? ["Adjusted", "Close", "Volume", "EV / EBITDA", "EV / EBITDA bands"] : financial).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            {bands && <span>20-period quartiles · first ticker only</span>}
            <OverlayPicker
              key={(market ? "private:" : "saved:") + picked.join(",")}
              picked={picked}
              list={list}
              set={market ? setImported : onSymbolsChange}
              bands={bands}
            />
            {canIndex && (
              <label>
                <input
                  type="checkbox"
                  aria-label="Index from first shared positive observation"
                  checked={indexed}
                  onChange={(e) => index(e.target.checked)}
                />
                <span>
                  Index to 100<span className="dv-index-note"> at first shared positive observation</span>
                </span>
              </label>
            )}
          </div>
          {market ? (
            start && end && start > end ? (
              <p role="alert" className="dv-warn">
                Choose an end date on or after the start date.
              </p>
            ) : (
              plot(
                lines,
                isMultiple
                  ? "Private CSV · Period-end EV divided by positive LTM EBITDA. Nonpositive EV excluded. Ranks and quartiles require 20 consecutive usable observations in the selected range including the current one."
                  : "Private CSV · The last supplied close sets the period price. Volume sums require every row. Dates match exactly. Supply adjusted closes including splits and dividends.",
              )
            )
          ) : (
            <SavedFilings rows={rows} symbols={symbols} version={version} date={date}>
              {(companies) => {
                const unsupported = companies.filter((c) => c.detail.currency !== "USD");
                if (unsupported.length)
                  return (
                    <p role="alert" className="dv-warn">
                      {unsupported.map((c) => c.ticker).join(", ")} reports outside USD. Choose comparable USD
                      statements.
                    </p>
                  );
                return plot(
                  companies.map(({ detail }) => fiscal(detail, period, field)),
                  "SEC EDGAR · " +
                    version +
                    " · Matched by fiscal label. Year ends can differ. Signed capex. EBITDA before analyst adjustments. Fiscal changes are not price returns.",
                );
              }}
            </SavedFilings>
          )}
        </>
      )}
    </main>
  );
}
