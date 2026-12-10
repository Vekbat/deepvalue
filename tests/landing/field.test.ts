import { describe, expect, it } from "vitest";
import { axisFor, beeswarm, colourScale, nestedTreemap, niceTicks, radii, squarify, stackedTreemap, type Box } from "@/components/landing/field";

const area = (box: Box): number => box.w * box.h;
const overlaps = (a: Box, b: Box): boolean => a.x + a.w > b.x + 1e-6 && b.x + b.w > a.x + 1e-6 && a.y + a.h > b.y + 1e-6 && b.y + b.h > a.y + 1e-6;
const inside = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x - 1e-6 && inner.y >= outer.y - 1e-6 && inner.x + inner.w <= outer.x + outer.w + 1e-6 && inner.y + inner.h <= outer.y + outer.h + 1e-6;

describe("the map's treemap", () => {
  const frame: Box = { x: 0, y: 0, w: 800, h: 500 };
  const values = [500, 300, 120, 80, 60, 40, 20, 10, 5, 1];

  it("fills the box, each item in proportion to its value, none overlapping", () => {
    const boxes = squarify(values.map((value) => ({ value })), frame);
    expect(boxes).toHaveLength(values.length);
    const total = values.reduce((a, b) => a + b, 0);
    for (const { item, box } of boxes) {
      expect(area(box) / area(frame)).toBeCloseTo(item.value / total, 6);
      expect(inside(box, frame)).toBe(true);
    }
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) expect(overlaps(boxes[i]!.box, boxes[j]!.box)).toBe(false);
    expect(boxes.reduce((sum, { box }) => sum + area(box), 0)).toBeCloseTo(area(frame), 6);
  });

  it("keeps the boxes near square, and gives none to an item without a positive value", () => {
    const boxes = squarify([...values, 0, -3, Number.NaN].map((value) => ({ value })), frame);
    expect(boxes).toHaveLength(values.length);
    const worst = Math.max(...boxes.slice(0, 5).map(({ box }) => Math.max(box.w / box.h, box.h / box.w)));
    expect(worst).toBeLessThan(3);
  });

  it("nests items in their groups, each group under its name where there is room", () => {
    const groups = [
      { name: "Big", items: [{ v: 400 }, { v: 200 }, { v: 100 }] },
      { name: "Small", items: [{ v: 50 }, { v: 25 }] },
      { name: "Empty", items: [{ v: 0 }] },
    ];
    const map = nestedTreemap(groups, (item) => item.v, frame, { label: 18, gap: 3 });
    expect(map.groups.map((group) => group.name)).toEqual(["Big", "Small"]);
    expect(map.tiles).toHaveLength(5);
    for (const group of map.groups) {
      expect(group.label).not.toBeNull();
      for (const tile of map.tiles.filter(({ item }) => group.items.includes(item))) {
        expect(inside(tile.box, group.box)).toBe(true);
        expect(tile.box.y).toBeGreaterThanOrEqual(group.box.y + 18 - 1e-6);
      }
    }
  });
});

describe("the map on a phone", () => {
  it("stacks the groups across the full width, largest first, none shorter than the least", () => {
    const groups = [
      { name: "Small", items: [{ v: 1 }] },
      { name: "Big", items: [{ v: 900 }, { v: 99 }] },
    ];
    const map = stackedTreemap(groups, (item) => item.v, 340, 600, { label: 20, gap: 8, least: 60 });
    expect(map.groups.map((group) => group.name)).toEqual(["Big", "Small"]);
    expect(map.groups.every((group) => group.box.w === 340 && group.label !== null)).toBe(true);
    expect(map.groups[1]!.box.h).toBe(20 + 60);
    expect(map.groups[1]!.box.y).toBe(map.groups[0]!.box.h + 8);
    expect(map.height).toBe(map.groups[1]!.box.y + map.groups[1]!.box.h);
    for (const group of map.groups)
      for (const tile of map.tiles.filter(({ item }) => group.items.includes(item))) expect(inside(tile.box, { ...group.box, y: group.box.y + 20, h: group.box.h - 20 })).toBe(true);
  });
});

describe("the spread's beeswarm", () => {
  it("places every bubble at its value, touching none, within the room given", () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ item: i, at: 100 + ((i * 37) % 300), r: 4 + (i % 7) }));
    const placed = beeswarm(items, { across: 200, pad: 1 });
    expect(placed).toHaveLength(items.length);
    for (const bubble of placed) {
      expect(bubble.at).toBe(items[bubble.item]!.at);
      expect(Math.abs(bubble.offset) + bubble.r).toBeLessThanOrEqual(200);
    }
    for (let i = 0; i < placed.length; i += 1)
      for (let j = i + 1; j < placed.length; j += 1) {
        const [a, b] = [placed[i]!, placed[j]!];
        expect(Math.hypot(a.at - b.at, a.offset - b.offset)).toBeGreaterThanOrEqual(a.r + b.r + 1 - 1e-6);
      }
  });

  it("puts the largest on the centre line, and leaves out what finds no room", () => {
    const placed = beeswarm(
      [
        { item: "small", at: 50, r: 5 },
        { item: "large", at: 50, r: 20 },
        ...Array.from({ length: 30 }, (_, i) => ({ item: `crowd${i}`, at: 50, r: 10 })),
      ],
      { across: 60 },
    );
    expect(placed.find((bubble) => bubble.item === "large")!.offset).toBe(0);
    expect(placed.length).toBeLessThan(32);
  });

  it("sizes bubbles by the square root of the value, held between a least and a most", () => {
    const size = radii([100, 400, 1e6], 1e8, { min: 2, max: 3000 });
    expect(size(400) / size(100)).toBeCloseTo(2, 6);
    expect(size(0)).toBe(2);
    expect(size(1e12)).toBe(3000);
  });
});

describe("axes", () => {
  it("rounds ticks to whole steps that cover the values", () => {
    const { domain, ticks } = niceTicks(-0.93, 1.42);
    expect(domain[0]).toBeLessThanOrEqual(-0.93);
    expect(domain[1]).toBeGreaterThanOrEqual(1.42);
    expect(ticks[0]).toBe(domain[0]);
    expect(ticks.at(-1)).toBe(domain[1]);
  });

  it("trims the far tails and can be made to take in zero", () => {
    const values = [...Array.from({ length: 98 }, (_, i) => i / 100 + 0.1), 50, 60];
    const axis = axisFor(values, false, { include: 0 });
    expect(axis.domain[0]).toBeLessThanOrEqual(0);
    expect(axis.at(60)).toBeGreaterThan(1);
  });
});

describe("the colour scale", () => {
  const values = Array.from({ length: 101 }, (_, i) => i - 50);

  it("centres on the median, and reaches its outer steps at the tenth of companies at each end", () => {
    const scale = colourScale([...values, null])!;
    expect(scale.centre).toBe(0);
    expect(scale.step(0)).toBe(0);
    expect(scale.step(41)).toBe(4);
    expect(scale.step(-41)).toBe(-4);
    expect(scale.step(20)).toBe(2);
    expect(scale.step(null)).toBeNull();
  });

  it("moves its centre with the values, so the same figure can sit either side", () => {
    const low = colourScale(values.map((value) => value - 30))!;
    expect(low.centre).toBe(-30);
    expect(low.step(0)).toBeGreaterThan(0);
  });

  it("needs two values to be a scale", () => {
    expect(colourScale([1, null])).toBeNull();
  });
});
