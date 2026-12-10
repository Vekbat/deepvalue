// =============================================================================
// THE FIRST PAGE'S MAP, SPREAD AND CHART, AS GEOMETRY
// Where each company's tile sits in each arrangement, and which step of the
// colour scale it takes. Pure functions on plain numbers, so the page and its
// tests share them; nothing here knows about the page or the browser.
// =============================================================================

/** A box, in pixels from the field's top left corner. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ── The map: nested squarified treemap ──────────────────────────────────────

/**
 * Boxes for items in proportion to their values, laid out row by row so each box is as near square as the values
 * allow (Bruls, Huizing and van Wijk's squarified treemap). Items should come largest first; an item with no positive
 * value gets no box.
 */
export function squarify<T extends { value: number }>(items: readonly T[], box: Box): { item: T; box: Box }[] {
  const usable = items.filter((item) => item.value > 0 && Number.isFinite(item.value));
  const total = usable.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0 || box.w <= 0 || box.h <= 0) return [];
  const scale = (box.w * box.h) / total;
  const out: { item: T; box: Box }[] = [];
  let { x, y, w, h } = box;
  let i = 0;
  while (i < usable.length) {
    const short = Math.min(w, h);
    const row: { item: T; area: number }[] = [];
    let sum = 0;
    let worst = Infinity;
    let largest = 0;
    let smallest = Infinity;
    while (i < usable.length) {
      const area = usable[i]!.value * scale;
      const nextSum = sum + area;
      const nextLargest = Math.max(largest, area);
      const nextSmallest = Math.min(smallest, area);
      const ratio = Math.max((short * short * nextLargest) / (nextSum * nextSum), (nextSum * nextSum) / (short * short * nextSmallest));
      if (ratio > worst) break;
      row.push({ item: usable[i]!, area });
      sum = nextSum;
      worst = ratio;
      largest = nextLargest;
      smallest = nextSmallest;
      i += 1;
    }
    const thick = sum / short;
    let along = 0;
    for (const { item, area } of row) {
      const length = area / thick;
      out.push({ item, box: w >= h ? { x, y: y + along, w: thick, h: length } : { x: x + along, y, w: length, h: thick } });
      along += length;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
  }
  return out;
}

export interface MapGroup<T> {
  name: string;
  items: readonly T[];
}

export interface MapLayout<T> {
  groups: { name: string; box: Box; label: Box | null; items: readonly T[] }[];
  tiles: { item: T; box: Box }[];
}

/**
 * Groups (sectors) laid out by their total, then each group's items inside it, under a strip for the group's name
 * where the group is tall and wide enough to carry one. `gap` is the gutter between groups.
 */
export function nestedTreemap<T>(groups: readonly MapGroup<T>[], value: (item: T) => number, box: Box, { label = 18, gap = 3 }: { label?: number; gap?: number } = {}): MapLayout<T> {
  const sized = groups
    .map((group) => {
      const items = [...group.items].filter((item) => value(item) > 0).sort((a, b) => value(b) - value(a));
      return { name: group.name, items, value: items.reduce((sum, item) => sum + value(item), 0) };
    })
    .filter((group) => group.value > 0)
    .sort((a, b) => b.value - a.value);
  const layout: MapLayout<T> = { groups: [], tiles: [] };
  for (const { item: group, box: outer } of squarify(sized, box)) {
    const inner: Box = { x: outer.x, y: outer.y, w: Math.max(0, outer.w - gap), h: Math.max(0, outer.h - gap) };
    const labelled = inner.h >= label * 3 && inner.w >= 44;
    const body: Box = labelled ? { x: inner.x, y: inner.y + label, w: inner.w, h: inner.h - label } : inner;
    layout.groups.push({ name: group.name, box: inner, label: labelled ? { x: inner.x, y: inner.y, w: inner.w, h: label } : null, items: group.items });
    for (const tile of squarify(
      group.items.map((item) => ({ item, value: value(item) })),
      body,
    ))
      layout.tiles.push({ item: tile.item.item, box: tile.box });
  }
  return layout;
}

/**
 * Groups stacked one under another across the full width, for a narrow screen: each under its name, its height in
 * proportion to its total but never under `least`, so every group's name can be read. `body` is the height shared out
 * among the groups, before names and gaps; the layout's height is what they come to.
 */
export function stackedTreemap<T>(groups: readonly MapGroup<T>[], value: (item: T) => number, width: number, body: number, { label = 20, gap = 6, least = 56 }: { label?: number; gap?: number; least?: number } = {}): MapLayout<T> & { height: number } {
  const sized = groups
    .map((group) => {
      const items = [...group.items].filter((item) => value(item) > 0).sort((a, b) => value(b) - value(a));
      return { name: group.name, items, value: items.reduce((sum, item) => sum + value(item), 0) };
    })
    .filter((group) => group.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = sized.reduce((sum, group) => sum + group.value, 0);
  const layout: MapLayout<T> = { groups: [], tiles: [] };
  let y = 0;
  for (const group of sized) {
    const h = Math.max(least, Math.round((body * group.value) / total));
    const box: Box = { x: 0, y, w: width, h: label + h };
    layout.groups.push({ name: group.name, box, label: { x: 0, y, w: width, h: label }, items: group.items });
    for (const tile of squarify(
      group.items.map((item) => ({ item, value: value(item) })),
      { x: 0, y: y + label, w: width, h },
    ))
      layout.tiles.push({ item: tile.item.item, box: tile.box });
    y += label + h + gap;
  }
  return { ...layout, height: Math.max(0, y - gap) };
}

// ── The spread: a beeswarm along one figure ─────────────────────────────────

export interface Bubble {
  /** The bubble's centre. */
  cx: number;
  cy: number;
  r: number;
}

/**
 * Bubbles placed along one axis at their value's position, nudged off the centre line, alternately to either side,
 * until they touch no bubble already placed. The largest go first, so they sit nearest the line. `along` is the axis's
 * length and `across` the room to either side of the centre line; a bubble that finds no room is left out.
 */
export function beeswarm<T>(items: readonly { item: T; at: number; r: number }[], { across, pad = 1.5, step = 2 }: { across: number; pad?: number; step?: number }): { item: T; at: number; offset: number; r: number }[] {
  const order = [...items].sort((a, b) => b.r - a.r);
  const placed: { item: T; at: number; offset: number; r: number }[] = [];
  // Placed bubbles bucketed by position along the axis, so each test looks only at near neighbours.
  const maxR = order.reduce((max, entry) => Math.max(max, entry.r), 0);
  const width = Math.max(1, maxR * 2 + pad);
  const buckets = new Map<number, typeof placed>();
  const near = (at: number): typeof placed => {
    const key = Math.floor(at / width);
    return [...(buckets.get(key - 1) ?? []), ...(buckets.get(key) ?? []), ...(buckets.get(key + 1) ?? [])];
  };
  for (const entry of order) {
    const neighbours = near(entry.at);
    const fits = (offset: number): boolean =>
      Math.abs(offset) + entry.r <= across &&
      neighbours.every((other) => (other.at - entry.at) ** 2 + (other.offset - offset) ** 2 >= (other.r + entry.r + pad) ** 2);
    let found: number | null = null;
    for (let n = 0; found === null && n * step <= across; n += 1) {
      for (const offset of n === 0 ? [0] : [n * step, -n * step]) {
        if (fits(offset)) {
          found = offset;
          break;
        }
      }
    }
    if (found === null) continue;
    const bubble = { item: entry.item, at: entry.at, offset: found, r: entry.r };
    placed.push(bubble);
    const key = Math.floor(entry.at / width);
    buckets.set(key, [...(buckets.get(key) ?? []), bubble]);
  }
  return placed;
}

/**
 * Radii in proportion to the square root of each value, so a bubble's area is its value, scaled so all of them
 * together cover about `share` of the area given, and held between a least and a most.
 */
export function radii(values: readonly number[], area: number, { share = 0.16, min = 3, max = 60 }: { share?: number; min?: number; max?: number } = {}): (value: number) => number {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (total <= 0) return () => min;
  const k = Math.sqrt((share * area) / (Math.PI * total));
  return (value) => Math.max(min, Math.min(max, k * Math.sqrt(Math.max(0, value))));
}

// ── Axes ─────────────────────────────────────────────────────────────────────

/** The value at a quantile of sorted values. */
export const quantile = (sorted: readonly number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;

export interface Axis {
  /** Where a value sits along the axis, 0 to 1; outside that, it is off the axis. */
  at: (value: number) => number;
  ticks: number[];
  domain: [number, number];
}

/** Round steps covering low to high, about `count` of them. */
export function niceTicks(low: number, high: number, count = 5): { domain: [number, number]; ticks: number[] } {
  if (low === high) [low, high] = [low - 1, high + 1];
  const rough = (high - low) / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough) ?? rough;
  const domain: [number, number] = [Math.floor(low / step) * step, Math.ceil(high / step) * step];
  const ticks: number[] = [];
  for (let tick = domain[0]; tick <= domain[1] + step / 2; tick += step) ticks.push(Number(tick.toPrecision(12)));
  return { domain, ticks };
}

/**
 * An axis over the middle of the values (by default 2% to 98%): the few far beyond would squeeze everyone else into a
 * corner, so they are named rather than drawn, or pinned to the end. The trim can differ at each end, for a long tail. Market value and per-share figures run on a log
 * scale, the rest linear. `include` widens the axis to take in a value, such as zero.
 */
export function axisFor(values: readonly number[], log: boolean, { trim = 0.02, include }: { trim?: number | [number, number]; include?: number } = {}): Axis {
  const sorted = [...values].sort((a, b) => a - b);
  const [lowTrim, highTrim] = typeof trim === "number" ? [trim, trim] : trim;
  let low = quantile(sorted, lowTrim);
  let high = quantile(sorted, 1 - highTrim);
  if (include !== undefined) [low, high] = [Math.min(low, include), Math.max(high, include)];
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
  const { domain, ticks } = niceTicks(low, high);
  return { at: (value) => (value - domain[0]) / (domain[1] - domain[0]), ticks, domain };
}

// ── Colour: a stepped diverging scale around the median ─────────────────────

/** Steps either side of the centre: -4 is far below, 0 is near the centre, 4 is far above. */
export type Step = -4 | -3 | -2 | -1 | 0 | 1 | 2 | 3 | 4;

export interface ColourScale {
  /** The median of the values: the scale's neutral centre. */
  centre: number;
  /** How far from the centre the outermost step begins. */
  span: number;
  step: (value: number | null) => Step | null;
  /** The value at which each step from 1 to 4 begins, above the centre (below is the mirror). */
  bounds: number[];
}

/** Where each step begins, as a share of the span. Inside the first, a value reads as the centre. */
const STEP_AT = [0.15, 0.4, 0.7, 1];

/**
 * A scale centred on the median of the values, whose outer step begins at the farther of the 10th and 90th
 * percentiles, so about a tenth of companies at each end take the strongest colour whatever the figure's range.
 */
export function colourScale(values: readonly (number | null)[]): ColourScale | null {
  const sorted = values.filter((value): value is number => value !== null && Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length < 2) return null;
  const middle = Math.floor(sorted.length / 2);
  const centre = sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const span = Math.max(Math.abs(quantile(sorted, 0.1) - centre), Math.abs(quantile(sorted, 0.9) - centre)) || 1;
  const step = (value: number | null): Step | null => {
    if (value === null || !Number.isFinite(value)) return null;
    const t = (value - centre) / span;
    const reach = STEP_AT.filter((at) => Math.abs(t) >= at).length;
    return (Math.sign(t) * reach) as Step;
  };
  return { centre, span, step, bounds: STEP_AT.map((at) => centre + at * span) };
}
