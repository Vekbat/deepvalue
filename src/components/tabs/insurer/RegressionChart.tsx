"use client";

import { multiple, percent } from "@/workspace/format";
import type { RegressionGeometry } from "./tables";

/** Round ticks that span a range: about five, on 1, 2, 2.5 or 5 times a power of ten. */
function ticks(lo: number, hi: number): number[] {
  const span = hi - lo || 1;
  const rough = span / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((c) => c >= rough) ?? rough;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

const click = (id: string) => (): void => {
  document.querySelector<HTMLButtonElement>(`[data-cell-id="${CSS.escape(id)}"]`)?.click();
};

/**
 * Price to book against return on equity (both ex-AOCI for a life insurer): a point for each peer, the line of best
 * fit through them, and the company marked twice, where it trades and where the line puts it. Each point selects its
 * row in the peer table.
 */
export function RegressionChart({
  geometry: g,
  ticker,
  own,
  tableId,
  axes,
}: {
  geometry: RegressionGeometry;
  ticker: string;
  own: { x: number | null; y: number | null };
  tableId: string;
  /** The axes' names and the peer table's column the points open. */
  axes: { x: string; y: string; column: string };
}) {
  const ownX = own.x;
  const ownY = own.y;
  const xs = [g.xRange[0], g.xRange[1], ...(ownX !== null ? [ownX] : [])];
  const ys = [g.yRange[0], g.yRange[1], ...(ownY !== null ? [ownY] : [])];
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.max(0, Math.min(...ys)), Math.max(...ys) * 1.04];
  const left = (x: number): number => ((x - x0) / (x1 - x0 || 1)) * 100;
  const top = (y: number): number => 100 - ((y - y0) / (y1 - y0 || 1)) * 100;
  const xTicks = ticks(x0, x1);
  const yTicks = ticks(y0, y1);
  const clampY = (y: number): number => Math.min(Math.max(top(y), 0), 100);
  // A peer's name sits on the side of its point away from the line, so the dashed line never runs through it.
  const line = g.line;
  const onLine = (x: number): number | null => (line && line.x2 !== line.x1 ? line.y1 + ((line.y2 - line.y1) * (x - line.x1)) / (line.x2 - line.x1) : null);
  const rising = line ? (line.y2 - line.y1) * (line.x2 - line.x1) >= 0 : true;
  const labelSide = (point: { x: number; y: number }): string => {
    const fitted = onLine(point.x);
    const at = left(point.x);
    if (fitted === null) return `top-1/2 -translate-y-1/2 ${at > 82 ? "right-full pr-0.5" : "left-full pl-0.5"}`;
    // Above a rising line the clear side is up and to the left; below it, down and to the right (mirrored for a falling one).
    const above = point.y >= fitted;
    const leftward = at > 82 ? true : at < 12 ? false : above === rising;
    return `${above ? "bottom-1/2" : "top-1/2"} ${leftward ? "right-1/2 pr-1" : "left-1/2 pl-1"}`;
  };

  return (
    <figure aria-label={`${axes.y} against ${axes.x}, peers and the company`} className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2">
      <div className="relative h-72 max-[47.5rem]:h-60" aria-hidden>
        {yTicks.map((tick) => (
          <span key={tick} className="figures absolute right-0 -translate-y-1/2 text-note text-ink-3" style={{ top: `${top(tick)}%` }}>
            {multiple(tick, 1)}
          </span>
        ))}
      </div>
      <div className="relative h-72 border-b border-l border-rule-strong max-[47.5rem]:h-60">
        {yTicks.map((tick) => (
          <span key={`y${tick}`} aria-hidden className="absolute inset-x-0 h-px bg-rule" style={{ top: `${top(tick)}%` }} />
        ))}
        {g.line && (
          <svg aria-hidden className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
            <line x1={left(g.line.x1)} y1={top(g.line.y1)} x2={left(g.line.x2)} y2={top(g.line.y2)} stroke="var(--ink-2)" strokeWidth={1.25} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        {g.points.map((point) => (
          <button
            key={point.ticker}
            type="button"
            onClick={click(`${tableId}/${point.ticker}/${axes.column}`)}
            aria-label={`${point.ticker}: ${axes.x} ${percent(point.x)}, ${axes.y} ${multiple(point.y, 2)}`}
            className="group absolute size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer"
            style={{ left: `${left(point.x)}%`, top: `${clampY(point.y)}%` }}
          >
            <span className="absolute top-1/2 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-context group-hover:bg-ink" />
            <span className={`absolute text-note whitespace-nowrap text-ink-2 ${labelSide(point)}`}>{point.ticker}</span>
          </button>
        ))}
        {g.own && (
          <span
            aria-hidden
            title={`${ticker} on the line: ${multiple(g.own.fitted, 2)}`}
            className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-claret bg-paper"
            style={{ left: `${left(g.own.x)}%`, top: `${clampY(g.own.fitted)}%` }}
          />
        )}
        {ownX !== null && ownY !== null && (
          <button
            type="button"
            onClick={click(`${tableId}/own/${axes.column}`)}
            aria-label={`${ticker}, valued here: ${axes.x} ${percent(ownX)}, trading at ${multiple(ownY, 2)}`}
            className="absolute size-7 -translate-x-1/2 -translate-y-1/2 cursor-pointer"
            style={{ left: `${left(ownX)}%`, top: `${clampY(ownY)}%` }}
          >
            <span className="absolute top-1/2 left-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-claret ring-2 ring-paper" />
            <span className={`absolute text-note font-semibold whitespace-nowrap text-claret ${labelSide({ x: ownX, y: ownY })}`}>{ticker}</span>
          </button>
        )}
      </div>
      <div />
      <div className="relative h-6" aria-hidden>
        {xTicks.map((tick, i) => (
          <span key={tick} className={`figures absolute top-1 -translate-x-1/2 text-note text-ink-3 ${i % 2 === 1 ? "max-[47.5rem]:hidden" : ""}`} style={{ left: `${left(tick)}%` }}>
            {percent(tick, 0)}
          </span>
        ))}
      </div>
      <figcaption className="col-span-2 mt-1 flex flex-wrap gap-x-5 gap-y-1 text-note text-ink-2">
        <span>
          Across: {axes.x}, last twelve months. Up: {axes.y}.
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-full bg-chart-context" /> Peers
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-3 rounded-full bg-claret" /> {ticker} at its price
        </span>
        {g.own && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-3 rounded-full border-2 border-claret bg-paper" /> {ticker} on the line
          </span>
        )}
        {g.line && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-px w-5 border-t border-dashed border-ink-2" /> Line of best fit through the peers
          </span>
        )}
      </figcaption>
    </figure>
  );
}
