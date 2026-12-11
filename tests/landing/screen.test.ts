import { describe, expect, it } from "vitest";
import {
  activeScreen,
  applyScreen,
  clearFilters,
  DEFAULT_QUERY,
  filterRows,
  isFiltered,
  median,
  missingReason,
  parseQuery,
  SCREENS,
  sortRows,
  summarise,
  writeQuery,
  type ScreenRow,
} from "@/components/landing/screen";

const row = (ticker: string, change: Partial<ScreenRow> = {}): ScreenRow => ({
  ticker,
  name: ticker,
  sector: "Information Technology",
  group: "Semiconductors",
  kind: "operating",
  state: "open",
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

const ROWS: ScreenRow[] = [
  row("AAA"),
  row("BBB", { sector: "Health Care", group: "Biotechnology", marketCap: 5e9, value: 80, gap: -0.2, evEbitda: 30, growth: 0.2 }),
  row("CCC", { state: "lens", note: "A regulated utility", sector: "Utilities", group: "Electric Utilities", value: null, method: "Comparables", gap: null, marketCap: 250e9 }),
  row("DDD", { state: "review", evEbitda: null, priceEarnings: null, priceToBook: 0.8 }),
  row("EEE", {
    kind: "bank",
    state: "closed",
    note: "Data being prepared",
    sector: "Financials",
    group: "Diversified Banks",
    price: null,
    marketCap: null,
    value: null,
    method: null,
    gap: null,
    evEbitda: null,
    priceEarnings: null,
    growth: null,
    margin: null,
    priceToBook: null,
    dividendYield: null,
    returnOnEquity: null,
  }),
];

describe("the table's view in the address", () => {
  it("is empty for the plain view, and reads back what it wrote", () => {
    expect(writeQuery(DEFAULT_QUERY)).toBe("");
    const view = {
      ...DEFAULT_QUERY,
      sectors: ["health-care", "utilities"],
      industry: "biotechnology",
      cap: "large" as const,
      value: "above" as const,
      book: "below" as const,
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
    const view = parseQuery("?sort=nonsense&cap=huge&value=sideways&book=above&ev=a-b&x=wrong&compare=a,b,c,d,e,a&view=pie&colour=hue&size=huge");
    expect(view).toEqual({ ...DEFAULT_QUERY, compare: ["A", "B", "C", "D"] });
  });

  it("reads an address written when the value was the DCF, and writes the value's own", () => {
    const old = parseQuery("?dcf=above&sort=dcf&x=dcf&y=gap");
    expect(old).toMatchObject({ value: "above", sort: "value", x: "value", y: "gap" });
    expect(writeQuery(old)).toBe("value=above&sort=value&x=value&y=gap");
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
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, value: "below" }).map((entry) => entry.ticker)).toEqual(["BBB"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, value: "above" }).map((entry) => entry.ticker)).toEqual(["AAA", "DDD"]);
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
    expect(sortRows(open, "value", true).map((entry) => entry.ticker)).toEqual(["AAA", "DDD", "BBB", "CCC"]);
    expect(sortRows(open, "value", false).map((entry) => entry.ticker)).toEqual(["BBB", "AAA", "DDD", "CCC"]);
    expect(sortRows(open, "name", true).map((entry) => entry.ticker)).toEqual(["DDD", "CCC", "BBB", "AAA"]);
  });

  it("takes the median of the figures there are, and counts the values above the price", () => {
    expect(median([3, null, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([null])).toBeNull();
    const summary = summarise(filterRows(ROWS, DEFAULT_QUERY));
    expect(summary).toMatchObject({ count: 4, withValue: 3, valueAbove: 2 });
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
    expect(filterRows(ROWS, applyScreen(DEFAULT_QUERY, "value-above")).map((entry) => entry.ticker)).toEqual(["AAA", "DDD"]);
  });

  it("keep, below book value, only companies priced under their book value per share", () => {
    expect(SCREENS.map((screen) => screen.label)).toContain("Below book value");
    const below = applyScreen({ ...DEFAULT_QUERY, sectors: ["energy"] }, "below-book");
    expect(below).toMatchObject({ sectors: [], book: "below" });
    expect(activeScreen(below)).toBe("below-book");
    expect(filterRows(ROWS, below).map((entry) => entry.ticker)).toEqual(["DDD"]);
    // At book exactly, or with no book to measure against, a company is not below it.
    const edge = [row("ATB", { priceToBook: 1 }), row("NOB", { priceToBook: null }), row("UND", { priceToBook: 0.99 })];
    expect(filterRows(edge, below).map((entry) => entry.ticker)).toEqual(["UND"]);
    // Until a bank opens, a view of banks below book is empty, not filled with zeros.
    expect(filterRows(ROWS, { ...below, closed: true, sectors: ["financials"] })).toEqual([]);
    expect(isFiltered(below)).toBe(true);
    expect(clearFilters(below).book).toBeNull();
  });
});

describe("companies of different kinds", () => {
  const BANK = row("BNK", {
    kind: "bank",
    sector: "Financials",
    group: "Diversified Banks",
    value: 210,
    method: "Excess return",
    gap: 0.05,
    evEbitda: null,
    priceEarnings: 12,
    growth: null,
    margin: null,
    priceToBook: 1.8,
    dividendYield: 0.025,
    returnOnEquity: 0.16,
  });

  it("leave a missing EV / EBITDA out of the screens, the medians and the sort, never as a zero", () => {
    const rows = [...ROWS, BANK];
    // Under 20x EBITDA: a bank has no EBITDA multiple, so it is neither under nor over.
    expect(filterRows(rows, applyScreen(DEFAULT_QUERY, "growth-at-a-price")).map((entry) => entry.ticker)).not.toContain("BNK");
    expect(filterRows(rows, { ...DEFAULT_QUERY, evEbitda: { min: null, max: 1000 } }).map((entry) => entry.ticker)).not.toContain("BNK");
    expect(sortRows(filterRows(rows, DEFAULT_QUERY), "evEbitda", false).at(-1)?.evEbitda).toBeNull();
    expect(summarise([row("A", { evEbitda: 10 }), row("B", { evEbitda: 20 }), BANK]).medians.evEbitda).toBe(15);
  });

  it("count a kind's own value against the price beside the DCFs", () => {
    expect(summarise([row("A"), BANK])).toMatchObject({ withValue: 2, valueAbove: 2 });
    expect(filterRows([BANK], { ...DEFAULT_QUERY, value: "above" })).toHaveLength(1);
  });

  it("say why a figure a kind lacks is a dash", () => {
    expect(missingReason(BANK, "evEbitda")).toBe("No EV / EBITDA: a bank, lender or broker-dealer is not valued on its EBITDA");
    expect(missingReason(BANK, "margin")).toMatch(/^Not measured for a bank/);
    expect(missingReason({ ...BANK, value: null, gap: null }, "value")).toBe("Excess return gives no positive value on its starting assumptions");
    expect(missingReason(row("OPR", { evEbitda: null }), "evEbitda")).toBe("No EV / EBITDA: EBITDA is not positive");
    expect(missingReason(ROWS[2]!, "value")).toMatch(/different lens/);
  });
});
