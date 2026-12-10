"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { median, METRIC_INFO, METRICS, type Metric, type ScreenRow } from "./screen";

const FIELD = "h-7 rounded-control border border-field-border bg-paper px-2 text-ink";
const MARGIN = { top: 14, right: 20, bottom: 44, left: 64 };
/** How near the pointer must come to a point, in pixels, to pick it out. */
const REACH = 14;

interface Axis {
  /** Where a value sits along the axis, 0 to 1; outside that, it is off the chart. */
  at: (value: number) => number;
  ticks: number[];
  domain: [number, number];
}

/** The value at a quantile of sorted values. */
const quantile = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;

/**
 * An axis over the middle 96% of the values: the few far beyond it would squeeze everyone else into a corner, so they
 * are named under the chart instead of drawn. Market value and per-share figures run on a log scale, the rest linear.
 */
function axisFor(values: number[], log: boolean): Axis {
  const sorted = [...values].sort((a, b) => a - b);
  let low = quantile(sorted, 0.02);
  let high = quantile(sorted, 0.98);
  if (log) {
    if (low === high) [low, high] = [low / 2, high * 2];
    const domain: [number, number] = [low / 1.15, high * 1.15];
    const ticks: number[] = [];
    for (let power = Math.floor(Math.log10(domain[0])); power <= Math.ceil(Math.log10(domain[1])); power += 1) {
      for (const step of [1, 2, 5]) {
        const tick = step * 10 ** power;
        if (tick >= domain[0] && tick <= domain[1]) ticks.push(tick);
      }
    }
    const [lo, hi] = [Math.log(domain[0]), Math.log(domain[1])];
    return { at: (value) => (value > 0 ? (Math.log(value) - lo) / (hi - lo) : -1), ticks: ticks.length > 7 ? ticks.filter((tick) => `${tick}`.startsWith("1")) : ticks, domain };
  }
  if (low === high) [low, high] = [low - 1, high + 1];
  const rough = (high - low) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough) ?? rough;
  const domain: [number, number] = [Math.floor(low / step) * step, Math.ceil(high / step) * step];
  const ticks: number[] = [];
  for (let tick = domain[0]; tick <= domain[1] + step / 2; tick += step) ticks.push(Number(tick.toPrecision(12)));
  return { at: (value) => (value - domain[0]) / (domain[1] - domain[0]), ticks, domain };
}

/** A tick's label: the figure's own format, short. */
const tickLabel = (metric: Metric, value: number): string => (metric === "marketCap" ? `$${value >= 1e12 ? `${value / 1e12}tn` : `${value / 1e9}bn`}` : METRIC_INFO[metric].format(value).replace(/\.0(?=[x%])/, ""));

interface Point {
  row: ScreenRow;
  x: number;
  y: number;
}

/** The companies in view as a scatter of two figures, each a point that opens its company. */
export function ScreenChart({ rows, x, y, picked, onAxis }: { rows: ScreenRow[]; x: Metric; y: Metric; picked: string[]; onAxis: (axis: "x" | "y", metric: Metric) => void }) {
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(880);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry!.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = Math.round(Math.min(520, Math.max(300, width * 0.56)));
  const plot = { width: width - MARGIN.left - MARGIN.right, height: height - MARGIN.top - MARGIN.bottom };

  const chart = useMemo(() => {
    const xLog = METRIC_INFO[x].log === true;
    const yLog = METRIC_INFO[y].log === true;
    // A log axis cannot place nothing or less: those companies are named with the ones beyond the axes.
    const usable = rows.filter((row) => row[x] !== null && row[y] !== null && (!xLog || row[x]! > 0) && (!yLog || row[y]! > 0));
    if (usable.length < 2) return null;
    const across = axisFor(usable.map((row) => row[x]!), xLog);
    const up = axisFor(usable.map((row) => row[y]!), yLog);
    const points: Point[] = [];
    const beyond: ScreenRow[] = [];
    for (const row of usable) {
      const atX = across.at(row[x]!);
      const atY = up.at(row[y]!);
      if (atX < 0 || atX > 1 || atY < 0 || atY > 1) beyond.push(row);
      else points.push({ row, x: atX, y: atY });
    }
    const missing = rows.length - usable.length;
    return { across, up, points, beyond, missing, medians: { x: median(usable.map((row) => row[x])), y: median(usable.map((row) => row[y])) } };
  }, [rows, x, y]);

  const px = (at: number): number => MARGIN.left + at * plot.width;
  const py = (at: number): number => MARGIN.top + (1 - at) * plot.height;

  const nearest = (clientX: number, clientY: number): string | null => {
    const box = frame.current?.querySelector("svg")?.getBoundingClientRect();
    if (!box || !chart) return null;
    let best: { ticker: string; distance: number } | null = null;
    for (const point of chart.points) {
      const distance = Math.hypot(px(point.x) - (clientX - box.left), py(point.y) - (clientY - box.top));
      if (distance <= REACH && (!best || distance < best.distance)) best = { ticker: point.row.ticker, distance };
    }
    return best?.ticker ?? null;
  };

  const shown = chart?.points.find((point) => point.row.ticker === hovered) ?? null;
  const axisSelect = (axis: "x" | "y", label: string) => (
    <label className="flex items-center gap-2 text-ink-2">
      {label}
      <select value={axis === "x" ? x : y} onChange={(event) => onAxis(axis, event.target.value as Metric)} className={`${FIELD} font-semibold`}>
        {METRICS.map((metric) => (
          <option key={metric} value={metric}>
            {METRIC_INFO[metric].label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="screen-chart">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {axisSelect("y", "Up")}
        {axisSelect("x", "Across")}
      </div>
      <div ref={frame} className="relative mt-3">
        {chart ? (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`${METRIC_INFO[y].label} against ${METRIC_INFO[x].label}, one point a company, for ${chart.points.length} companies. Every figure is in the table view.`}
            className="block touch-manipulation select-none"
            onPointerMove={(event) => {
              if (event.pointerType === "mouse") setHovered(nearest(event.clientX, event.clientY));
            }}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") setHovered(null);
            }}
            onClick={(event) => {
              const ticker = nearest(event.clientX, event.clientY);
              // A pointer opens the company it is on; a tap shows it first, and its card opens it.
              if (ticker && ticker === hovered && window.matchMedia("(hover: hover)").matches) router.push(`/company/${ticker}`);
              else setHovered(ticker);
            }}
          >
            {chart.across.ticks.map((tick) => (
              <g key={`x${tick}`}>
                <line x1={px(chart.across.at(tick))} x2={px(chart.across.at(tick))} y1={MARGIN.top} y2={MARGIN.top + plot.height} className="stroke-rule" />
                <text x={px(chart.across.at(tick))} y={MARGIN.top + plot.height + 16} textAnchor="middle" className="figures fill-ink-3 text-note">
                  {tickLabel(x, tick)}
                </text>
              </g>
            ))}
            {chart.up.ticks.map((tick) => (
              <g key={`y${tick}`}>
                <line x1={MARGIN.left} x2={MARGIN.left + plot.width} y1={py(chart.up.at(tick))} y2={py(chart.up.at(tick))} className="stroke-rule" />
                <text x={MARGIN.left - 8} y={py(chart.up.at(tick)) + 4} textAnchor="end" className="figures fill-ink-3 text-note">
                  {tickLabel(y, tick)}
                </text>
              </g>
            ))}
            <text x={MARGIN.left + plot.width} y={height - 6} textAnchor="end" className="fill-ink-2 text-note">
              {METRIC_INFO[x].label} →
            </text>
            <text x={12} y={MARGIN.top + plot.height / 2} textAnchor="middle" transform={`rotate(-90 12 ${MARGIN.top + plot.height / 2})`} className="fill-ink-2 text-note">
              {METRIC_INFO[y].label} →
            </text>

            {/* The medians of the companies charted, as dashed rules, each named at its end. */}
            {chart.medians.x !== null && chart.across.at(chart.medians.x) >= 0 && chart.across.at(chart.medians.x) <= 1 && (
              <g>
                <line x1={px(chart.across.at(chart.medians.x))} x2={px(chart.across.at(chart.medians.x))} y1={MARGIN.top} y2={MARGIN.top + plot.height} strokeDasharray="3 3" className="stroke-ink-3" />
                <text x={px(chart.across.at(chart.medians.x)) + 4} y={MARGIN.top + 10} className="figures fill-ink-2 text-note">
                  Median {METRIC_INFO[x].format(chart.medians.x)}
                </text>
              </g>
            )}
            {chart.medians.y !== null && chart.up.at(chart.medians.y) >= 0 && chart.up.at(chart.medians.y) <= 1 && (
              <g>
                <line x1={MARGIN.left} x2={MARGIN.left + plot.width} y1={py(chart.up.at(chart.medians.y))} y2={py(chart.up.at(chart.medians.y))} strokeDasharray="3 3" className="stroke-ink-3" />
                <text x={MARGIN.left + plot.width - 4} y={py(chart.up.at(chart.medians.y)) - 5} textAnchor="end" className="figures fill-ink-2 text-note">
                  Median {METRIC_INFO[y].format(chart.medians.y)}
                </text>
              </g>
            )}

            {chart.points
              .filter((point) => !picked.includes(point.row.ticker))
              .map((point) => (
                <circle key={point.row.ticker} cx={px(point.x)} cy={py(point.y)} r={3.5} className="screen-dot" data-hovered={point.row.ticker === hovered || undefined} />
              ))}
            {/* The companies ticked to compare: in claret, on top, each named beside its point. */}
            {chart.points
              .filter((point) => picked.includes(point.row.ticker))
              .map((point) => (
                <g key={point.row.ticker}>
                  <circle cx={px(point.x)} cy={py(point.y)} r={5} className="screen-dot-picked" />
                  <text x={px(point.x) + 8} y={py(point.y) + 4} className="fill-ink text-note font-semibold">
                    {point.row.ticker}
                  </text>
                </g>
              ))}
          </svg>
        ) : (
          <p className="border-t border-rule py-6 text-ink-2">Too few companies in view have both figures to chart.</p>
        )}

        {shown && (
          <div
            className="screen-tip"
            style={{
              left: Math.min(px(shown.x) + 12, width - 232),
              top: Math.max(0, py(shown.y) - 12),
            }}
          >
            <Link href={`/company/${shown.row.ticker}`} className="flex items-center gap-2 font-semibold hover:underline">
              <CompanyLogo ticker={shown.row.ticker} name={shown.row.name} className="size-5" />
              <span className="truncate">{shown.row.name}</span>
            </Link>
            <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-note">
              <dt className="text-ink-2">{METRIC_INFO[y].short}</dt>
              <dd className="figures text-right">{METRIC_INFO[y].format(shown.row[y])}</dd>
              <dt className="text-ink-2">{METRIC_INFO[x].short}</dt>
              <dd className="figures text-right">{METRIC_INFO[x].format(shown.row[x])}</dd>
            </dl>
            <p className="mt-1.5 text-note text-ink-3">{shown.row.ticker} · select to open</p>
          </div>
        )}
      </div>

      {chart && (chart.beyond.length > 0 || chart.missing > 0) && (
        <p className="mt-2 max-w-[92ch] text-note text-ink-2 [text-wrap:pretty]">
          <span className="font-semibold text-ink">Not on the chart:</span>{" "}
          {chart.beyond.length > 0 &&
            `${chart.beyond.length} beyond its axes (${chart.beyond
              .slice(0, 8)
              .map((row) => row.ticker)
              .join(", ")}${chart.beyond.length > 8 ? " and more" : ""})`}
          {chart.beyond.length > 0 && chart.missing > 0 ? ", and " : ""}
          {chart.missing > 0 && `${chart.missing} without both figures${METRIC_INFO[x].log || METRIC_INFO[y].log ? " (or with one below zero on a log scale)" : ""}`}. The table lists them all.
        </p>
      )}
    </div>
  );
}
