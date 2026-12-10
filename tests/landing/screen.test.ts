import { describe, expect, it } from "vitest";
import { activeScreen, applyScreen, clearFilters, DEFAULT_QUERY, filterRows, isFiltered, median, parseQuery, sortRows, summarise, writeQuery, type ScreenRow } from "@/components/landing/screen";

const row = (ticker: string, change: Partial<ScreenRow> = {}): ScreenRow => ({
  ticker,
  name: ticker,
  sector: "Information Technology",
  group: "Semiconductors",
  state: "open",
  note: null,
  price: 100,
  marketCap: 60e9,
  dcf: 110,
  gap: 0.1,
  evEbitda: 15,
  priceEarnings: 20,
  growth: 0.05,
  margin: 0.3,
  ...change,
});

const ROWS: ScreenRow[] = [
  row("AAA"),
  row("BBB", { sector: "Health Care", group: "Biotechnology", marketCap: 5e9, dcf: 80, gap: -0.2, evEbitda: 30, growth: 0.2 }),
  row("CCC", { state: "lens", note: "A regulated utility", sector: "Utilities", group: "Electric Utilities", dcf: null, gap: null, marketCap: 250e9 }),
  row("DDD", { state: "review", evEbitda: null, priceEarnings: null }),
  row("EEE", { state: "closed", note: "Not covered: a bank", sector: "Financials", price: null, marketCap: null, dcf: null, gap: null, evEbitda: null, priceEarnings: null, growth: null, margin: null }),
];

describe("the table's view in the address", () => {
  it("is empty for the plain view, and reads back what it wrote", () => {
    expect(writeQuery(DEFAULT_QUERY)).toBe("");
    const view = {
      ...DEFAULT_QUERY,
      sectors: ["health-care", "utilities"],
      industry: "biotechnology",
      cap: "large" as const,
      dcf: "above" as const,
      evEbitda: { min: 5, max: 20 },
      priceEarnings: { min: null, max: 30 },
      growthMin: -0.05,
      review: false,
      closed: true,
      sort: "evEbitda" as const,
      descending: false,
      compare: ["NVDA", "AMD"],
      x: "margin" as const,
      y: "gap" as const,
      view: "chart" as const,
      colour: "growth" as const,
      size: "equal" as const,
    };
    expect(parseQuery(writeQuery(view))).toEqual(view);
  });

  it("leaves at its default what it cannot read, and keeps at most four to compare", () => {
    const view = parseQuery("?sort=nonsense&cap=huge&dcf=sideways&ev=a-b&x=wrong&compare=a,b,c,d,e,a&view=pie&colour=hue&size=huge");
    expect(view).toEqual({ ...DEFAULT_QUERY, compare: ["A", "B", "C", "D"] });
  });

  it("sorts words from A and figures from the largest unless told otherwise", () => {
    expect(parseQuery("?sort=name").descending).toBe(false);
    expect(parseQuery("?sort=growth").descending).toBe(true);
    expect(parseQuery("?sort=growth&dir=asc").descending).toBe(false);
    expect(writeQuery({ ...DEFAULT_QUERY, sort: "name", descending: false })).toBe("sort=name");
  });
});

describe("filtering", () => {
  it("leaves out the companies that do not open, unless asked to list them", () => {
    expect(filterRows(ROWS, DEFAULT_QUERY).map((entry) => entry.ticker)).toEqual(["AAA", "BBB", "CCC", "DDD"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, closed: true })).toHaveLength(5);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, review: false }).map((entry) => entry.ticker)).not.toContain("DDD");
  });

  it("narrows by sector, industry, market value and the DCF against the price", () => {
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, sectors: ["health-care", "utilities"] }).map((entry) => entry.ticker)).toEqual(["BBB", "CCC"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, industry: "semiconductors" }).map((entry) => entry.ticker)).toEqual(["AAA", "DDD"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, cap: "mega" }).map((entry) => entry.ticker)).toEqual(["CCC"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, cap: "small" }).map((entry) => entry.ticker)).toEqual(["BBB"]);
    // A company with no DCF is neither above nor below the price.
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, dcf: "below" }).map((entry) => entry.ticker)).toEqual(["BBB"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, dcf: "above" }).map((entry) => entry.ticker)).toEqual(["AAA", "DDD"]);
  });

  it("leaves out a company with no figure once a range is set on it", () => {
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, evEbitda: { min: 10, max: 20 } }).map((entry) => entry.ticker)).toEqual(["AAA", "CCC"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, growthMin: 0.1 }).map((entry) => entry.ticker)).toEqual(["BBB"]);
  });

  it("clears the filters but keeps the sort, the comparison and the chart", () => {
    const view = { ...DEFAULT_QUERY, sectors: ["utilities"], growthMin: 0.1, review: false, sort: "growth" as const, compare: ["AAA"], view: "chart" as const };
    expect(isFiltered(view)).toBe(true);
    const cleared = clearFilters(view);
    expect(isFiltered(cleared)).toBe(false);
    expect(cleared).toMatchObject({ sort: "growth", compare: ["AAA"], view: "chart" });
    expect(isFiltered({ ...DEFAULT_QUERY, sort: "name", closed: true })).toBe(false);
  });
});

describe("sorting and the medians", () => {
  it("puts a company with no figure last whichever way the column runs", () => {
    const open = filterRows(ROWS, DEFAULT_QUERY);
    expect(sortRows(open, "dcf", true).map((entry) => entry.ticker)).toEqual(["AAA", "DDD", "BBB", "CCC"]);
    expect(sortRows(open, "dcf", false).map((entry) => entry.ticker)).toEqual(["BBB", "AAA", "DDD", "CCC"]);
    expect(sortRows(open, "name", true).map((entry) => entry.ticker)).toEqual(["DDD", "CCC", "BBB", "AAA"]);
  });

  it("takes the median of the figures there are, and counts the DCFs above the price", () => {
    expect(median([3, null, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([null])).toBeNull();
    const summary = summarise(filterRows(ROWS, DEFAULT_QUERY));
    expect(summary).toMatchObject({ count: 4, withDcf: 3, dcfAbove: 2 });
    expect(summary.medians.evEbitda).toBe(15);
  });
});

describe("ready-made screens", () => {
  it("clear the other filters, set their own, and show as on until a filter changes", () => {
    const start = { ...DEFAULT_QUERY, sectors: ["energy"], sort: "gap" as const, view: "spread" as const };
    const screened = applyScreen(start, "growth-at-a-price");
    expect(screened).toMatchObject({ sectors: [], growthMin: 0.2, evEbitda: { min: null, max: 20 }, sort: "gap", view: "spread" });
    expect(activeScreen(screened)).toBe("growth-at-a-price");
    expect(activeScreen({ ...screened, colour: "margin", compare: ["AAA"] })).toBe("growth-at-a-price");
    expect(activeScreen({ ...screened, cap: "mega" })).toBeNull();
    expect(activeScreen(DEFAULT_QUERY)).toBeNull();
    expect(filterRows(ROWS, applyScreen(DEFAULT_QUERY, "dcf-above")).map((entry) => entry.ticker)).toEqual(["AAA", "DDD"]);
  });
});
