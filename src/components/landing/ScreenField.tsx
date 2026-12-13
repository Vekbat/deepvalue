"use client";

import { ArrowLeft, ChevronRight, Pin, PinOff, X } from "lucide-react";
import Link from "next/link";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Segmented } from "@/components/ui/Segmented";
import { arrange, clamp, type Layout, type Mode, type Placed } from "./arrange";
import { tickerStyle } from "./tickerFit";
import { MarketDetail } from "./MarketDetail";
import { gapScale, metricScale, nearestTowards, quantile, type Box, type ColourScale, type Direction, type Step } from "./field";
import { clearFilters, COLOUR_METRICS, COMPARE_LIMIT, defaultCompany, median, METRIC_INFO, METRICS, missingReason, slug, type ColourMetric, type Metric, type ScreenQuery, type ScreenRow } from "./screen";

const FIELD = "h-7 rounded-control border border-field-border bg-paper px-2 text-ink";
const TEXT_BUTTON = "inline-flex h-7 items-center gap-1.5 rounded-control border border-field-border bg-paper px-2.5 font-semibold text-ink hover:bg-panel-strong";
/** The search on the page names the company it is on, so the map can show it before it is opened. */
export const PREVIEW_EVENT = "company-preview";
/** What the search sends: the company it is on, and whether the reader moved to it on purpose, so the page may scroll. */
export type PreviewDetail = { ticker: string | null; reveal: boolean };

/** How long a move takes, and how far behind the first tile the last one sets off: the tiles sweep across in a wave. */
const MOVE_MS = 480;
const WAVE_MS = 140;
/** How long the card waits after the pointer leaves a tile, so crossing a gutter to the next does not blink it. */
const LINGER_MS = 120;

// ── The colour scale's words ────────────────────────────────────────────────

export const COLOUR_INFO: Record<ColourMetric, { label: string; low: string; high: string; top: string; bottom: string }> = {
  gap: {
    label: "Model vs. Price",
    low: "Downside",
    high: "Upside",
    top: "Highest Model vs. Price",
    bottom: "Lowest Model vs. Price",
  },
  growth: {
    label: "Revenue growth",
    low: "Slower growth",
    high: "faster",
    top: "Growing fastest",
    bottom: "Slowest",
  },
  margin: {
    label: "EBITDA margin",
    low: "Lower margin",
    high: "higher",
    top: "Highest margin",
    bottom: "Lowest",
  },
  evEbitda: {
    label: "EV / EBITDA",
    low: "Higher multiple",
    high: "Lower multiple",
    top: "Highest multiple",
    bottom: "Lowest",
  },
  priceEarnings: {
    label: "P / E",
    low: "Higher multiple",
    high: "Lower multiple",
    top: "Highest multiple",
    bottom: "Lowest",
  },
  priceToBook: {
    label: "P / B",
    low: "Higher multiple",
    high: "Lower multiple",
    top: "Highest P / B",
    bottom: "Lowest",
  },
  netDebtToEbitda: {
    label: "Net Debt / EBITDA",
    low: "Higher leverage",
    high: "Lower leverage",
    top: "Highest leverage",
    bottom: "Lowest leverage",
  },
  offHigh: {
    label: "From 52W high",
    low: "Further below",
    high: "Closer to high",
    top: "Closest to 52W high",
    bottom: "Furthest below",
  },
  dividendYield: {
    label: "Dividend yield",
    low: "Lower yield",
    high: "higher",
    top: "Highest yield",
    bottom: "Lowest",
  },
  returnOnEquity: {
    label: "Return on equity",
    low: "Lower return",
    high: "higher",
    top: "Highest return on equity",
    bottom: "Lowest",
  },
};

/** A colour figure's name inside a sentence: "value against the price", "revenue growth"; an abbreviation keeps its capitals. */
export const inSentence = (metric: ColourMetric): string => {
  const label = COLOUR_INFO[metric].label;
  return /^[A-Z][a-z]/.test(label) ? `${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;
};

const STEPS: Step[] = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
const stepColour = (step: Step): string => (step === 0 ? "var(--map-mid)" : `var(--map-${step < 0 ? "lo" : "hi"}-${Math.abs(step)})`);

// ── One company's tile ──────────────────────────────────────────────────────

const Tile = memo(function Tile({
  row,
  placed,
  step,
  metric,
  active,
  picked,
  pinned,
  dim,
  tapped,
  focusable,
  delay,
  onHover,
  onTap,
  onFocusTile,
}: {
  row: ScreenRow;
  placed: Placed | null;
  step: Step | null;
  metric: ColourMetric;
  active: boolean;
  picked: boolean;
  pinned: boolean;
  dim: boolean;
  /** Its card is open from a tap, so the next tap opens the company. */
  tapped: boolean;
  focusable: boolean;
  delay: number;
  onHover: (ticker: string | null) => void;
  onTap: (ticker: string) => void;
  onFocusTile: (ticker: string | null) => void;
}) {
  // A tile leaving fades where it was; one coming back appears where it lands, rather than flying in from elsewhere.
  const [kept, setKept] = useState({
    placed,
    box: placed?.box ?? null,
    entering: false,
  });
  if (kept.placed !== placed)
    setKept({
      placed,
      box: placed?.box ?? kept.box,
      entering: placed !== null && kept.placed === null,
    });
  const entering = kept.entering && kept.placed === placed;
  const box = placed?.box ?? kept.box ?? { x: 0, y: 0, w: 0, h: 0 };
  const { w, h } = box;
  const least = Math.min(w, h);
  const value = row[metric];
  const metricLabel = metric === "priceEarnings" && row.kind === "reit" ? "P / FFO" : COLOUR_INFO[metric].label;
  let content: ReactNode = null;
  if (placed?.round) {
    if (least >= 18) content = <CompanyLogo ticker={row.ticker} name={row.name} className="" />;
  } else {
    const style = tickerStyle(row.ticker, box);
    if (style) {
      const figure = value === null ? "—" : METRIC_INFO[metric].format(value);
      const figureSize = clamp(style.fontSize * 0.65, 11, 17);
      const showFigure = w >= Math.max(52, figureSize * figure.length * 0.6 + 8) && h >= Math.max(36, (style.fontSize + figureSize) * 1.2 + 5);
      content = (
        <>
          <b style={style}>{row.ticker}</b>
          {showFigure && <small style={{ fontSize: figureSize }}>{figure}</small>}
        </>
      );
    }
  }
  const hidden = placed === null;
  return (
    <Link
      href={`/company/${row.ticker}`}
      prefetch={false}
      tabIndex={focusable && !hidden ? 0 : -1}
      aria-hidden={hidden || undefined}
      aria-label={`${row.name}, ${row.ticker}: ${metricLabel} ${value === null ? "not available" : METRIC_INFO[metric].format(value)}${row.state === "review" ? ", under review" : ""}`}
      className="field-tile"
      data-ticker={row.ticker}
      data-roomy={w >= 56 && h >= 40 || undefined}
      data-review={row.state === "review" || undefined}
      data-shape={placed?.round ? "round" : "box"}
      data-step={step === null ? "none" : step}
      data-hidden={hidden ? "" : undefined}
      data-entering={entering ? "" : undefined}
      data-active={active || undefined}
      data-picked={picked || undefined}
      data-pinned={pinned || undefined}
      data-dim={dim || undefined}
      style={{
        transform: `translate(${box.x}px, ${box.y}px)`,
        width: w,
        height: h,
        ["--d" as string]: `${hidden ? 0 : delay}ms`,
      }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover(row.ticker);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onHover(null);
      }}
      onFocus={() => onFocusTile(row.ticker)}
      onBlur={() => onFocusTile(null)}
      onClick={(event) => {
        // Hold the selected company while the pointer crosses other tiles to reach its actions.
        if (event.detail === 0 || tapped || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (placed?.round && window.matchMedia("(hover: hover)").matches) return;
        event.preventDefault();
        onTap(row.ticker);
      }}
    >
      {content}
    </Link>
  );
});

// ── The card for the company under the pointer ──────────────────────────────

function Card({
  row,
  box,
  width,
  height,
  touch,
  picked,
  full,
  pinned,
  colour,
  onCompare,
  onPin,
  onKeep,
}: {
  row: ScreenRow;
  /** The figure the field is coloured by: the card always shows it. */
  colour: ColourMetric;
  box: Box;
  width: number;
  height: number;
  touch: boolean;
  picked: boolean;
  full: boolean;
  pinned: boolean;
  onCompare: () => void;
  onPin: () => void;
  onKeep: (keep: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState(250);
  useLayoutEffect(() => {
    if (ref.current) setCardHeight(ref.current.offsetHeight);
  }, [row.ticker, row.note]);
  const cardWidth = Math.min(256, width);
  // Beside the tile where there is room; on a narrow field, under it, or over it where it sits near the foot.
  let left: number;
  let top: number;
  if (box.x + box.w + 10 + cardWidth <= width) [left, top] = [box.x + box.w + 10, clamp(box.y, 0, Math.max(0, height - cardHeight))];
  else if (box.x - cardWidth - 10 >= 0) [left, top] = [box.x - cardWidth - 10, clamp(box.y, 0, Math.max(0, height - cardHeight))];
  else {
    left = clamp(box.x, 0, Math.max(0, width - cardWidth));
    top = box.y + box.h + 8 + cardHeight <= height || box.y - cardHeight - 8 < 0 ? box.y + box.h + 8 : box.y - cardHeight - 8;
  }
  // An operating company's card leads with its trading figures; a bank's, insurer's, REIT's or holding company's with
  // book and yield, the measures its kind is read on, and it has no EBITDA lines.
  const operating = row.kind === "operating";
  const lines: { label: string; metric: Metric; form: string }[] = [
    { label: "Share price", metric: "price", form: "text-sourced" },
    { label: "Model value", metric: "value", form: "" },
    { label: "Model vs. Price", metric: "gap", form: "" },
    ...(operating
      ? [
          { label: "EV / EBITDA", metric: "evEbitda" as const, form: "italic" },
          { label: "P / E", metric: "priceEarnings" as const, form: "italic" },
          { label: "Revenue growth", metric: "growth" as const, form: "italic" },
          { label: "EBITDA margin", metric: "margin" as const, form: "italic" },
        ]
      : [
          { label: row.kind === "reit" ? "P / FFO" : "P / E", metric: "priceEarnings" as const, form: "italic" },
          { label: "P / B", metric: "priceToBook" as const, form: "italic" },
          { label: "Dividend yield", metric: "dividendYield" as const, form: "italic" },
          { label: "Return on equity", metric: "returnOnEquity" as const, form: "italic" },
        ]),
  ];
  if (!lines.some((line) => line.metric === colour)) lines.push({ label: COLOUR_INFO[colour].label, metric: colour, form: "italic" });
  return (
    <div
      ref={ref}
      className="field-card"
      style={{ left, top, width: cardWidth }}
      onPointerEnter={(event) => event.pointerType === "mouse" && onKeep(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && onKeep(false)}
    >
      <Link href={`/company/${row.ticker}`} className="flex items-center gap-2.5 hover:underline">
        <CompanyLogo ticker={row.ticker} name={row.name} className="size-8" />
        <span className="min-w-0">
          <span className="block truncate text-[0.9375rem] font-semibold">{row.name}</span>
          <span className="block truncate text-note text-ink-3">
            {row.ticker} · {row.group ?? row.sector}
          </span>
        </span>
      </Link>
      {(row.note || row.state === "review") && (
        <p className="mt-2 text-note text-ink-2">
          {row.state === "review" && <b className="text-warning">Under review </b>}
          {row.note !== "Default figures under review" && row.note}
        </p>
      )}
      <dl className="figures mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
        {row.method && (
          <div className="contents">
            <dt className="text-ink-2">Valued by</dt>
            <dd className="text-right font-semibold [font-stretch:100%]">{row.method}</dd>
          </div>
        )}
        {lines.map(({ label, metric, form }) => {
          const missing = row[metric] === null ? missingReason(row, metric) : null;
          return (
            <div key={metric} className="contents">
              <dt className="text-ink-2">{label}</dt>
              <dd className={`text-right font-semibold ${missing ? "text-ink-3" : form}`} title={missing ?? undefined}>
                {METRIC_INFO[metric].format(row[metric])}
                {missing && <span className="sr-only">: {missing}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-rule pt-2.5 text-note">
        <Link href={`/company/${row.ticker}`} className="mr-auto font-semibold text-claret underline underline-offset-2 hover:no-underline">
          {touch ? "Open its valuation" : "Open"}
        </Link>
        {row.state !== "closed" && (
          <button
            type="button"
            aria-pressed={picked}
            disabled={!picked && full}
            onClick={onCompare}
            className="field-card-action"
            title={!picked && full ? `Up to ${COMPARE_LIMIT} side by side` : undefined}
          >
            {picked ? "Comparing" : "Compare"}
          </button>
        )}
        <button type="button" aria-pressed={pinned} onClick={onPin} className="field-card-action" title="Keep it marked as the view changes">
          {pinned ? <PinOff aria-hidden size={12} strokeWidth={2} /> : <Pin aria-hidden size={12} strokeWidth={2} />}
          {pinned ? "Unfollow" : "Follow"}
        </button>
      </div>
    </div>
  );
}

// ── Axes ─────────────────────────────────────────────────────────────────────

const tickLabel = (metric: Metric, value: number): string =>
  metric === "marketCap" ? `$${value >= 1e12 ? `${value / 1e12}tn` : `${value / 1e9}bn`}` : METRIC_INFO[metric].format(value).replace(/\.0(?=[x%])/, "");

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
          {vertical ? (
            <text x={plot.x + 4} y={along(zero) - 5} className="field-halo text-note fill-ink-2">
              Model = price
            </text>
          ) : (
            <text x={along(zero) + 5} y={plot.y + 4} className="field-halo text-note fill-ink-2">
              Model = price
            </text>
          )}
        </g>
      )}
      {middle !== null && middle >= 0 && middle <= 1 && centre !== null && (
        <g>
          {line(middle, "stroke-ink-3", true)}
          {vertical ? (
            <text x={plot.x + plot.w} y={along(middle) - 5} textAnchor="end" className="field-halo figures text-note font-semibold fill-ink-2">
              Median {METRIC_INFO[metric].format(centre)}
            </text>
          ) : (
            <text x={along(middle) + 5} y={plot.y - 12} className="field-halo figures text-note font-semibold fill-ink-2">
              Median {METRIC_INFO[metric].format(centre)}
            </text>
          )}
        </g>
      )}
    </svg>
  );
}

function ChartAxes({ chart, x, y, width, height }: { chart: NonNullable<Layout["chart"]>; x: Metric; y: Metric; width: number; height: number }) {
  const { across, up, plot, medians, names, quarters } = chart;
  const px = (t: number): number => plot.x + t * plot.w;
  const py = (t: number): number => plot.y + (1 - t) * plot.h;
  const [xs, ys] = [METRIC_INFO[x].short, METRIC_INFO[y].short];
  const medianOnRight = medians.x !== null && across.at(medians.x) > 0.65;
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
        {width < 640 ? xs : METRIC_INFO[x].label} →
      </text>
      <text x={12} y={plot.y + plot.h / 2} textAnchor="middle" transform={`rotate(-90 12 ${plot.y + plot.h / 2})`} className="fill-ink-2 text-note">
        {width < 640 ? ys : METRIC_INFO[y].label} →
      </text>
      {medians.x !== null && across.at(medians.x) >= 0 && across.at(medians.x) <= 1 && (
        <g>
          <line x1={px(across.at(medians.x))} x2={px(across.at(medians.x))} y1={plot.y} y2={plot.y + plot.h} strokeDasharray="3 3" className="stroke-ink-3" />
          {width >= 640 && (
            <text x={px(across.at(medians.x)) + (medianOnRight ? -4 : 4)} textAnchor={medianOnRight ? "end" : "start"} y={plot.y + plot.h - 6} className="field-halo figures fill-ink-2 text-note">
              Median {METRIC_INFO[x].format(medians.x)}
            </text>
          )}
        </g>
      )}
      {medians.y !== null && up.at(medians.y) >= 0 && up.at(medians.y) <= 1 && (
        <g>
          <line x1={plot.x} x2={plot.x + plot.w} y1={py(up.at(medians.y))} y2={py(up.at(medians.y))} strokeDasharray="3 3" className="stroke-ink-3" />
          {width >= 640 && (
            <text x={plot.x + plot.w - 4} y={py(up.at(medians.y)) - 5} textAnchor="end" className="field-halo figures fill-ink-2 text-note">
              Median {METRIC_INFO[y].format(medians.y)}
            </text>
          )}
        </g>
      )}
      {quarters && width >= 640 && (
        <g className="figures text-note fill-ink-3">
          <text x={plot.x + 6} y={plot.y + 13} className="field-halo">
            {quarters.upperLeft} higher {ys} only
          </text>
          <text x={plot.x + plot.w - 6} y={plot.y + 13} textAnchor="end" className="field-halo">
            {quarters.upperRight} above both medians
          </text>
          <text x={plot.x + 6} y={plot.y + plot.h - 22} className="field-halo">
            {quarters.lowerLeft} at or below both
          </text>
          <text x={plot.x + plot.w - 6} y={plot.y + plot.h - 22} textAnchor="end" className="field-halo">
            {quarters.lowerRight} higher {xs} only
          </text>
        </g>
      )}
      {names.map((name) => (
        <text key={name.key} x={name.x} y={name.y} textAnchor={name.anchor} className="field-halo figures text-note font-semibold fill-ink">
          {name.text}
        </text>
      ))}
    </svg>
  );
}

// ── The legend: the scale, how many sit at each step, and a step picked out ──

function rangeWords(metric: ColourMetric, scale: ColourScale, step: Step): string {
  const [low, high] = scale.range(step);
  const format = METRIC_INFO[metric].format;
  if (low === null) return `≤ ${format(high)}`;
  if (high === null) return `≥ ${format(low)}`;
  if (step === 0) return `> ${format(low)} to < ${format(high)}`;
  return high <= scale.centre ? `> ${format(low)} to ≤ ${format(high)}` : `≥ ${format(low)} to < ${format(high)}`;
}

function Legend({
  metric,
  scale,
  counts,
  count,
  isolate,
  locked,
  onIsolate,
  onLock,
}: {
  metric: ColourMetric;
  scale: ColourScale | null;
  counts: Map<Step, number>;
  count: number;
  isolate: Step | null;
  locked: Step | null;
  onIsolate: (step: Step | null) => void;
  onLock: (step: Step | null) => void;
}) {
  if (!scale) return null;
  const info = COLOUR_INFO[metric];
  const most = Math.max(1, ...counts.values());
  return (
    // The line under the scale changes as a step is picked out; it keeps one width, so the steps never move under the pointer.
    <div className="market-legend text-note text-ink-2">
      <div className="market-scale">
        <span className="pb-px max-[40rem]:text-right">{info.low}</span>
        <span role="group" aria-label={`${info.label}: pick a step to light up its companies`} className="field-legend" onPointerLeave={() => onIsolate(locked)}>
          {STEPS.map((step) => {
            const n = counts.get(step) ?? 0;
            const words = `${rangeWords(metric, scale, step)}: ${n} ${n === 1 ? "company" : "companies"}`;
            return (
              <button
                key={step}
                type="button"
                aria-pressed={locked === step}
                aria-label={words}
                title={words}
                className="field-legend-step"
                data-on={isolate === step || undefined}
                onPointerEnter={() => onIsolate(step)}
                onFocus={() => onIsolate(step)}
                onBlur={() => onIsolate(locked)}
                onClick={() => onLock(locked === step ? null : step)}
              >
                <span
                  className="field-legend-bar"
                  style={{
                    height: `${Math.max(n > 0 ? 2 : 0, Math.round((n / most) * 16))}px`,
                  }}
                />
                <span className="field-swatch" style={{ background: stepColour(step) }} />
              </button>
            );
          })}
        </span>
        <span className="pb-px">{info.high}</span>
      </div>
      <p className="text-ink-3" aria-live="polite">
        {isolate !== null ? (
          <>
            <span className="font-semibold text-ink-2">{rangeWords(metric, scale, isolate)}</span>, {counts.get(isolate) ?? 0} of {count}
            {locked !== null && (
              <button type="button" onClick={() => onLock(null)} className="ml-1.5 font-semibold text-claret underline underline-offset-2 hover:no-underline">
                Show all
              </button>
            )}
          </>
        ) : (
          <span>
            {scale === gapScale ? "0% at market price · outer bands at ±50%" : `Median of ${count.toLocaleString("en-US")} · ${METRIC_INFO[metric].format(scale.centre)}`}
          </span>
        )}
      </p>
    </div>
  );
}

// ── The controls above the field ────────────────────────────────────────────

function Controls({
  mode,
  query,
  onQuery,
  zoomed,
  pinned,
  onUnpin,
}: {
  mode: Mode;
  query: ScreenQuery;
  onQuery: (change: Partial<ScreenQuery>) => void;
  zoomed: string | null;
  pinned: ReactNode;
  onUnpin: () => void;
}) {
  const metricSelect = (label: string, value: Metric, onChange: (metric: Metric) => void, options: readonly Metric[] = METRICS) => (
    <label className="flex items-center gap-2 text-ink-2">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as Metric)} className={`${FIELD} font-semibold`}>
        {options.map((metric) => (
          <option key={metric} value={metric} title={METRIC_INFO[metric].label}>
            {METRIC_INFO[metric].short}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="market-plot-controls">
      {mode === "chart" ? (
        <>
          {metricSelect("Up", query.y, (y) => onQuery({ y }))}
          {metricSelect("Across", query.x, (x) => onQuery({ x }))}
          {metricSelect("Color", query.colour, (colour) => onQuery({ colour: colour as ColourMetric }), COLOUR_METRICS)}
        </>
      ) : mode === "spread" && (
        <>
          {metricSelect("Along", query.colour, (colour) => onQuery({ colour: colour as ColourMetric }), COLOUR_METRICS)}
          <Segmented
            label="Size each company by"
            value={query.size === "fit" ? "cap" : query.size}
            onChange={(size) => onQuery({ size })}
            options={[
              { value: "cap", label: "Market Cap" },
              { value: "equal", label: "Equal" },
            ]}
          />
        </>
      )}
      {zoomed && (
        <button type="button" onClick={() => onQuery({ sectors: [], industry: null })} className={TEXT_BUTTON}>
          <ArrowLeft aria-hidden size={14} strokeWidth={2} />
          Every sector
        </button>
      )}
      {pinned && (
        <span className="field-follow">
          <Pin aria-hidden size={12} strokeWidth={2} className="shrink-0 text-ink-2" />
          <span className="min-w-0 truncate">{pinned}</span>
          <button
            type="button"
            onClick={onUnpin}
            aria-label="Stop following"
            className="grid size-5 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-panel-strong hover:text-ink"
          >
            <X aria-hidden size={12} strokeWidth={2} />
          </button>
        </span>
      )}
    </div>
  );
}

// ── Above the zoomed map: the sector's spread in one line ───────────────────

function Breadth({ name, rows, metric, scale }: { name: string; rows: readonly ScreenRow[]; metric: ColourMetric; scale: ColourScale | null }) {
  const values = rows
    .map((row) => row[metric])
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  if (values.length < 4 || !scale) return null;
  const format = METRIC_INFO[metric].format;
  const [q1, mid, q3] = [quantile(values, 0.25), median(values)!, quantile(values, 0.75)];
  const [lo, hi] = [values[0]!, values[values.length - 1]!];
  // The bar runs over the scale's own reach either side of the median, so a sector's bar reads against the colours.
  const [from, to] = [scale.centre - scale.below * 1.25, scale.centre + scale.above * 1.25];
  const at = (value: number): number => clamp((value - from) / (to - from), 0, 1) * 160;
  const withValue = rows.filter((row) => row.gap !== null);
  const aboveCount = withValue.filter((row) => row.gap! > 0).length;
  return (
    <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-note text-ink-2">
      <span className="font-semibold text-ink">{name}</span>
      <svg width="160" height="12" className="shrink-0" aria-hidden>
        <line x1={0} x2={160} y1={6} y2={6} className="stroke-rule" />
        <line x1={at(lo)} x2={at(hi)} y1={6} y2={6} className="stroke-ink-3" />
        <rect x={at(q1)} y={2} width={Math.max(2, at(q3) - at(q1))} height={8} rx={1} className="fill-panel-strong stroke-ink-2" />
        <line x1={at(mid)} x2={at(mid)} y1={0} y2={12} className="stroke-ink" strokeWidth={2} />
      </svg>
      <span className="figures">
        Median {format(mid)} · Middle half {format(q1)} to {format(q3)}
      </span>
      {withValue.length > 0 && (
        <span className="figures">
          · {aboveCount} of {withValue.length} below model value
          {withValue.length < rows.length ? ` (${rows.length - withValue.length} without one)` : ""}
        </span>
      )}
    </p>
  );
}

// ── Under the field: the companies at either end ────────────────────────────

function Extremes({
  rows,
  metric,
  onLight,
  onFollow,
}: {
  rows: readonly ScreenRow[];
  metric: ColourMetric;
  onLight: (ticker: string | null) => void;
  onFollow: (ticker: string) => void;
}) {
  const ranked = rows.filter((row) => row[metric] !== null).sort((a, b) => b[metric]! - a[metric]!);
  if (ranked.length < 8) return null;
  const info = COLOUR_INFO[metric];
  const ends: [string, ScreenRow[]][] = [
    [info.top, ranked.slice(0, 3)],
    [info.bottom, ranked.slice(-3).reverse()],
  ];
  return (
    <div className="field-extremes">
      {ends.map(([label, list]) => (
        <div key={label} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="text-ink-2">{label}</span>
          {list.map((row) => (
            <button
              key={row.ticker}
              type="button"
              className="field-extreme"
              data-review={row.state === "review" || undefined}
              onPointerEnter={() => onLight(row.ticker)}
              onPointerLeave={() => onLight(null)}
              onFocus={() => onLight(row.ticker)}
              onBlur={() => onLight(null)}
              onClick={() => onFollow(row.ticker)}
              title={`Follow ${row.name}${row.state === "review" ? " · Under review" : ""}`}
            >
              <CompanyLogo ticker={row.ticker} name={row.name} className="size-4" />
              {row.state === "review" && <span className="review-key"><span className="sr-only">Under review</span></span>}
              <span className="font-semibold text-ink">{row.ticker}</span>
              <span className="figures">{METRIC_INFO[metric].format(row[metric])}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

// ── The field ───────────────────────────────────────────────────────────────

const KEYS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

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
  spotlight = null,
  empty = "No company matches these filters.",
}: {
  /** Every company that could be shown, so a tile filtered out can leave, and come back, in place. */
  universe: readonly ScreenRow[];
  /** The companies the filters leave. */
  rows: readonly ScreenRow[];
  mode: Mode;
  query: ScreenQuery;
  onQuery: (change: Partial<ScreenQuery>) => void;
  /** Companies to light up while the rest stand back, such as those a ready-made screen would keep. */
  spotlight?: ReadonlySet<string> | null;
  /** What the field says when no company is left, in words. */
  empty?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const hintId = useId();
  // Unknown until measured: nothing is placed before the field knows its width, so nothing first lands in the wrong place.
  const [coarsePointer, setCoarsePointer] = useState(false);
  const [width, setWidth] = useState<number | null>(null);
  // Still while measuring, and while the window is resized: tiles jump to their places rather than chase the edge.
  const [still, setStill] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  const [touched, setTouched] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [rover, setRover] = useState<string | null>(null);
  const [isolate, setIsolate] = useState<Step | null>(null);
  const [locked, setLocked] = useState<Step | null>(null);
  const linger = useRef<number | undefined>(undefined);
  const keepCard = useRef(false);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const pointer = window.matchMedia("(pointer: coarse)");
    const updatePointer = () => setCoarsePointer(pointer.matches);
    updatePointer();
    pointer.addEventListener("change", updatePointer);
    setWidth(Math.max(280, Math.round(element.clientWidth)));
    let timer = window.setTimeout(() => setStill(false), 60);
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.max(280, Math.round(entry!.contentRect.width));
      setWidth((current) => {
        if (current === next) return current;
        setStill(true);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setStill(false), 160);
        return next;
      });
    });
    observer.observe(element);
    return () => {
      pointer.removeEventListener("change", updatePointer);
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onPreview = (event: Event): void => {
      const detail = (event as CustomEvent<PreviewDetail | string | null>).detail;
      const { ticker, reveal } = typeof detail === "object" && detail !== null ? detail : { ticker: detail, reveal: false };
      setPreview(ticker ?? null);
      if (ticker) setTouched(null);
      // Only a company the reader moved to on purpose is scrolled to; one under the cursor while typing is just lit.
      if (!ticker || !reveal || !frame.current) return;
      const tile = frame.current.querySelector<HTMLElement>(`[data-ticker="${CSS.escape(ticker)}"]`);
      if (!tile || tile.dataset.hidden !== undefined) return;
      tile.scrollIntoView({
        block: "nearest",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    };
    const onEscape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setTouched(null);
      setHovered(null);
    };
    window.addEventListener(PREVIEW_EVENT, onPreview);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener(PREVIEW_EVENT, onPreview);
      window.removeEventListener("keydown", onEscape);
    };
  }, []);

  // A tap's card belongs to the view it was made in: a new view, filter or sector starts without one. A step picked out
  // of the legend means another range once the companies or the figure change, so it is let go too.
  const [tapView, setTapView] = useState({ rows, mode, colour: query.colour });
  if (tapView.rows !== rows || tapView.mode !== mode || tapView.colour !== query.colour) {
    setTapView({ rows, mode, colour: query.colour });
    // Toggling Compare also updates the URL. Keep a lock while the actual cohort is unchanged.
    const changed = rows.length !== tapView.rows.length || rows.some((row, i) => row !== tapView.rows[i]);
    if (changed || tapView.mode !== mode || tapView.colour !== query.colour) setTouched(null);
    if (changed || tapView.colour !== query.colour) {
      setLocked(null);
      setIsolate(null);
    }
  }

  const layout = useMemo(() => (width === null ? null : arrange(mode, rows, width, query, coarsePointer)), [mode, rows, width, query, coarsePointer]);
  const [inspected, setInspected] = useState<string | null>(null);
  const initial = useMemo(() => defaultCompany(rows), [rows]);
  const scale = useMemo(() => metricScale(query.colour, rows.map((row) => row[query.colour])), [rows, query.colour]);
  const spreadMedian = useMemo(() => mode === "spread" ? median(rows.map((row) => row[query.colour])) : null, [mode, rows, query.colour]);
  const shown = useMemo(() => new Set(rows.map((row) => row.ticker)), [rows]);
  const steps = useMemo(() => {
    const counts = new Map<Step, number>();
    if (scale)
      for (const row of rows) {
        const step = scale.step(row[query.colour]);
        if (step !== null) counts.set(step, (counts.get(step) ?? 0) + 1);
      }
    return counts;
  }, [rows, scale, query.colour]);
  const placedHere = (ticker: string | null): ticker is string => ticker !== null && shown.has(ticker) && (layout?.tiles.has(ticker) ?? false);

  // Tiles are kept from the first time a company is shown, so one filtered out can fade where it was and come back.
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const unseen = layout ? [...layout.tiles.keys()].filter((ticker) => shown.has(ticker) && !seen.has(ticker)) : [];
  if (unseen.length > 0) setSeen(new Set([...seen, ...unseen]));

  // The one tile the Tab key reaches: the last one moved to, or the first company shown.
  const first = rows.find((row) => placedHere(row.ticker))?.ticker ?? null;
  const roving = placedHere(rover) ? rover : initial && placedHere(initial.ticker) ? initial.ticker : first;

  const touch = placedHere(touched);
  const activeTicker = (touch ? touched : null) ?? (placedHere(hovered) ? hovered : null) ?? (placedHere(focused) ? focused : null) ?? (placedHere(preview) ? preview : null);
  const activeRow = activeTicker ? rows.find((row) => row.ticker === activeTicker) : undefined;
  const detail = mode === "map"
    ? activeRow ?? rows.find((row) => row.ticker === (pinned ?? inspected)) ?? initial
    : undefined;
  const activePlace = activeTicker ? layout?.tiles.get(activeTicker) : undefined;
  const zoomed = query.sectors.length === 1 && mode === "map" ? query.sectors[0]! : null;
  const pinnedRow = pinned ? universe.find((row) => row.ticker === pinned) : undefined;
  const pinnedPlace = placedHere(pinned) ? layout?.tiles.get(pinned) : undefined;
  const full = query.compare.length >= COMPARE_LIMIT;

  const onHover = useCallback((ticker: string | null) => {
    window.clearTimeout(linger.current);
    if (ticker !== null) { setHovered(ticker); setInspected(ticker); }
    else
      linger.current = window.setTimeout(() => {
        if (!keepCard.current) setHovered(null);
      }, LINGER_MS);
  }, []);
  const onKeep = useCallback(
    (keep: boolean) => {
      keepCard.current = keep;
      if (keep) window.clearTimeout(linger.current);
      else onHover(null);
    },
    [onHover],
  );
  const onTap = useCallback((ticker: string) => {
    setInspected(ticker);
    setTouched(ticker);
  }, []);
  const onFocusTile = useCallback((ticker: string | null) => {
    setFocused(ticker);
    if (ticker) { setRover(ticker); setInspected(ticker); }
  }, []);
  const toggleCompare = (ticker: string): void =>
    onQuery({
      compare: query.compare.includes(ticker) ? query.compare.filter((entry) => entry !== ticker) : [...query.compare, ticker].slice(0, COMPARE_LIMIT),
    });
  const follow = (ticker: string): void => {
    setPinned(ticker);
    const tile = frame.current?.querySelector<HTMLElement>(`[data-ticker="${CSS.escape(ticker)}"]`);
    if (tile && tile.dataset.hidden === undefined)
      tile.scrollIntoView({
        block: "nearest",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
  };

  // Arrow keys move between companies by where they sit; Home and End go to the first and last.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!layout || !(event.target instanceof HTMLElement) || !event.target.classList.contains("field-tile")) return;
    const from = event.target.dataset.ticker;
    if (!from) return;
    if (event.key === " " && mode === "map") {
      event.preventDefault();
      setTouched(touched === from ? null : from);
      return;
    }
    let next: string | null = null;
    const boxes = [...layout.tiles].filter(([ticker]) => shown.has(ticker) && ticker !== from).map(([ticker, placed]) => [ticker, placed.box] as [string, Box]);
    if (event.key in KEYS) next = nearestTowards(layout.tiles.get(from)!.box, KEYS[event.key]!, boxes);
    else if (event.key === "Home") next = first;
    else if (event.key === "End") next = [...rows].reverse().find((row) => placedHere(row.ticker))?.ticker ?? null;
    else return;
    event.preventDefault();
    if (!next) return;
    setTouched(null);
    setHovered(null);
    setRover(next);
    frame.current?.querySelector<HTMLElement>(`[data-ticker="${CSS.escape(next)}"]`)?.focus({ preventScroll: false });
  };

  const notes: string[] = [];
  if (layout) {
    const placedCount = [...layout.tiles.keys()].filter((ticker) => shown.has(ticker)).length;
    if (mode === "map" && placedCount < rows.length) notes.push(`${rows.length - placedCount} without Market Cap are off the map. Choose Equal to include them`);
    if (mode === "map" && layout.raised.length > 0)
      notes.push(
        `${layout.raised.length > 1 ? `${layout.raised.slice(0, -1).join(", ")} and ${layout.raised.at(-1)}` : layout.raised[0]} ${layout.raised.length === 1 ? "is" : "are"} drawn larger than ${layout.raised.length === 1 ? "its" : "their"} share of Market Cap for readability`,
      );
    if (layout.spread) {
      if (layout.spread.missing > 0) notes.push(`${layout.spread.missing} with no figure for ${inSentence(query.colour)}`);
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
  }

  const description =
    mode === "map"
      ? `A map of ${rows.length} companies by ${zoomed ? "sub-industry" : "sector"}, ${query.size === "fit" ? "sized to fit ticker labels" : query.size === "equal" ? "all one size" : "sized by Market Cap"} and colored by ${inSentence(query.colour)}.`
      : mode === "spread"
        ? `${rows.length} companies placed along ${inSentence(query.colour)}.`
        : `${METRIC_INFO[query.y].label} against ${METRIC_INFO[query.x].label}.`;

  // What a followed company shows beside its name: its figure in this view, or why it is not in it.
  let following: ReactNode = null;
  if (pinnedRow) {
    const why = !shown.has(pinnedRow.ticker)
      ? "not in these filters"
      : mode === "chart" && (pinnedRow[query.x] === null || pinnedRow[query.y] === null)
        ? `not on this chart: no ${pinnedRow[query.x] === null ? METRIC_INFO[query.x].short : METRIC_INFO[query.y].short}`
        : mode !== "map" && pinnedRow[query.colour] === null
          ? `not on this spread: no ${METRIC_INFO[query.colour].short}`
          : !pinnedPlace
            ? "not in this view"
            : null;
    const figure =
      mode === "chart"
        ? `${METRIC_INFO[query.x].format(pinnedRow[query.x])}, ${METRIC_INFO[query.y].format(pinnedRow[query.y])}`
        : METRIC_INFO[query.colour].format(pinnedRow[query.colour]);
    following = (
      <>
        Following <span className="font-semibold text-ink">{pinnedRow.name}</span> {why ? <span className="text-ink-3">· {why}</span> : <span className="figures">· {figure}</span>}
      </>
    );
  }

  const dimmed = (ticker: string, step: Step | null): boolean => (isolate !== null && step !== isolate) || (spotlight !== null && !spotlight.has(ticker));
  const legend = (
    <Legend
      metric={query.colour}
      scale={scale}
      counts={steps}
      count={rows.filter((row) => row[query.colour] !== null).length}
      isolate={isolate}
      locked={locked}
      onIsolate={setIsolate}
      onLock={(step) => {
        setLocked(step);
        setIsolate(step);
      }}
    />
  );
  const zoomName = zoomed ? (rows[0]?.sector ?? null) : null;
  const smallChart = width !== null && width < 640 ? layout?.chart : null;
  const quarters = smallChart?.quarters;

  return (
    <div className={detail ? "market-grid" : undefined}>
      <div className="min-w-0">
        <div className="market-field-head">
          {(mode !== "map" || zoomed || following) && (
            <Controls mode={mode} query={query} onQuery={onQuery} zoomed={zoomed} pinned={following} onUnpin={() => setPinned(null)} />
          )}
          {mode === "map" && rows.length > 0 && (
            <span className="market-size-note">
              {query.size === "fit" ? "Fit adjusts area for ticker readability" : query.size === "cap" ? "Area by Market Cap" : "Equal area"}
            </span>
          )}
          {rows.length > 0 && legend}
        </div>
        {zoomName && <Breadth name={zoomName} rows={rows} metric={query.colour} scale={scale} />}
        <div className="relative">
          <div
            ref={frame}
            role="group"
            aria-label={`${description} Every figure is in the table view.`}
            aria-describedby={hintId}
            className="field"
            data-mode={mode}
            data-still={still || undefined}
            data-unmeasured={layout ? undefined : ""}
            style={layout ? { height: rows.length ? layout.height : 144, ["--move" as string]: `${MOVE_MS}ms` } : undefined}
            onKeyDown={onKeyDown}
            onClick={(event) => {
              if (event.target === event.currentTarget) setTouched(null);
            }}
            onPointerLeave={() => onHover(null)}
          >
            <span id={hintId} className="sr-only">
              Arrow keys move between companies. Enter opens a valuation. {mode === "map" && "Space locks a tile. Escape releases it."}
            </span>
            {layout && mode === "spread" && layout.spread && (
              <SpreadAxis key={`spread-${query.colour}`} spread={layout.spread} metric={query.colour} centre={spreadMedian} />
            )}
            {layout && mode === "chart" && layout.chart && (
              <ChartAxes key={`chart-${query.x}-${query.y}`} chart={layout.chart} x={query.x} y={query.y} width={width!} height={layout.height} />
            )}
            {layout &&
              universe.map((row) => {
                if (!seen.has(row.ticker) && !unseen.includes(row.ticker)) return null;
                const placed = shown.has(row.ticker) ? (layout.tiles.get(row.ticker) ?? null) : null;
                const step = scale ? scale.step(row[query.colour]) : row[query.colour] === null ? null : 0;
                return (
                  <Tile
                    key={row.ticker}
                    row={row}
                    placed={placed}
                    step={step}
                    metric={query.colour}
                    active={row.ticker === (detail?.ticker ?? activeTicker)}
                    picked={query.compare.includes(row.ticker)}
                    pinned={row.ticker === pinned}
                    dim={dimmed(row.ticker, step)}
                    tapped={touch && row.ticker === touched}
                    focusable={row.ticker === roving}
                    delay={placed ? Math.round(clamp((placed.box.x + placed.box.w / 2) / width!, 0, 1) * WAVE_MS) : 0}
                    onHover={onHover}
                    onTap={onTap}
                    onFocusTile={onFocusTile}
                  />
                );
              })}
            {layout &&
              mode === "map" &&
              layout.labels.map((label) => {
                const key = slug(label.name);
                const only = label.kind === "sector" ? query.sectors.length === 1 && query.sectors[0] === key : query.industry === key;
                const step = scale ? scale.step(label.median) : null;
                const go = label.kind === "sector" ? (only ? { sectors: [], industry: null } : { sectors: [key], industry: null }) : { industry: only ? null : key };
                const title =
                  label.kind === "sector"
                    ? only
                      ? "Back to every sector"
                      : `Zoom into ${label.name}, by sub-industry`
                    : only
                      ? `Back to every sub-industry`
                      : `Only ${label.name}`;
                return (
                  <button
                    key={`${label.kind}-${label.name}`}
                    type="button"
                    className="field-label"
                    style={{
                      transform: `translate(${label.box.x}px, ${label.box.y}px)`,
                      width: label.box.w,
                      height: label.box.h,
                    }}
                    onClick={() => onQuery(go)}
                    title={title}
                  >
                    {step !== null && <span className="field-label-swatch" style={{ background: stepColour(step) }} aria-hidden />}
                    <strong>{label.name}</strong>
                    <ChevronRight size={13} className="shrink-0 text-ink-3" aria-hidden />
                    {label.box.w >= Math.max(120, 58 + label.name.length * 6.2) && (
                      <span className="figures text-ink-3">
                        {label.count}
                        {label.median !== null && label.box.w >= Math.max(200, 142 + label.name.length * 6.2) && ` · median ${METRIC_INFO[query.colour].format(label.median)}`}
                      </span>
                    )}
                  </button>
                );
              })}
            {layout && pinnedPlace && pinnedRow && (
              <span
                className="field-pin"
                style={{
                  transform: `translate(${pinnedPlace.box.x + pinnedPlace.box.w / 2}px, ${pinnedPlace.box.y}px)`,
                }}
                aria-hidden
              >
                {pinnedRow.ticker}
              </span>
            )}
            {rows.length === 0 && (
              <p className="absolute inset-0 grid place-content-center gap-2 px-6 text-center text-ink-2 [text-wrap:pretty]">
                {empty}
                <button type="button" className="market-clear" onClick={() => onQuery(clearFilters(query))}>Clear filters</button>
              </p>
            )}
            {layout && mode !== "map" && rows.length > 0 && layout.tiles.size === 0 && (
              <p className="absolute inset-0 grid place-items-center px-6 text-center text-ink-2">
                <span>
                  {rows.length === 1 ? "This company lacks" : "No matching company has"} {mode === "chart" ? "both figures" : `a figure for ${inSentence(query.colour)}`}.{" "}
                  <button type="button" onClick={() => onQuery({ view: "table" })} className="font-semibold text-claret underline underline-offset-2 hover:no-underline">
                    Show {rows.length === 1 ? "it" : "them"} in the table
                  </button>
                </span>
              </p>
            )}
          </div>
          {mode !== "map" && layout && activeRow && activePlace && (
            <Card
              row={activeRow}
              box={activePlace.box}
              width={width!}
              height={layout.height}
              touch={touch}
              picked={query.compare.includes(activeRow.ticker)}
              full={full}
              pinned={pinned === activeRow.ticker}
              colour={query.colour}
              onCompare={() => toggleCompare(activeRow.ticker)}
              onPin={() => setPinned(pinned === activeRow.ticker ? null : activeRow.ticker)}
              onKeep={onKeep}
            />
          )}
        </div>
        {smallChart && (
          <p className="mt-2 text-note text-ink-2">
            Axis medians · {METRIC_INFO[query.x].short} {METRIC_INFO[query.x].format(smallChart.medians.x)} ·{" "}
            {METRIC_INFO[query.y].short} {METRIC_INFO[query.y].format(smallChart.medians.y)}
          </p>
        )}
        {quarters && (
          <div className="mt-2 grid grid-cols-2 gap-1 text-note text-ink-2" aria-label="Plotted companies by median" role="group">
            <span>{quarters.upperLeft} above {METRIC_INFO[query.y].short} only</span>
            <span>{quarters.upperRight} above both medians</span>
            <span>{quarters.lowerLeft} at or below both</span>
            <span>{quarters.lowerRight} above {METRIC_INFO[query.x].short} only</span>
          </div>
        )}
        {notes.length > 0 && (
          <p className="mt-2 max-w-[92ch] text-note text-ink-2 [text-wrap:pretty]">
            {notes.join(" · ")}. The table lists every matching company.
          </p>
        )}
        {mode !== "chart" && <Extremes rows={rows} metric={query.colour} onLight={(ticker) => setHovered(ticker)} onFollow={follow} />}
      </div>
      {detail && (
        <MarketDetail
          row={detail}
          locked={touch}
          onRelease={() => {
            setInspected(detail.ticker);
            setHovered(null);
            setTouched(null);
          }}
          picked={query.compare.includes(detail.ticker)}
          full={full}
          pinned={pinned === detail.ticker}
          onCompare={() => toggleCompare(detail.ticker)}
          onPin={() => setPinned(pinned === detail.ticker ? null : detail.ticker)}
        />
      )}
    </div>
  );
}
