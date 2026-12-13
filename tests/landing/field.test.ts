import { describe, expect, it } from "vitest";
import { axisFor, beeswarm, colourScale, gapScale, metricScale, nearestTowards, nestedTreemap, niceTicks, placeLabels, radii, separate, squarify, stackedTreemap, type Box } from "@/components/landing/field";
import { COLOUR_METRICS } from "@/components/landing/screen";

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

describe("the smallest groups on the map", () => {
  it("are given a least share of the area, and named as raised", () => {
    const groups = [
      { name: "Big", items: [1000] },
      { name: "Tiny", items: [1] },
    ];
    const plain = nestedTreemap(groups, (value) => value, { x: 0, y: 0, w: 400, h: 300 });
    const raised = nestedTreemap(groups, (value) => value, { x: 0, y: 0, w: 400, h: 300 }, { least: 0.05 });
    const area = (layout: typeof plain) => {
      const box = layout.groups.find((group) => group.name === "Tiny")!.box;
      return box.w * box.h;
    };
    expect(area(raised)).toBeGreaterThan(area(plain) * 10);
    expect(raised.raised).toEqual(["Tiny"]);
    expect(plain.raised).toEqual([]);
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

  it("measures each side of the median on its own, so a long tail above does not wash out the side below", () => {
    // Below the median the values sit close; above, they run ten times as far.
    const skewed = [...Array.from({ length: 50 }, (_, i) => -(i + 1)), 0, ...Array.from({ length: 50 }, (_, i) => (i + 1) * 10)];
    const scale = colourScale(skewed)!;
    expect(scale.centre).toBe(0);
    expect(scale.above).toBeGreaterThan(scale.below * 5);
    expect(scale.step(-41)).toBe(-4);
    expect(scale.step(410)).toBe(4);
    expect(scale.step(-20)).toBe(-2);
    expect(scale.step(200)).toBe(2);
  });

  it("gives each step its range, open at the two ends", () => {
    const scale = colourScale(values)!;
    expect(scale.range(-4)[0]).toBeNull();
    expect(scale.range(4)[1]).toBeNull();
    const [low, high] = scale.range(0);
    expect(low!).toBeLessThan(0);
    expect(high!).toBeGreaterThan(0);
    // The steps meet: one's top is the next one's bottom.
    expect(scale.range(1)[1]).toBe(scale.range(2)[0]);
    for (const step of [-3, -1, 0, 2, 3] as const) {
      const [from, to] = scale.range(step);
      expect(scale.step((from! + to!) / 2)).toBe(step);
    }
  });

  it("borrows the other side's reach where one side has no spread", () => {
    const flat = colourScale([5, 5, 5, 5, 5, 5, 6, 8, 12, 20])!;
    expect(flat.below).toBeGreaterThan(0);
    expect(flat.step(-5)).toBeLessThan(0);
  });
});

describe("moving between tiles with the arrow keys", () => {
  const boxes: [string, Box][] = [
    ["left", { x: 0, y: 40, w: 20, h: 20 }],
    ["right", { x: 80, y: 40, w: 20, h: 20 }],
    ["up", { x: 40, y: 0, w: 20, h: 20 }],
    ["down", { x: 40, y: 80, w: 20, h: 20 }],
    ["far right", { x: 200, y: 40, w: 20, h: 20 }],
    ["up and right", { x: 75, y: 0, w: 20, h: 20 }],
  ];
  const from: Box = { x: 40, y: 40, w: 20, h: 20 };

  it("goes to the nearest tile in the direction pressed, preferring one in line", () => {
    expect(nearestTowards(from, "right", boxes)).toBe("right");
    expect(nearestTowards(from, "left", boxes)).toBe("left");
    expect(nearestTowards(from, "up", boxes)).toBe("up");
    expect(nearestTowards(from, "down", boxes)).toBe("down");
  });

  it("goes nowhere past the edge", () => {
    expect(nearestTowards({ x: 200, y: 40, w: 20, h: 20 }, "right", boxes.filter(([key]) => key !== "far right"))).toBeNull();
  });
});

describe("easing overlapping points apart", () => {
  it("moves points that overlap until they do not, and leaves apart ones where they are", () => {
    const points = [
      { x: 100, y: 100, r: 10 },
      { x: 104, y: 100, r: 10 },
      { x: 300, y: 300, r: 10 },
    ];
    const out = separate(points, { most: 20 });
    expect(Math.hypot(out[0]!.x - out[1]!.x, out[0]!.y - out[1]!.y)).toBeGreaterThanOrEqual(20);
    expect(out[2]).toEqual({ x: 300, y: 300 });
  });

  it("never moves a point further than it is allowed from where it belongs", () => {
    const points = Array.from({ length: 12 }, () => ({ x: 50, y: 50, r: 8 }));
    const out = separate(points, { most: 6 });
    for (const point of out) expect(Math.hypot(point.x - 50, point.y - 50)).toBeLessThanOrEqual(6 + 1e-9);
  });
});

describe("naming points on a chart", () => {
  const plot: Box = { x: 0, y: 0, w: 400, h: 300 };

  it("puts each name beside its point, inside the plot, without two names overlapping", () => {
    const candidates = [
      { key: "A", text: "AAPL", x: 100, y: 100, r: 4 },
      { key: "B", text: "MSFT", x: 104, y: 102, r: 4 },
      { key: "C", text: "NVDA", x: 395, y: 150, r: 4 },
    ];
    const names = placeLabels(candidates, candidates, plot);
    expect(names.length).toBeGreaterThanOrEqual(2);
    const c = names.find((name) => name.key === "C");
    // Too near the right edge to sit after its point, so it sits before it.
    expect(c?.anchor).toBe("end");
    const boxes = names.map((name) => {
      const w = name.text.length * 6.6;
      const x = name.anchor === "start" ? name.x : name.x - w;
      return { x, y: name.y - 13, w, h: 13 };
    });
    for (let i = 0; i < boxes.length; i += 1)
      for (let j = i + 1; j < boxes.length; j += 1) {
        const [a, b] = [boxes[i]!, boxes[j]!];
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
  });
});

describe("value relative to market price", () => {
  it("keeps zero neutral and preserves missing values", () => {
    expect([null, NaN, 0, -0.049, 0.049].map(gapScale.step)).toEqual([null, null, 0, 0, 0]);
  });

  it("uses symmetric bands for the legend and map, including their boundaries", () => {
    expect([-0.7, -0.5, -0.30, -0.15, -0.05, 0.05, 0.15, 0.30, 0.50, 0.75].map(gapScale.step)).toEqual([-4, -4, -3, -2, -1, 1, 2, 3, 4, 4]);
    expect(gapScale.range(-4)).toEqual([null, -0.5]);
    expect(gapScale.range(0)).toEqual([-0.05, 0.05]);
    expect(gapScale.range(4)).toEqual([0.5, null]);
  });
});

describe("the shared market color scale", () => {
  it.each(COLOUR_METRICS)("covers %s in ascending order with contiguous legend ranges", (metric) => {
    const scale = metricScale(metric, [1, 5, 10, 11, 40, null])!;
    const ranges = scale.steps.map(scale.range);
    expect(ranges).toHaveLength(9);
    expect(ranges[0][0]).toBeNull();
    expect(ranges.at(-1)![1]).toBeNull();
    for (const [i, [low, high]] of ranges.entries()) {
      if (i) expect(low).toBe(ranges[i - 1][1]);
      if (low !== null && high !== null) {
        expect(low).toBeLessThan(high);
        expect(scale.step((low + high) / 2)).toBe(scale.steps[i]);
      }
    }
  });

  it("locks Map, Spread and Chart to price parity even when their cohort is mostly below it", () => {
    const values = [-0.9, -0.75, -0.4, -0.2, -0.1, 0.15, 0.5];
    expect(colourScale(values)!.step(-0.1)).toBeGreaterThan(0);
    expect(metricScale("gap", values)).toBe(gapScale);
    expect(metricScale("gap", [-0.1])!.step(-0.1)).toBe(-1);
  });

  it.each(["evEbitda", "priceEarnings", "priceToBook", "netDebtToEbitda"] as const)(
    "makes low %s teal, with numeric legend bounds that map back to the same step",
    (metric) => {
      const values = Array.from({ length: 41 }, (_, i) => i < 20 ? i : (i - 20) * 10 + 20);
      const scale = metricScale(metric, values)!;
      expect([null, 0, 20, 220].map(scale.step)).toEqual([null, 4, 0, -4]);
      expect(scale.range(4)).toEqual([null, 4]);
      expect(scale.range(-4)).toEqual([180, null]);
      for (const value of values) {
        const [low, high] = scale.range(scale.step(value)!);
        expect(value).toBeGreaterThanOrEqual(low ?? -Infinity);
        expect(value).toBeLessThanOrEqual(high ?? Infinity);
      }
    },
  );

  it("colors a stock nearer its high teal, preserving the negative drawdown sign", () => {
    const scale = metricScale("offHigh", [-0.75, -0.2, 0])!;
    expect(scale.step(0)).toBe(4);
    expect(scale.step(-0.75)).toBe(-4);
  });
});
