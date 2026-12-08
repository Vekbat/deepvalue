"use client";

import { useState } from "react";
import { perShare } from "@/workspace/format";

export interface RangeRow {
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
}

interface RangeChartProps {
  /** What is plotted, for assistive technology. */
  label: string;
  rows: RangeRow[];
  /** A value drawn as a rule across every row, e.g. the market price. */
  reference?: { value: number; label: string };
}

/** Round axis values that span the data: about five ticks on 1, 2, 2.5 or 5 times a power of ten. */
function axisTicks(min: number, max: number): number[] {
  const span = max - min || Math.abs(max) || 1;
  const rough = span / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= rough) ?? rough;
  const first = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let value = first; value <= max + step * 0.999; value += step) ticks.push(Number(value.toFixed(6)));
  return ticks;
}

/**
 * A football field: one floating bar per method on a shared price axis. The
 * rows are labelled on the axis, so identity never depends on colour.
 */
export function RangeChart({ label, rows, reference }: RangeChartProps) {
  const [active, setActive] = useState<string | null>(null);
  if (rows.length === 0) return null;

  const values = rows.flatMap((row) => [row.low, row.high]).concat(reference ? [reference.value] : []);
  const ticks = axisTicks(Math.min(...values), Math.max(...values));
  const min = ticks[0]!;
  const max = ticks[ticks.length - 1]!;
  const position = (value: number): number => ((value - min) / (max - min)) * 100;

  return (
    <figure aria-label={label} className="grid grid-cols-[11rem_minmax(0,1fr)] gap-x-4 max-[760px]:grid-cols-[7.5rem_minmax(0,1fr)]">
      {/* Plot area: gridlines and the reference rule run behind every row. The rows are implicit,
          so the layer names how many it spans: the reference label, each bar, and the axis. */}
      <div className="relative col-start-2" style={{ gridRow: `1 / span ${rows.length + 2}` }} aria-hidden>
        {ticks.map((tick) => (
          <span key={tick} className="absolute top-0 bottom-6 w-px bg-rule" style={{ left: `${position(tick)}%` }} />
        ))}
        {reference && (
          <span className="absolute top-0 bottom-6 w-px bg-ink" style={{ left: `${position(reference.value)}%` }} />
        )}
      </div>

      {reference && (
        <div className="relative col-start-2 row-start-1 h-6">
          <span
            className="absolute bottom-1 -translate-x-1/2 bg-paper px-1.5 text-note font-semibold whitespace-nowrap"
            style={{ left: `clamp(4.5rem, ${position(reference.value)}%, calc(100% - 4.5rem))` }}
          >
            {reference.label} <span className="figures">{perShare(reference.value)}</span>
          </span>
        </div>
      )}

      {rows.map((row, i) => {
        const left = position(row.low);
        const width = Math.max(position(row.high) - left, 0.4);
        const isActive = active === row.key;
        return (
          <div key={row.key} className="col-span-2 col-start-1 grid grid-cols-subgrid items-center" style={{ gridRowStart: i + 2 }}>
            <div className="py-2 pr-1 leading-tight">
              <p className="font-semibold">{row.label}</p>
              <p className="text-note text-ink-3">{row.basis}</p>
            </div>
            <div className="relative h-11">
              {/* The hit target is the whole row height, wider than the bar itself. */}
              <button
                type="button"
                className={`absolute inset-y-0 rounded-control ${row.onSelect ? "cursor-pointer" : "cursor-default"}`}
                onClick={row.onSelect}
                style={{ left: `${left}%`, width: `${width}%` }}
                aria-label={`${row.label}: ${perShare(row.low)} to ${perShare(row.high)}${row.mid !== undefined ? `, ${row.midLabel ?? "middle"} ${perShare(row.mid)}` : ""}`}
                onPointerEnter={() => setActive(row.key)}
                onPointerLeave={() => setActive((current) => (current === row.key ? null : current))}
                onFocus={() => setActive(row.key)}
                onBlur={() => setActive((current) => (current === row.key ? null : current))}
              >
                <span
                  className={`absolute inset-x-0 top-1/2 h-3.5 -translate-y-1/2 rounded-control ${row.context ? "bg-chart-context" : "bg-chart-range"} ${isActive ? "brightness-110" : ""}`}
                />
                {row.mid !== undefined && (
                  // The marked point: an ink tick with a surface-coloured ring so it reads on the bar.
                  <span
                    className="absolute top-1/2 h-5 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-ink ring-2 ring-paper"
                    style={{ left: `${((row.mid - row.low) / (row.high - row.low || 1)) * 100}%` }}
                  />
                )}
              </button>
              {/* Values at the bar's two ends, in text ink. A long bar carries them above its ends. A short
                  one has no room for that, so they sit on its own line: low to its left, high to its right.
                  Hard against either edge of the plot, the pair moves inside so it never runs off. */}
              {width > 30 ? (
                <>
                  <span className="figures pointer-events-none absolute top-0 bg-paper pr-1 text-table leading-none" style={{ left: `${left}%` }}>
                    {perShare(row.low)}
                  </span>
                  <span
                    className="figures pointer-events-none absolute top-0 -translate-x-full bg-paper pl-1 text-table leading-none"
                    style={{ left: `${left + width}%` }}
                  >
                    {perShare(row.high)}
                  </span>
                </>
              ) : left < 14 ? (
                <span
                  className="figures pointer-events-none absolute top-1/2 -translate-y-1/2 bg-paper pl-1.5 text-table leading-none whitespace-nowrap"
                  style={{ left: `${left + width}%` }}
                >
                  {perShare(row.low)} to {perShare(row.high)}
                </span>
              ) : left + width > 86 ? (
                <span
                  className="figures pointer-events-none absolute top-1/2 -translate-x-full -translate-y-1/2 bg-paper pr-1.5 text-table leading-none whitespace-nowrap"
                  style={{ left: `${left}%` }}
                >
                  {perShare(row.low)} to {perShare(row.high)}
                </span>
              ) : (
                <>
                  <span
                    className="figures pointer-events-none absolute top-1/2 -translate-x-full -translate-y-1/2 bg-paper pr-1.5 text-table leading-none"
                    style={{ left: `${left}%` }}
                  >
                    {perShare(row.low)}
                  </span>
                  <span
                    className="figures pointer-events-none absolute top-1/2 -translate-y-1/2 bg-paper pl-1.5 text-table leading-none"
                    style={{ left: `${left + width}%` }}
                  >
                    {perShare(row.high)}
                  </span>
                </>
              )}

              {isActive && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full z-10 mb-0.5 -translate-x-1/2 rounded-control border border-rule-strong bg-paper px-2.5 py-1.5 whitespace-nowrap shadow-[0_6px_18px_-6px_oklch(0.2_0.05_14/0.35)]"
                  style={{ left: `clamp(5rem, ${left + width / 2}%, calc(100% - 5rem))` }}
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
        {ticks.map((tick, i) => (
          <span
            key={tick}
            className={`figures absolute top-1.5 text-note text-ink-3 ${i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`}
            style={{ left: `${position(tick)}%` }}
          >
            {perShare(tick).replace(/\.00$/, "")}
          </span>
        ))}
      </div>
    </figure>
  );
}
