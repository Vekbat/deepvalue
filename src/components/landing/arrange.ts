// =============================================================================
// WHERE EACH COMPANY SITS IN THE MAP, THE SPREAD AND THE CHART
// Plain functions of the companies, the field's width and the view, so the field and its tests share them.
// =============================================================================

import { axisFor, beeswarm, nestedTreemap, radii, stackedTreemap, type Axis, type Box } from "./field";
import { median, METRIC_INFO, type ScreenQuery, type ScreenRow } from "./screen";

export type Mode = "map" | "spread" | "chart";

export interface Placed {
  box: Box;
  round: boolean;
}

export interface Layout {
  height: number;
  tiles: Map<string, Placed>;
  /** The map's sector names, each a button that zooms into its sector. */
  labels: { name: string; box: Box; count: number; median: number | null }[];
  spread: { axis: Axis; vertical: boolean; plot: Box; below: number; above: number; missing: number; crowded: number } | null;
  chart: { across: Axis; up: Axis; plot: Box; medians: { x: number | null; y: number | null }; beyond: ScreenRow[]; missing: number } | null;
}

const EMPTY: Omit<Layout, "height"> = { tiles: new Map(), labels: [], spread: null, chart: null };
export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

// ── The three arrangements ──────────────────────────────────────────────────

/** Sectors by their total market value (or count), each company inside its sector by its own. */
export function mapLayout(rows: readonly ScreenRow[], width: number, query: ScreenQuery): Layout {
  const value = (row: ScreenRow): number => (query.size === "equal" ? 1 : (row.marketCap ?? 0));
  const bySector = new Map<string, ScreenRow[]>();
  for (const row of rows) bySector.set(row.sector, [...(bySector.get(row.sector) ?? []), row]);
  const groups = [...bySector].map(([name, items]) => ({ name, items }));
  // On a phone the sectors stack, each across the full width under its name; wider, they share one rectangle.
  const narrow = width < 640 && groups.length > 1;
  const desktopHeight = Math.round(clamp(width * 0.56, 520, 800));
  const map = narrow
    ? stackedTreemap(groups, value, width, Math.round(clamp(width * 2.6, 760, 1400)), { label: 20, gap: 8, least: 60 })
    : { ...nestedTreemap(groups, value, { x: 0, y: 0, w: width, h: desktopHeight }, { label: 20, gap: 4 }), height: desktopHeight };
  const height = Math.round(map.height);
  const tiles = new Map<string, Placed>();
  for (const { item, box } of map.tiles) tiles.set(item.ticker, { box: { x: box.x, y: box.y, w: Math.max(0, box.w - 1), h: Math.max(0, box.h - 1) }, round: false });
  const labels = map.groups.flatMap((group) => (group.label ? [{ name: group.name, box: group.label, count: group.items.length, median: median(group.items.map((row) => row[query.colour])) }] : []));
  return { ...EMPTY, height, tiles, labels };
}

/** How the spread is fitted: what is trimmed from each end of the axis, and how much of the area the bubbles cover.
 * Upright on a phone the width, not the length, runs out first, so the bubbles there cover less. Fitted so every
 * saved company finds room from a 340-pixel phone to 1360 pixels. */
export const SPREAD = { trim: [0.02, 0.06] as [number, number], share: 0.12, sharePhone: 0.075, max: 44, maxPhone: 20 };

/** Every company along one figure, sized by market value, nudged off the line until none overlaps. Upright on a phone. */
export function spreadLayout(rows: readonly ScreenRow[], width: number, query: ScreenQuery): Layout {
  const metric = query.colour;
  const vertical = width < 640;
  const height = Math.round(vertical ? clamp(width * 2.6, 760, 1300) : clamp(width * 0.46, 440, 620));
  // Multiples run from a few times to over a thousand: on a log axis the middle has room. A multiple of nothing or
  // less has no place on one, so it counts with the companies without the figure.
  const log = metric === "evEbitda" || metric === "priceEarnings";
  const usable = rows.filter((row) => row[metric] !== null && (!log || row[metric]! > 0));
  if (usable.length < 2) return { ...EMPTY, height: 200 };
  // The long tail is at the top for every figure here, so more is trimmed there, and pinned to the end.
  const axis = axisFor(
    usable.map((row) => row[metric]!),
    log,
    { trim: SPREAD.trim, ...(metric === "gap" ? { include: 0 } : {}) },
  );
  const plot: Box = vertical ? { x: 92, y: 14, w: width - 100, h: height - 28 } : { x: 32, y: 30, w: width - 64, h: height - 30 - 40 };
  const along = vertical ? plot.h : plot.w;
  const across = (vertical ? plot.w : plot.h) / 2 - 2;
  const area = plot.w * plot.h;
  const caps = usable.map((row) => row.marketCap ?? 0);
  const share = vertical ? SPREAD.sharePhone : SPREAD.share;
  const equal = clamp(Math.sqrt((share * area) / (Math.PI * usable.length)), 3, 14);
  const size = query.size === "equal" ? () => equal : radii(caps, area, { share, min: vertical ? 2.5 : 3, max: vertical ? SPREAD.maxPhone : SPREAD.max });
  let below = 0;
  let above = 0;
  const placed = beeswarm(
    usable.map((row) => {
      const t = axis.at(row[metric]!);
      if (t < 0) below += 1;
      if (t > 1) above += 1;
      const at = clamp(t, 0, 1);
      return { item: row, at: (vertical ? 1 - at : at) * along, r: size(row.marketCap ?? 0) };
    }),
    { across, pad: 1.2, step: 1.5 },
  );
  const tiles = new Map<string, Placed>();
  for (const bubble of placed) {
    const cx = vertical ? plot.x + across + bubble.offset : plot.x + bubble.at;
    const cy = vertical ? plot.y + bubble.at : plot.y + across + bubble.offset;
    tiles.set(bubble.item.ticker, { box: { x: cx - bubble.r, y: cy - bubble.r, w: bubble.r * 2, h: bubble.r * 2 }, round: true });
  }
  return { ...EMPTY, height, tiles, spread: { axis, vertical, plot, below, above, missing: rows.length - usable.length, crowded: usable.length - placed.length } };
}

const MARGIN = { top: 16, right: 20, bottom: 44, left: 62 };

/** Two figures against each other. With few companies in view, each point is its logo. */
export function chartLayout(rows: readonly ScreenRow[], width: number, query: ScreenQuery): Layout {
  const { x, y } = query;
  const height = Math.round(clamp(width * 0.56, 320, 600));
  const plot: Box = { x: MARGIN.left, y: MARGIN.top, w: width - MARGIN.left - MARGIN.right, h: height - MARGIN.top - MARGIN.bottom };
  const xLog = METRIC_INFO[x].log === true;
  const yLog = METRIC_INFO[y].log === true;
  // A log axis cannot place nothing or less: those companies are named with the ones beyond the axes.
  const usable = rows.filter((row) => row[x] !== null && row[y] !== null && (!xLog || row[x]! > 0) && (!yLog || row[y]! > 0));
  if (usable.length < 2) return { ...EMPTY, height: 200 };
  const across = axisFor(usable.map((row) => row[x]!), xLog);
  const up = axisFor(usable.map((row) => row[y]!), yLog);
  const inside = usable.filter((row) => {
    const [atX, atY] = [across.at(row[x]!), up.at(row[y]!)];
    return atX >= 0 && atX <= 1 && atY >= 0 && atY <= 1;
  });
  const logos = inside.length <= 60;
  const r = logos ? (width < 640 ? 10 : 13) : width < 640 ? 3.5 : 4.5;
  const tiles = new Map<string, Placed>();
  for (const row of inside) {
    const cx = plot.x + across.at(row[x]!) * plot.w;
    const cy = plot.y + (1 - up.at(row[y]!)) * plot.h;
    tiles.set(row.ticker, { box: { x: cx - r, y: cy - r, w: r * 2, h: r * 2 }, round: true });
  }
  return {
    ...EMPTY,
    height,
    tiles,
    chart: {
      across,
      up,
      plot,
      medians: { x: median(usable.map((row) => row[x])), y: median(usable.map((row) => row[y])) },
      beyond: usable.filter((row) => !inside.includes(row)),
      missing: rows.length - usable.length,
    },
  };
}


export const arrange = (mode: Mode, rows: readonly ScreenRow[], width: number, query: ScreenQuery): Layout =>
  mode === "map" ? mapLayout(rows, width, query) : mode === "spread" ? spreadLayout(rows, width, query) : chartLayout(rows, width, query);
