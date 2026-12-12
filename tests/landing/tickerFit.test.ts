import { beforeAll, describe, expect, it, vi } from "vitest";
import { mapLayout } from "@/components/landing/arrange";
import { DEFAULT_QUERY, filterRows, parseQuery, sortRows, writeQuery, type ScreenRow } from "@/components/landing/screen";
import { screenRows } from "@/components/landing/screenData";
import { fitTickers, tickerStyle } from "@/components/landing/tickerFit";

vi.mock("server-only", () => ({}));

describe("market map label density", () => {
  let saved: ScreenRow[];
  // The shared demo fixture runs the valuation engines for the entire index.
  beforeAll(async () => {
    saved = await screenRows();
  }, 30_000);

  it("fits the saved index at laptop, desktop and phone widths without hiding or overlapping symbols", () => {
    const rows = sortRows(filterRows(saved, DEFAULT_QUERY), "marketCap", true);
    expect(rows.length).toBe(500);
    for (const width of [328, 358, 398, 640, 722, 793, 876, 945, 997, 1046, 1171]) {
      const touch = [328, 358, 398, 722, 793].includes(width);
      const { tiles, height } = mapLayout(rows, width, DEFAULT_QUERY, touch);
      expect(tiles.size).toBe(rows.length);
      expect([...tiles].filter(([ticker, { box }]) => !tickerStyle(ticker, box))).toEqual([]);
      const boxes = [...tiles.values()].map(({ box }) => box);
      expect(boxes.every(({ x, y, w, h }) => x >= 0 && y >= 0 && x + w <= width && y + h <= height)).toBe(true);
      if (touch) expect(boxes.every(({ w, h }) => w >= 24 && h >= 24)).toBe(true);
      const overlap = boxes.some((a, i) => boxes.some((b, j) =>
        j > i && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y,
      ));
      expect(overlap).toBe(false);
    }
  });

  it("keeps adjustable sizing in shared URLs, including an explicit market cap choice", () => {
    expect(parseQuery("").size).toBe("fit");
    for (const size of ["fit", "cap", "equal"] as const) {
      expect(parseQuery(writeQuery({ ...DEFAULT_QUERY, size })).size).toBe(size);
    }
  });

  it("gives every company enough space even if one dominates a sector", () => {
    const items = Array.from({ length: 24 }, (_, i) => ({ value: i ? 1 : 10000 }));
    const tiles = fitTickers(items, { x: 10, y: 20, w: 240, h: 120 }, { w: 40, h: 24 });
    expect(tiles).toHaveLength(items.length);
    expect(tiles.every(({ box }) => box.w >= 40 && box.h >= 24)).toBe(true);
    expect(tiles.reduce((area, { box }) => area + box.w * box.h, 0)).toBeCloseTo(240 * 120, 6);
    expect(fitTickers([], { x: 0, y: 0, w: 0, h: 0 }, { w: 40, h: 24 })).toEqual([]);
  });

  it("keeps cap proportions intact and only includes missing caps in equal mode", () => {
    const [sample] = saved;
    const rows = [100, 10, null].map((marketCap, i) => ({ ...sample!, marketCap, ticker: String(i) }));
    const cap = mapLayout(rows, 1000, { ...DEFAULT_QUERY, size: "cap" });
    const area = (ticker: string) => {
      const { w, h } = cap.tiles.get(ticker)!.box;
      return (w + 1) * (h + 1); // Restore the gutter before comparing weights.
    };
    expect(area("0") / area("1")).toBeCloseTo(10, 8);
    expect(cap.tiles.has("2")).toBe(false);
    expect(mapLayout(rows, 1000, DEFAULT_QUERY).tiles.has("2")).toBe(false);
    expect(mapLayout(rows, 1000, { ...DEFAULT_QUERY, size: "equal" }).tiles.has("2")).toBe(true);
  });

  it("allows narrow symbols while omitting labels too large to display in full", () => {
    const box = { x: 0, y: 0, w: 20, h: 18 };
    expect(tickerStyle("I", box)?.fontSize).toBeGreaterThanOrEqual(10);
    expect(tickerStyle("WW", box)?.fontSize).toBeGreaterThanOrEqual(10);
    expect(tickerStyle("WWW", box)).toBeNull();
    expect(tickerStyle("BRK-B", { ...box, w: 60, h: 10 })).toBeNull();
  });
});
