"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Segmented } from "@/components/ui/Segmented";
import { arrange, clamp, type Layout, type Mode, type Placed } from "./arrange";
import { colourScale, type Box, type ColourScale, type Step } from "./field";
import { COLOUR_METRICS, METRIC_INFO, METRICS, slug, type ColourMetric, type Metric, type ScreenQuery, type ScreenRow } from "./screen";

const FIELD = "h-7 rounded-control border border-field-border bg-paper px-2 text-ink";
/** The search on the page names the company it is on, so the map can show it before it is opened. */
export const PREVIEW_EVENT = "company-preview";

// ── The colour scale's words ────────────────────────────────────────────────

export const COLOUR_INFO: Record<ColourMetric, { label: string; low: string; high: string }> = {
  gap: { label: "DCF against the price", low: "DCF further below the price", high: "further above" },
  growth: { label: "Revenue growth", low: "Slower growth", high: "faster" },
  margin: { label: "EBITDA margin", low: "Lower margin", high: "higher" },
  evEbitda: { label: "EV / EBITDA", low: "Lower multiple", high: "higher" },
  priceEarnings: { label: "P / E", low: "Lower multiple", high: "higher" },
};

// ── One company's tile ──────────────────────────────────────────────────────

const Tile = memo(function Tile({
  row,
  placed,
  centre,
  step,
  metric,
  active,
  picked,
  onHover,
  onTap,
}: {
  row: ScreenRow;
  placed: Placed | null;
  centre: Box;
  step: Step | null;
  metric: ColourMetric;
  active: boolean;
  picked: boolean;
  onHover: (ticker: string | null) => void;
  onTap: (ticker: string) => boolean;
}) {
  const box = placed?.box ?? centre;
  const { w, h } = box;
  const least = Math.min(w, h);
  let content: ReactNode = null;
  if (placed?.round) {
    if (least >= 18) content = <CompanyLogo ticker={row.ticker} name={row.name} className="" />;
  } else if (placed && w >= 88 && h >= 76) {
    const logo = Math.round(clamp(least * 0.34, 22, 72));
    content = (
      <>
        <CompanyLogo ticker={row.ticker} name={row.name} className="" style={{ width: logo, height: logo }} />
        <b style={{ fontSize: least > 160 ? 15 : 12 }}>{row.name}</b>
        <small>{row[metric] === null ? `No ${METRIC_INFO[metric].short}` : METRIC_INFO[metric].format(row[metric])}</small>
      </>
    );
  } else if (placed && w >= 44 && h >= 44) {
    const logo = Math.round(Math.min(30, least - 20));
    content = (
      <>
        <CompanyLogo ticker={row.ticker} name={row.name} className="" style={{ width: logo, height: logo }} />
        <small>{row.ticker}</small>
      </>
    );
  } else if (placed && least >= 20) {
    const logo = Math.round(Math.min(22, least - 8));
    content = <CompanyLogo ticker={row.ticker} name={row.name} className="" style={{ width: logo, height: logo }} />;
  }
  return (
    <Link
      href={`/company/${row.ticker}`}
      prefetch={false}
      tabIndex={-1}
      className="field-tile"
      data-ticker={row.ticker}
      data-shape={placed?.round ? "round" : "box"}
      data-step={step === null ? "none" : step}
      data-hidden={placed ? undefined : ""}
      data-active={active || undefined}
      data-picked={picked || undefined}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: w, height: h }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover(row.ticker);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onHover(null);
      }}
      onClick={(event) => {
        // On a touch screen the first tap shows the company's card; the card opens it.
        if (onTap(row.ticker)) event.preventDefault();
      }}
    >
      {content}
    </Link>
  );
});

// ── The card for the company under the pointer ──────────────────────────────

function Card({ row, box, width, height, touch }: { row: ScreenRow; box: Box; width: number; height: number; touch: boolean }) {
  const cardWidth = 256;
  const left = box.x + box.w + 10 + cardWidth <= width ? box.x + box.w + 10 : Math.max(0, box.x - cardWidth - 10);
  const top = clamp(box.y, 0, Math.max(0, height - 250));
  const lines: { label: string; metric: Metric; form: string }[] = [
    { label: "Share price", metric: "price", form: "text-sourced" },
    { label: "DCF, base case", metric: "dcf", form: "" },
    { label: "DCF against the price", metric: "gap", form: "" },
    { label: "EV / EBITDA", metric: "evEbitda", form: "italic" },
    { label: "P / E", metric: "priceEarnings", form: "italic" },
    { label: "Revenue growth", metric: "growth", form: "italic" },
    { label: "EBITDA margin", metric: "margin", form: "italic" },
  ];
  return (
    <div className="field-card" style={{ left, top, pointerEvents: touch ? "auto" : "none" }}>
      <Link href={`/company/${row.ticker}`} className="flex items-center gap-2.5 hover:underline">
        <CompanyLogo ticker={row.ticker} name={row.name} className="size-8" />
        <span className="min-w-0">
          <span className="block truncate text-[0.9375rem] font-semibold">{row.name}</span>
          <span className="block truncate text-note text-ink-3">
            {row.ticker} · {row.group ?? row.sector}
          </span>
        </span>
      </Link>
      {row.note && <p className="mt-2 text-note text-ink-2">{row.note}</p>}
      <dl className="figures mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
        {lines.map(({ label, metric, form }) => (
          <div key={metric} className="contents">
            <dt className="text-ink-2">{label}</dt>
            <dd className={`text-right font-semibold ${row[metric] === null ? "text-ink-3" : form}`}>{METRIC_INFO[metric].format(row[metric])}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-note text-ink-3">{touch ? <Link href={`/company/${row.ticker}`} className="font-semibold text-claret underline underline-offset-2">Open its valuation</Link> : "Select to open its valuation"}</p>
    </div>
  );
}

// ── Axes ─────────────────────────────────────────────────────────────────────

const tickLabel = (metric: Metric, value: number): string => (metric === "marketCap" ? `$${value >= 1e12 ? `${value / 1e12}tn` : `${value / 1e9}bn`}` : METRIC_INFO[metric].format(value).replace(/\.0(?=[x%])/, ""));

function SpreadAxis({ spread, metric, centre }: { spread: NonNullable<Layout["spread"]>; metric: ColourMetric; centre: number | null }) {
  const { axis, vertical, plot } = spread;
  const along = (t: number): number => (vertical ? plot.y + (1 - t) * plot.h : plot.x + t * plot.w);
  const line = (t: number, className: string, dashed = false) =>
    vertical ? (
      <line x1={plot.x} x2={plot.x + plot.w} y1={along(t)} y2={along(t)} className={className} strokeDasharray={dashed ? "3 3" : undefined} />
    ) : (
      <line x1={along(t)} x2={along(t)} y1={plot.y - 6} y2={plot.y + plot.h} className={className} strokeDasharray={dashed ? "3 3" : undefined} />
    );
  const label = (t: number, text: string, className = "fill-ink-3") =>
    vertical ? (
      <text x={plot.x - 8} y={along(t) + 4} textAnchor="end" className={`figures text-note ${className}`}>
        {text}
      </text>
    ) : (
      <text x={along(t)} y={plot.y + plot.h + 18} textAnchor="middle" className={`figures text-note ${className}`}>
        {text}
      </text>
    );
  const zero = metric === "gap" ? axis.at(0) : null;
  const middle = centre === null ? null : axis.at(centre);
  return (
    <svg className="field-overlay" width="100%" height="100%" aria-hidden>
      {axis.ticks.map((tick, i) => {
        const t = axis.at(tick);
        const end = i === 0 && spread.below > 0 ? " or less" : i === axis.ticks.length - 1 && spread.above > 0 ? " or more" : "";
        return (
          <g key={tick}>
            {line(t, "stroke-rule")}
            {label(t, `${tickLabel(metric, tick)}${end}`)}
          </g>
        );
      })}
      {zero !== null && zero >= 0 && zero <= 1 && (
        <g>
          {line(zero, "stroke-ink-2")}
          {vertical ? null : (
            <text x={along(zero) + 5} y={plot.y + 4} className="text-note fill-ink-2">
              DCF equals the price
            </text>
          )}
        </g>
      )}
      {middle !== null && middle >= 0 && middle <= 1 && centre !== null && (
        <g>
          {line(middle, "stroke-ink-3", true)}
          {vertical ? (
            <text x={plot.x + plot.w} y={along(middle) - 5} textAnchor="end" className="figures text-note font-semibold fill-ink-2">
              Median {METRIC_INFO[metric].format(centre)}
            </text>
          ) : (
            <text x={along(middle) + 5} y={plot.y - 12} className="figures text-note font-semibold fill-ink-2">
              Median {METRIC_INFO[metric].format(centre)}
            </text>
          )}
        </g>
      )}
    </svg>
  );
}

function ChartAxes({ chart, x, y, width, height }: { chart: NonNullable<Layout["chart"]>; x: Metric; y: Metric; width: number; height: number }) {
  const { across, up, plot, medians } = chart;
  const px = (t: number): number => plot.x + t * plot.w;
  const py = (t: number): number => plot.y + (1 - t) * plot.h;
  return (
    <svg className="field-overlay" width="100%" height="100%" aria-hidden>
      {across.ticks.map((tick) => (
        <g key={`x${tick}`}>
          <line x1={px(across.at(tick))} x2={px(across.at(tick))} y1={plot.y} y2={plot.y + plot.h} className="stroke-rule" />
          <text x={px(across.at(tick))} y={plot.y + plot.h + 16} textAnchor="middle" className="figures fill-ink-3 text-note">
            {tickLabel(x, tick)}
          </text>
        </g>
      ))}
      {up.ticks.map((tick) => (
        <g key={`y${tick}`}>
          <line x1={plot.x} x2={plot.x + plot.w} y1={py(up.at(tick))} y2={py(up.at(tick))} className="stroke-rule" />
          <text x={plot.x - 8} y={py(up.at(tick)) + 4} textAnchor="end" className="figures fill-ink-3 text-note">
            {tickLabel(y, tick)}
          </text>
        </g>
      ))}
      <text x={plot.x + plot.w} y={height - 6} textAnchor="end" className="fill-ink-2 text-note">
        {METRIC_INFO[x].label} →
      </text>
      <text x={12} y={plot.y + plot.h / 2} textAnchor="middle" transform={`rotate(-90 12 ${plot.y + plot.h / 2})`} className="fill-ink-2 text-note">
        {METRIC_INFO[y].label} →
      </text>
      {medians.x !== null && across.at(medians.x) >= 0 && across.at(medians.x) <= 1 && (
        <g>
          <line x1={px(across.at(medians.x))} x2={px(across.at(medians.x))} y1={plot.y} y2={plot.y + plot.h} strokeDasharray="3 3" className="stroke-ink-3" />
          <text x={px(across.at(medians.x)) + 4} y={plot.y + 10} className="figures fill-ink-2 text-note">
            Median {METRIC_INFO[x].format(medians.x)}
          </text>
        </g>
      )}
      {medians.y !== null && up.at(medians.y) >= 0 && up.at(medians.y) <= 1 && (
        <g>
          <line x1={plot.x} x2={plot.x + plot.w} y1={py(up.at(medians.y))} y2={py(up.at(medians.y))} strokeDasharray="3 3" className="stroke-ink-3" />
          <text x={Math.min(width - 4, plot.x + plot.w) - 4} y={py(up.at(medians.y)) - 5} textAnchor="end" className="figures fill-ink-2 text-note">
            Median {METRIC_INFO[y].format(medians.y)}
          </text>
        </g>
      )}
    </svg>
  );
}

// ── The legend and the controls above the field ─────────────────────────────

function Legend({ metric, scale, count }: { metric: ColourMetric; scale: ColourScale | null; count: number }) {
  if (!scale) return null;
  const info = COLOUR_INFO[metric];
  const steps: Step[] = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-note text-ink-2">
      <span>{info.low}</span>
      <span className="flex overflow-hidden rounded-control" aria-hidden>
        {steps.map((step) => (
          <span key={step} className="field-swatch" style={{ background: step === 0 ? "var(--map-mid)" : `var(--map-${step < 0 ? "lo" : "hi"}-${Math.abs(step)})` }} />
        ))}
      </span>
      <span>{info.high}</span>
      <span className="text-ink-3">
        · centred on the median of the {count.toLocaleString("en-US")}, {METRIC_INFO[metric].format(scale.centre)}
      </span>
    </div>
  );
}

function Controls({ mode, query, onQuery, zoomed }: { mode: Mode; query: ScreenQuery; onQuery: (change: Partial<ScreenQuery>) => void; zoomed: string | null }) {
  const metricSelect = (label: string, value: Metric, onChange: (metric: Metric) => void, options: readonly Metric[] = METRICS) => (
    <label className="flex items-center gap-2 text-ink-2">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as Metric)} className={`${FIELD} font-semibold`}>
        {options.map((metric) => (
          <option key={metric} value={metric}>
            {COLOUR_METRICS.includes(metric as ColourMetric) && mode !== "chart" ? COLOUR_INFO[metric as ColourMetric].label : METRIC_INFO[metric].label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {mode === "chart" ? (
        <>
          {metricSelect("Up", query.y, (y) => onQuery({ y }))}
          {metricSelect("Across", query.x, (x) => onQuery({ x }))}
          {metricSelect("Colour", query.colour, (colour) => onQuery({ colour: colour as ColourMetric }), COLOUR_METRICS)}
        </>
      ) : (
        <>
          {metricSelect(mode === "spread" ? "Along" : "Colour", query.colour, (colour) => onQuery({ colour: colour as ColourMetric }), COLOUR_METRICS)}
          <Segmented
            label="Size each company by"
            value={query.size}
            onChange={(size) => onQuery({ size })}
            options={[
              { value: "cap", label: "Sized by market value" },
              { value: "equal", label: "All one size" },
            ]}
          />
        </>
      )}
      {zoomed && (
        <button type="button" onClick={() => onQuery({ sectors: [], industry: null })} className="inline-flex h-7 items-center gap-1.5 rounded-control border border-field-border bg-paper px-2.5 font-semibold text-ink hover:bg-panel-strong">
          <ArrowLeft aria-hidden size={14} strokeWidth={2} />
          Every sector
        </button>
      )}
    </div>
  );
}

// ── The field ───────────────────────────────────────────────────────────────

/**
 * Every company as a tile, arranged as a map by sector, a spread along one figure, or a chart of two. The tiles are the
 * same elements in every arrangement, so changing the view, a filter or the sector glides each to its new place.
 */
export function ScreenField({
  universe,
  rows,
  mode,
  query,
  onQuery,
}: {
  /** Every company that could be shown, so a tile filtered out can leave, and come back, in place. */
  universe: readonly ScreenRow[];
  /** The companies the filters leave. */
  rows: readonly ScreenRow[];
  mode: Mode;
  query: ScreenQuery;
  onQuery: (change: Partial<ScreenQuery>) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1360);
  // Still until measured, and while the window is resized: tiles jump to their places rather than chase the edge.
  const [still, setStill] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  const [touched, setTouched] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let timer: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      setStill(true);
      setWidth(Math.max(280, Math.round(entry!.contentRect.width)));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setStill(false), 160);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onPreview = (event: Event): void => setPreview((event as CustomEvent<string | null>).detail ?? null);
    window.addEventListener(PREVIEW_EVENT, onPreview);
    return () => window.removeEventListener(PREVIEW_EVENT, onPreview);
  }, []);

  const layout = useMemo(() => arrange(mode, rows, width, query), [mode, rows, width, query]);
  const scale = useMemo(() => colourScale(rows.map((row) => row[query.colour])), [rows, query.colour]);
  const shown = useMemo(() => new Set(rows.map((row) => row.ticker)), [rows]);
  const centre: Box = { x: width / 2, y: layout.height / 2, w: 0, h: 0 };

  // A company the search is on is brought into view, where the map has it.
  useEffect(() => {
    if (!preview || !frame.current) return;
    const tile = frame.current.querySelector<HTMLElement>(`[data-ticker="${CSS.escape(preview)}"]`);
    if (!tile || tile.dataset.hidden !== undefined) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    tile.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [preview]);

  const touch = touched !== null;
  const activeTicker = touched ?? hovered ?? (preview && layout.tiles.has(preview) ? preview : null);
  const activeRow = activeTicker ? rows.find((row) => row.ticker === activeTicker) : undefined;
  const activePlace = activeTicker ? layout.tiles.get(activeTicker) : undefined;
  const zoomed = query.sectors.length === 1 && mode === "map" ? query.sectors[0]! : null;

  const onTap = (ticker: string): boolean => {
    if (window.matchMedia("(hover: hover)").matches) return false;
    if (touched === ticker) return false;
    setTouched(ticker);
    return true;
  };

  const notes: string[] = [];
  const placedCount = [...layout.tiles.keys()].filter((ticker) => shown.has(ticker)).length;
  if (mode === "map" && placedCount < rows.length) notes.push(`${rows.length - placedCount} without a market value are not on the map; size them all as one to show them`);
  if (layout.spread) {
    if (layout.spread.missing > 0) notes.push(`${layout.spread.missing} with no figure for ${COLOUR_INFO[query.colour].label}`);
    if (layout.spread.crowded > 0) notes.push(`${layout.spread.crowded} with no room in the crowd`);
  }
  if (layout.chart) {
    if (layout.chart.beyond.length > 0)
      notes.push(
        `${layout.chart.beyond.length} beyond its axes (${layout.chart.beyond
          .slice(0, 8)
          .map((row) => row.ticker)
          .join(", ")}${layout.chart.beyond.length > 8 ? " and more" : ""})`,
      );
    if (layout.chart.missing > 0) notes.push(`${layout.chart.missing} without both figures`);
  }

  const description =
    mode === "map"
      ? `A map of ${rows.length} companies by sector, each sized by ${query.size === "equal" ? "nothing: all one size" : "market value"} and coloured by ${COLOUR_INFO[query.colour].label}.`
      : mode === "spread"
        ? `${rows.length} companies placed along ${COLOUR_INFO[query.colour].label}.`
        : `${METRIC_INFO[query.y].label} against ${METRIC_INFO[query.x].label}.`;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <Controls mode={mode} query={query} onQuery={onQuery} zoomed={zoomed} />
        <Legend metric={query.colour} scale={scale} count={rows.filter((row) => row[query.colour] !== null).length} />
      </div>
      <div
        ref={frame}
        role="img"
        aria-label={`${description} Every figure is in the table view.`}
        className="field"
        data-still={still || undefined}
        style={{ height: layout.height }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setTouched(null);
        }}
        onPointerLeave={() => setHovered(null)}
      >
        {mode === "spread" && layout.spread && <SpreadAxis key={`spread-${query.colour}`} spread={layout.spread} metric={query.colour} centre={scale?.centre ?? null} />}
        {mode === "chart" && layout.chart && <ChartAxes key={`chart-${query.x}-${query.y}`} chart={layout.chart} x={query.x} y={query.y} width={width} height={layout.height} />}
        {universe.map((row) => {
          const placed = shown.has(row.ticker) ? (layout.tiles.get(row.ticker) ?? null) : null;
          return (
            <Tile
              key={row.ticker}
              row={row}
              placed={placed}
              centre={centre}
              step={scale ? scale.step(row[query.colour]) : null}
              metric={query.colour}
              active={row.ticker === activeTicker}
              picked={query.compare.includes(row.ticker)}
              onHover={setHovered}
              onTap={onTap}
            />
          );
        })}
        {mode === "map" &&
          layout.labels.map((label) => {
            const only = query.sectors.length === 1 && query.sectors[0] === slug(label.name);
            return (
              <button
                key={label.name}
                type="button"
                className="field-label"
                style={{ transform: `translate(${label.box.x}px, ${label.box.y}px)`, width: label.box.w, height: label.box.h }}
                onClick={() => onQuery(only ? { sectors: [], industry: null } : { sectors: [slug(label.name)], industry: null })}
                title={only ? "Back to every sector" : `Zoom into ${label.name}`}
              >
                <strong>{label.name}</strong>
                <span className="figures text-ink-3">
                  {label.count}
                  {label.median !== null && ` · median ${METRIC_INFO[query.colour].format(label.median)}`}
                </span>
              </button>
            );
          })}
        {rows.length === 0 && <p className="absolute inset-0 grid place-items-center text-ink-2">No company matches these filters.</p>}
        {activeRow && activePlace && <Card row={activeRow} box={activePlace.box} width={width} height={layout.height} touch={touch} />}
      </div>
      {notes.length > 0 && (
        <p className="mt-2 max-w-[92ch] text-note text-ink-2 [text-wrap:pretty]">
          <span className="font-semibold text-ink">Not shown:</span> {notes.join("; ")}. The table lists them all.
        </p>
      )}
    </div>
  );
}
