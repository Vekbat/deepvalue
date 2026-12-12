// =============================================================================
// WHERE EACH COMPANY SITS IN THE MAP, THE SPREAD AND THE CHART
// Plain functions of the companies, the field's width and the view, so the field and its tests share them.
// =============================================================================

import { axisFor, beeswarm, nestedTreemap, placeLabels, radii, separate, stackedTreemap, type Axis, type Box } from "./field";
import { median, METRIC_INFO, type ScreenQuery, type ScreenRow } from "./screen";

export type Mode = "map" | "spread" | "chart";

export interface Placed {
  box: Box;
  round: boolean;
}

export interface Layout {
  height: number;
  tiles: Map<string, Placed>;
  /** The map's group names, each a button: a sector's zooms into it; zoomed in, a sub-industry's narrows to it. */
  labels: { name: string; kind: "sector" | "industry"; box: Box; count: number; median: number | null }[];
  /** Groups the map draws larger than their market value, so they can be seen. */
  raised: string[];
  spread: { axis: Axis; vertical: boolean; plot: Box; below: number; above: number; missing: number; crowded: number } | null;
  chart: {
    across: Axis;
    up: Axis;
    plot: Box;
    medians: { x: number | null; y: number | null };
    beyond: ScreenRow[];
    missing: number;
    /** With too many points for logos, the outermost are named beside their points. */
    names: { key: string; text: string; x: number; y: number; anchor: "start" | "end" }[];
    /** How many points sit in each quarter the two medians make. */
    quarters: { upperLeft: number; upperRight: number; lowerLeft: number; lowerRight: number } | null;
  } | null;
}

const EMPTY: Omit<Layout, "height"> = { tiles: new Map(), labels: [], raised: [], spread: null, chart: null };
export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

// ── The three arrangements ──────────────────────────────────────────────────

/** Zooming into a sector groups its companies by sub-industry. */
export function mapLayout(rows: readonly ScreenRow[], width: number, query: ScreenQuery, coarsePointer = false): Layout {
  const fit = query.size === "fit";
  const stack = width < 640 || (fit && coarsePointer && width < 1024);
  // Adding three mean caps gives equal weighting 75% of the layout budget.
  // Use 90% when stacked so the biggest stocks don't fill the first screen.
  const caps = fit ? rows.flatMap(({ marketCap }) => marketCap !== null && marketCap > 0 ? [marketCap] : []) : [];
  const average = caps.length ? caps.reduce((sum, cap) => sum + cap, 0) / caps.length : 0;
  const base = average * (stack ? 9 : 3);
  const value = ({ marketCap }: ScreenRow): number => {
    if (query.size === "equal") return 1;
    return marketCap !== null && marketCap > 0 ? marketCap + base : 0;
  };
  const kind: "sector" | "industry" = query.sectors.length === 1 ? "industry" : "sector";
  const byGroup = new Map<string, ScreenRow[]>();
  for (const row of rows) {
    const key = kind === "industry" ? (row.group ?? row.sector) : row.sector;
    byGroup.set(key, [...(byGroup.get(key) ?? []), row]);
  }
  const groups = [...byGroup].map(([name, items]) => ({ name, items }));
  // Budget extra space for gaps, headings and large caps above the minimum cell area.
  const narrow = stack && groups.length > 1;
  const cell = fit ? (narrow ? { w: 41, h: 32 } : { w: 36, h: 19 }) : undefined;
  const minHeight = fit ? (rows.length * (narrow ? 1750 : 1020)) / width : 0;
  const body = narrow ? clamp(width * 2.6, 760, 1400) : clamp(width * 0.56, 520, 800);
  const mapHeight = Math.round(Math.max(body, minHeight));
  const map = narrow
    ? stackedTreemap(groups, value, width, mapHeight, { label: fit ? 30 : 20, gap: 8, least: 60, cell })
    : {
        ...nestedTreemap(groups, value, { x: 0, y: 0, w: width, h: mapHeight }, { label: fit ? 24 : 20, gap: fit ? 6 : 4, least: 0.025, cell }),
        height: mapHeight,
      };
  const height = Math.round(map.height);
  const tiles = new Map<string, Placed>();
  for (const { item, box } of map.tiles) tiles.set(item.ticker, { box: { x: box.x, y: box.y, w: Math.max(0, box.w - 1), h: Math.max(0, box.h - 1) }, round: false });
  const labels = map.groups.flatMap((group) => (group.label ? [{ name: group.name, kind, box: group.label, count: group.items.length, median: median(group.items.map((row) => row[query.colour])) }] : []));
  return { ...EMPTY, height, tiles, labels, raised: query.size === "cap" ? (map.raised ?? []) : [] };
}

/** How the spread is fitted: what is trimmed from each end of the axis, and how much of the area the bubbles cover.
 * Upright on a phone the width, not the length, runs out first, so the bubbles there cover less. All one size, the
 * bubbles pack closer, so they can cover more and still carry their logos. Where some still find no room, the bubbles
 * are drawn smaller until all do, or a few rounds have passed. */
export const SPREAD = { trim: [0.02, 0.06] as [number, number], share: 0.12, sharePhone: 0.075, shareEqual: 0.2, max: 44, maxPhone: 20, shrink: 0.85, rounds: 4 };

/** Every company along one figure, sized by market value, nudged off the line until none overlaps. Upright on a phone. */
export function spreadLayout(rows: readonly ScreenRow[], width: number, query: ScreenQuery): Layout {
  const metric = query.colour;
  const vertical = width < 640;
  const height = Math.round(vertical ? clamp(width * 2.6, 760, 1300) : clamp(width * 0.46, 440, 620));
  // Multiples run from a few times to over a thousand: on a log axis the middle has room. A multiple of nothing or
  // less has no place on one, so it counts with the companies without the figure.
  const log = METRIC_INFO[metric].log === true;
  const usable = rows.filter((row) => row[metric] !== null && (!log || row[metric]! > 0));
  if (usable.length === 0) return { ...EMPTY, height: 200, spread: null };
  // The long tail is at the top for every figure here, so more is trimmed there, and pinned to the end.
  const axis = axisFor(
    usable.map((row) => row[metric]!),
    log,
    { trim: usable.length < 20 ? 0 : SPREAD.trim, ...(metric === "gap" ? { include: 0 } : {}) },
  );
  const plot: Box = vertical ? { x: 92, y: 14, w: width - 100, h: height - 28 } : { x: 32, y: 30, w: width - 64, h: height - 30 - 40 };
  const along = vertical ? plot.h : plot.w;
  const across = (vertical ? plot.w : plot.h) / 2 - 2;
  const area = plot.w * plot.h;
  const caps = usable.map((row) => row.marketCap ?? 0);
  const equal = query.size === "equal";
  const share = equal ? SPREAD.shareEqual * (vertical ? 0.6 : 1) : vertical ? SPREAD.sharePhone : SPREAD.share;
  let below = 0;
  let above = 0;
  const positions = usable.map((row) => {
    const t = axis.at(row[metric]!);
    if (t < 0) below += 1;
    if (t > 1) above += 1;
    const at = clamp(t, 0, 1);
    return { row, at: (vertical ? 1 - at : at) * along };
  });
  let placed: ReturnType<typeof beeswarm<ScreenRow>> = [];
  for (let round = 0, scale = 1; round < SPREAD.rounds; round += 1, scale *= SPREAD.shrink) {
    const one = clamp(Math.sqrt((share * area) / (Math.PI * usable.length)), 3, vertical ? 10 : 16) * scale;
    const size = equal ? () => one : radii(caps, area * scale * scale, { share, min: vertical ? 2.5 : 3, max: (vertical ? SPREAD.maxPhone : SPREAD.max) * scale });
    placed = beeswarm(
      positions.map(({ row, at }) => ({ item: row, at, r: size(row.marketCap ?? 0) })),
      { across, pad: 1.2, step: 1.5 },
    );
    if (placed.length === usable.length) break;
  }
  const tiles = new Map<string, Placed>();
  for (const bubble of placed) {
    const cx = vertical ? plot.x + across + bubble.offset : plot.x + bubble.at;
    const cy = vertical ? plot.y + bubble.at : plot.y + across + bubble.offset;
    tiles.set(bubble.item.ticker, { box: { x: cx - bubble.r, y: cy - bubble.r, w: bubble.r * 2, h: bubble.r * 2 }, round: true });
  }
  return { ...EMPTY, height, tiles, spread: { axis, vertical, plot, below, above, missing: rows.length - usable.length, crowded: usable.length - placed.length } };
}

const MARGIN = { top: 16, right: 20, bottom: 44, left: 62 };
/** Points on the chart: logos while there are few enough to read, dots beyond. */
export const CHART = { logos: 60, names: 8 };

/** Two figures against each other. With few companies in view, each point is its logo; with more, the outermost are named. */
export function chartLayout(rows: readonly ScreenRow[], width: number, query: ScreenQuery): Layout {
  const { x, y } = query;
  const height = Math.round(clamp(width * 0.56, 320, 600));
  const plot: Box = { x: MARGIN.left, y: MARGIN.top, w: width - MARGIN.left - MARGIN.right, h: height - MARGIN.top - MARGIN.bottom };
  const xLog = METRIC_INFO[x].log === true;
  const yLog = METRIC_INFO[y].log === true;
  // A log axis cannot place nothing or less: those companies are named with the ones beyond the axes.
  const usable = rows.filter((row) => row[x] !== null && row[y] !== null && (!xLog || row[x]! > 0) && (!yLog || row[y]! > 0));
  if (usable.length === 0) return { ...EMPTY, height: 200 };
  const few = usable.length < 20;
  const across = axisFor(usable.map((row) => row[x]!), xLog, few ? { trim: 0 } : {});
  const up = axisFor(usable.map((row) => row[y]!), yLog, few ? { trim: 0 } : {});
  const inside = usable.filter((row) => {
    const [atX, atY] = [across.at(row[x]!), up.at(row[y]!)];
    return atX >= 0 && atX <= 1 && atY >= 0 && atY <= 1;
  });
  const logos = inside.length <= CHART.logos;
  const r = logos ? (width < 640 ? 10 : 13) : width < 640 ? 3.5 : 4.5;
  const home = inside.map((row) => ({ x: plot.x + across.at(row[x]!) * plot.w, y: plot.y + (1 - up.at(row[y]!)) * plot.h, r }));
  // Logos big enough to read can hide one another: they are eased apart, a little, so each can be pointed at.
  const centres = logos ? separate(home, { most: r * 1.25 }) : home;
  const tiles = new Map<string, Placed>();
  inside.forEach((row, i) => {
    const { x: cx, y: cy } = centres[i]!;
    tiles.set(row.ticker, { box: { x: cx - r, y: cy - r, w: r * 2, h: r * 2 }, round: true });
  });
  const medians = { x: median(usable.map((row) => row[x])), y: median(usable.map((row) => row[y])) };
  // The outermost points, measured along each axis from its median, are named where their names fit.
  let names: NonNullable<Layout["chart"]>["names"] = [];
  if (!logos && medians.x !== null && medians.y !== null) {
    const [mx, my] = [across.at(medians.x), up.at(medians.y)];
    const far = inside
      .map((row, i) => ({ row, i, reach: Math.hypot(across.at(row[x]!) - mx, up.at(row[y]!) - my) }))
      .sort((a, b) => b.reach - a.reach)
      .slice(0, CHART.names * 2);
    names = placeLabels(
      far.map(({ row, i }) => ({ key: row.ticker, text: row.ticker, x: centres[i]!.x, y: centres[i]!.y, r })),
      centres.map((centre) => ({ ...centre, r })),
      plot,
    ).slice(0, CHART.names);
  }
  const quarters =
    medians.x === null || medians.y === null || inside.length < 8
      ? null
      : inside.reduce(
          (count, row) => {
            const right = row[x]! > medians.x!;
            const upper = row[y]! > medians.y!;
            if (upper && right) count.upperRight += 1;
            else if (upper) count.upperLeft += 1;
            else if (right) count.lowerRight += 1;
            else count.lowerLeft += 1;
            return count;
          },
          { upperLeft: 0, upperRight: 0, lowerLeft: 0, lowerRight: 0 },
        );
  return {
    ...EMPTY,
    height,
    tiles,
    chart: { across, up, plot, medians, beyond: usable.filter((row) => !inside.includes(row)), missing: rows.length - usable.length, names, quarters },
  };
}

export const arrange = (mode: Mode, rows: readonly ScreenRow[], width: number, query: ScreenQuery, coarsePointer = false): Layout =>
  mode === "map" ? mapLayout(rows, width, query, coarsePointer) : mode === "spread" ? spreadLayout(rows, width, query) : chartLayout(rows, width, query);
