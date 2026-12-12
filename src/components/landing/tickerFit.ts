import type { Box } from "./field";

/**
 * Bisect each sector in market cap order. Keep enough columns × rows on
 * both sides of a cut for every remaining symbol, even beside a mega cap.
 * This is a reading layout. The separate market cap view uses squarify.
 */
export function fitTickers<T extends { value: number }>(items: readonly T[], box: Box, cell: Pick<Box, "w" | "h">) {
  const tiles: { item: T; box: Box }[] = [];
  if (!items.length || box.w <= 0 || box.h <= 0) return tiles;

  // Use the largest feasible minimum cell in a particularly tight sector.
  let scale = 0;
  for (let cols = 1; cols <= items.length; cols++) {
    const rows = Math.ceil(items.length / cols);
    scale = Math.max(scale, Math.min(1, box.w / (cols * cell.w), box.h / (rows * cell.h)));
    if (scale === 1) break;
  }
  const minW = cell.w * scale;
  const minH = cell.h * scale;
  const sums = [0];
  for (const item of items) sums.push(sums.at(-1)! + item.value);

  function split(start: number, end: number, rect: Box) {
    if (end - start === 1) {
      tiles.push({ item: items[start]!, box: rect });
      return;
    }
    const { x, y, w, h } = rect;
    const across = w / minW >= h / minH;
    const length = across ? w : h;
    const step = across ? minW : minH;
    // Tolerate sub-pixel rounding when a cut lands exactly on the minimum.
    const cross = Math.floor((across ? h / minH : w / minW) + 1e-8);
    const total = sums[end]! - sums[start]!;
    let cut = start + 1;
    let extent = length / 2;
    let best = Infinity;
    for (let i = start + 1; i < end; i++) {
      const low = Math.ceil((i - start) / cross) * step;
      const high = length - Math.ceil((end - i) / cross) * step;
      if (low > high + 1e-6) continue;
      const desired = length * (sums[i]! - sums[start]!) / total;
      const actual = Math.max(low, Math.min(high, desired));
      const score = Math.abs(actual - length / 2) + Math.abs(actual - desired);
      if (score < best) {
        cut = i;
        extent = actual;
        best = score;
      }
    }
    split(start, cut, across ? { x, y, w: extent, h } : { x, y, w, h: extent });
    split(cut, end, across ? { x: x + extent, y, w: w - extent, h } : { x, y: y + extent, w, h: h - extent });
  }
  split(0, items.length, box);
  return tiles;
}

// Conservative advances for Archivo semibold with the map's tracking.
// Work in ems so measuring hundreds of live elements never forces layout.
function advance(c: string) {
  if (c === "W") return 0.95;
  if (c === "M") return 0.85;
  if ("GOQ".includes(c)) return 0.79;
  if ("I.-".includes(c)) return 0.34;
  if ("FJLT".includes(c)) return 0.63;
  return 0.74;
}

export function tickerStyle(ticker: string, { w, h }: Box) {
  const ems = Array.from(ticker).reduce((sum, c) => sum + advance(c), 0);
  const room = (w - 5) / ems;
  if (h < 14 || room < 7.5) return null;
  const ideal = Math.min(31, Math.max(11, Math.sqrt(w * h) * 0.235), h * 0.45);
  const fontSize = Math.max(10, Math.floor(Math.min(ideal, room)));
  const fontStretch = room >= fontSize ? "100%" : room >= 8.8 ? "87.5%" : "75%";
  return { fontSize, fontStretch };
}
