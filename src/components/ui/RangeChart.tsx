"use client";

import { useId, useState } from "react";
import { perShare } from "@/workspace/format";

export interface RangeRow {
  lead?: boolean;
  key: string;
  label: string;
  /** What the ends and the mark stand for, e.g. "Downside to upside case". */
  basis: string;
  low: number;
  high: number;
  /** A point inside the range worth marking, e.g. the base case. */
  mid?: number;
  midLabel?: string;
  /** Market context rather than a valuation: drawn in the neutral colour. */
  context?: boolean;
  /** Called when the bar is activated, e.g. to select the figure behind it. */
  onSelect?: () => void;
  /** Built on sample data: drawn hatched and outlined, never as the solid strip of a real method. */
  sample?: boolean;
}

interface RangeChartProps {
  /** What is plotted, for assistive technology. */
  label: string;
  rows: RangeRow[];
  /** A value drawn as a rule across every row, e.g. the market price. */
  reference?: { value: number; label: string };
}

/**
 * Round axis values that span the data: about five ticks on 1, 2, 2.5 or 5 times
 * a power of ten. The step is chosen from the data itself; `margin` then asks
 * for that much clear axis beyond each end, so the axis grows by whole steps
 * only as far as that needs.
 */
function axisTicks(min: number, max: number, margin = 0): number[] {
  const span = max - min || Math.abs(max) || 1;
  const rough = span / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= rough) ?? rough;
  // The axis starts at the tick below the lowest bar, by half steps where that saves an empty stretch, never at zero by habit.
  const first = Math.max(0, Math.floor((min - margin) / (step / 2)) * (step / 2));
  // Counted in whole steps from the first tick, which may sit on a half step, so the last tick always clears the margin.
  const last = first + Math.ceil((max + margin - first) / step) * step;
  const ticks: number[] = [];
  for (let value = first; value <= last + step * 0.001; value += step) ticks.push(Number(value.toFixed(6)));
  return ticks;
}

// WebKit canonicalizes inline CSS percentages during parsing. Bound display
// precision at the CSS boundary so server and hydrated styles round alike.
// Calculations, tooltips and the reported ranges keep their full precision.
const pct = (n: number): string => `${Number(n.toFixed(4))}%`;

/**
 * A football field: one floating bar per method on a shared price axis. The
 * rows are labelled on the axis, so identity never depends on colour.
 */
export function RangeChart({ label, rows, reference }: RangeChartProps) {
  const [active, setActive] = useState<string | null>(null);
  const tipPrefix = useId();
  if (rows.length === 0) return null;

  const values = rows.flatMap((row) => [row.low, row.high]).concat(reference ? [reference.value] : []);
  // The axis runs a little past the data on both sides, so a value set beside the end of a bar has room.
  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  const ticks = axisTicks(lowest, highest, (highest - lowest || Math.abs(highest) || 1) * 0.09);
  const min = ticks[0]!;
  const max = ticks[ticks.length - 1]!;
  const position = (value: number): number => ((value - min) / (max - min)) * 100;

  return (
    <figure aria-label={label} className="range-chart @container grid grid-cols-[11rem_minmax(0,1fr)] gap-x-4 max-[47.5rem]:grid-cols-[7.5rem_minmax(0,1fr)]">
      {/* Plot area: gridlines and the reference rule run behind every row. The rows are implicit,
          so the layer names how many it spans: the reference label, each bar, and the axis. */}
      <div className="relative col-start-2" style={{ gridRow: `1 / span ${rows.length + 2}` }} aria-hidden>
        {ticks.map((tick) => (
          <span key={tick} className="absolute top-0 bottom-6 w-px bg-rule" style={{ left: pct(position(tick)) }} />
        ))}
        {reference && (
          <span className="absolute top-0 bottom-6 w-px bg-ink" style={{ left: pct(position(reference.value)) }} />
        )}
      </div>

      {reference && (
        <div className="relative col-start-2 row-start-1 h-6">
          <span
            className="absolute bottom-1 -translate-x-1/2 bg-paper px-1.5 text-note font-semibold whitespace-nowrap"
            style={{ left: `clamp(4.5rem, ${pct(position(reference.value))}, 100% - 4.5rem)` }}
          >
            {reference.label} <span className="figures">{perShare(reference.value)}</span>
          </span>
        </div>
      )}

      {rows.map((row, i) => {
        const left = position(row.low);
        // A very narrow range is still drawn wide enough to see and to point at.
        const width = Math.max(position(row.high) - left, 1.5);
        const isActive = active === row.key;
        return (
          <div key={row.key} data-lead={row.lead || undefined} className="range-row col-span-2 col-start-1 grid grid-cols-subgrid items-center" style={{ gridRowStart: i + 2 }}>
            <div className="py-2 pr-1 leading-tight">
              <p className="font-semibold">{row.label}</p>
              <p className="text-note leading-snug text-ink-3">{row.basis}</p>
            </div>
            <div className="relative h-11">
              {/* The hit target is the whole row height, wider than the bar itself. */}
              <button
                type="button"
                className={`absolute inset-y-0 rounded-control ${row.onSelect ? "cursor-pointer" : "cursor-default"}`}
                onClick={row.onSelect}
                style={{ left: pct(left), width: pct(width) }}
                aria-label={`${row.label}: ${perShare(row.low)} to ${perShare(row.high)}${row.mid !== undefined ? `, ${row.midLabel ?? "middle"} ${perShare(row.mid)}` : ""}`}
                onPointerEnter={() => setActive(row.key)}
                onPointerLeave={() => setActive((current) => (current === row.key ? null : current))}
                onFocus={() => setActive(row.key)}
                onBlur={() => setActive((current) => (current === row.key ? null : current))}
                // The tooltip is read with the bar, and Escape puts it away without moving focus.
                aria-describedby={isActive ? `${tipPrefix}-tip-${row.key}` : undefined}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && isActive) setActive(null);
                }}
              >
                <span
                  className={`absolute inset-x-0 top-1/2 h-3.5 -translate-y-1/2 rounded-control ${row.sample ? "bar-sample" : row.context ? "bg-chart-context" : "bg-chart-range"} ${isActive ? "brightness-110" : ""}`}
                />
                {row.mid !== undefined && (
                  // The marked point: an ink tick with a surface-coloured ring so it reads on the bar.
                  <span
                    className="absolute top-1/2 h-5 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-ink ring-1 ring-paper"
                    style={{ left: pct(((row.mid - row.low) / (row.high - row.low || 1)) * 100) }}
                  />
                )}
              </button>
              {/* Values at the bar's two ends, in text ink, placed the same way for every bar of a chart. On a
                  wide chart the low value sits to the bar's left and the high value to its right. On a narrow
                  one there is no room beside, so one label sits above the bar, centred and held inside the plot. */}
              <span
                className="figures pointer-events-none absolute top-1/2 hidden -translate-x-full -translate-y-1/2 bg-paper pr-1.5 text-table leading-none @[34rem]:block"
                style={{ left: pct(left) }}
              >
                {perShare(row.low)}
              </span>
              <span
                className="figures pointer-events-none absolute top-1/2 hidden -translate-y-1/2 bg-paper pl-1.5 text-table leading-none @[34rem]:block"
                style={{ left: pct(left + width) }}
              >
                {perShare(row.high)}
              </span>
              <span
                className="figures pointer-events-none absolute top-0 -translate-x-1/2 bg-paper px-0.5 text-table leading-none whitespace-nowrap @[34rem]:hidden"
                style={{ left: `clamp(3.75rem, ${pct(left + width / 2)}, 100% - 3.75rem)` }}
              >
                {perShare(row.low)} to {perShare(row.high)}
              </span>

              {isActive && (
                <div
                  id={`${tipPrefix}-tip-${row.key}`}
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full z-10 mb-0.5 -translate-x-1/2 rounded-control border border-rule-strong bg-paper px-2.5 py-1.5 whitespace-nowrap shadow-[0_6px_18px_-6px_var(--float-shadow)]"
                  style={{ left: `clamp(5rem, ${pct(left + width / 2)}, 100% - 5rem)` }}
                >
                  <p className="figures font-semibold">
                    {perShare(row.low)} to {perShare(row.high)}
                  </p>
                  {row.mid !== undefined && (
                    <p className="text-note text-ink-2">
                      {row.midLabel ?? "Middle"} <span className="figures">{perShare(row.mid)}</span>
                    </p>
                  )}
                  <p className="text-note text-ink-2">{row.label}</p>
                </div>
              )}
            </div>
          </div>
        );
      })}

      <div className="relative col-start-2 h-6" style={{ gridRowStart: rows.length + 2 }} aria-hidden>
        {/* On a narrow chart there is no room for every label, so every other one is shown, counted back from the last. */}
        {ticks.map((tick, i) => (
          <span
            key={tick}
            className={`figures absolute top-1.5 text-note text-ink-3 ${i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"} ${(ticks.length - 1 - i) % 2 === 0 ? "" : "hidden @[34rem]:inline"}`}
            style={{ left: pct(position(tick)) }}
          >
            {perShare(tick).replace(/\.00$/, "")}
          </span>
        ))}
      </div>
    </figure>
  );
}
