import { describe, expect, it } from "vitest";
import { chartLayout, mapLayout, spreadLayout } from "@/components/landing/arrange";
import { DEFAULT_QUERY, type ScreenRow } from "@/components/landing/screen";

const row = (ticker: string, change: Partial<ScreenRow> = {}): ScreenRow => ({
  ticker,
  name: ticker,
  sector: "Information Technology",
  group: "Semiconductors",
  kind: "operating",
  state: "open",
  featured: false,
  netDebtToEbitda: 2.5,
  offHigh: -0.25,
  note: null,
  price: 100,
  marketCap: 60e9,
  value: 110,
  method: "DCF",
  gap: 0.1,
  evEbitda: 15,
  priceEarnings: 20,
  growth: 0.05,
  margin: 0.3,
  priceToBook: 4,
  dividendYield: 0.01,
  returnOnEquity: 0.15,
  ...change,
});

// A spread of companies across a few sub-industries, with figures that vary.
const many = Array.from({ length: 120 }, (_, i) =>
  row(`T${i}`, {
    group: ["Semiconductors", "Systems Software", "Application Software"][i % 3]!,
    marketCap: (5 + ((i * 37) % 200)) * 1e9,
    gap: ((i * 13) % 80) / 100 - 0.4,
    evEbitda: 4 + ((i * 7) % 60),
    priceEarnings: 6 + ((i * 11) % 90),
    growth: ((i * 5) % 40) / 100 - 0.1,
  }),
);

describe("a single company", () => {
  it("still has a place on the spread and on the chart", () => {
    const one = [row("ONE")];
    expect(spreadLayout(one, 1200, DEFAULT_QUERY).tiles.size).toBe(1);
    expect(chartLayout(one, 1200, DEFAULT_QUERY).tiles.size).toBe(1);
  });

  it("is left off a log axis when its multiple is nothing or less, and counted as missing", () => {
    const query = { ...DEFAULT_QUERY, colour: "evEbitda" as const };
    const layout = spreadLayout([row("NEG", { evEbitda: -3 }), row("POS", { evEbitda: 12 })], 1200, query);
    expect(layout.tiles.has("NEG")).toBe(false);
    expect(layout.spread!.missing).toBe(1);
  });
});

describe("zooming the map into one sector", () => {
  it("groups the sector's companies by sub-industry, and names them as such", () => {
    const query = { ...DEFAULT_QUERY, sectors: ["information-technology"] };
    const layout = mapLayout(many, 1200, query);
    expect(new Set(layout.labels.map((label) => label.name))).toEqual(new Set(["Semiconductors", "Systems Software", "Application Software"]));
    expect(layout.labels.every((label) => label.kind === "industry")).toBe(true);
  });

  it("groups by sector otherwise", () => {
    const layout = mapLayout([...many.slice(0, 10), row("HC", { sector: "Health Care", group: "Biotechnology", marketCap: 300e9 })], 1200, DEFAULT_QUERY);
    expect(layout.labels.every((label) => label.kind === "sector")).toBe(true);
  });
});

describe("the spread", () => {
  it("finds every company a place, in both sizes", () => {
    for (const size of ["cap", "equal"] as const)
      for (const width of [320, 1200]) {
        const layout = spreadLayout(many, width, { ...DEFAULT_QUERY, size });
        expect(layout.spread!.crowded).toBe(0);
        expect(layout.tiles.size).toBe(many.length);
      }
  });
});

describe("the chart", () => {
  it("names a few of the outermost points when there are too many for logos", () => {
    const layout = chartLayout(many, 1200, DEFAULT_QUERY);
    expect(layout.chart!.names.length).toBeGreaterThan(0);
    expect(layout.chart!.names.length).toBeLessThanOrEqual(8);
    for (const name of layout.chart!.names) expect(layout.tiles.has(name.key)).toBe(true);
  });

  it("counts the companies in each quarter around the medians", () => {
    const layout = chartLayout(many, 1200, DEFAULT_QUERY);
    const { upperLeft, upperRight, lowerLeft, lowerRight } = layout.chart!.quarters!;
    expect(upperLeft + upperRight + lowerLeft + lowerRight).toBe(layout.tiles.size);
  });

  it("eases logos that would cover one another apart", () => {
    const crowd = Array.from({ length: 6 }, (_, i) => row(`C${i}`, { evEbitda: 10 + i * 0.01, priceEarnings: 20 + i * 0.01 }));
    const layout = chartLayout([...crowd, row("FAR", { evEbitda: 40, priceEarnings: 80 })], 1200, DEFAULT_QUERY);
    const boxes = crowd.map((company) => layout.tiles.get(company.ticker)!.box);
    const spread = Math.max(...boxes.map((box) => box.x)) - Math.min(...boxes.map((box) => box.x)) + Math.max(...boxes.map((box) => box.y)) - Math.min(...boxes.map((box) => box.y));
    expect(spread).toBeGreaterThan(10);
  });
});
