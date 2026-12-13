import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bookChange, FilterPanel, filterChips, modelValueChange, rangeChange } from "@/components/landing/ScreenFilters";
import { Screen } from "@/components/landing/CompanyScreen";
import { ScreenField } from "@/components/landing/ScreenField";
import {
  activeScreen,
  applyScreen,
  clearFilters,
  COLOUR_METRICS,
  DEFAULT_QUERY,
  defaultCompany,
  METRIC_INFO,
  filterRows,
  isFiltered,
  marketCapChange,
  median,
  missingReason,
  parseQuery,
  SCREENS,
  sortRows,
  summarise,
  writeQuery,
  type ColourMetric,
  type ScreenRow,
} from "@/components/landing/screen";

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

const ROWS: ScreenRow[] = [
  row("AAA"),
  row("BBB", { sector: "Health Care", group: "Biotechnology", marketCap: 5e9, value: 80, gap: -0.2, evEbitda: 30, growth: 0.2 }),
  row("CCC", { state: "lens", note: "A regulated utility", sector: "Utilities", group: "Electric Utilities", value: null, method: "Comparables", gap: null, marketCap: 550e9 }),
  row("DDD", { state: "review", evEbitda: null, priceEarnings: null, priceToBook: 0.8 }),
  row("EEE", {
    kind: "bank",
    state: "closed",
    netDebtToEbitda: null,
    offHigh: null,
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
      growthMin: -0.0525,
      kind: "insurer" as const,
      gap: { min: -0.255, max: 0.1 },
      priceToBook: { min: 0.5, max: 1.5 },
      marginMin: -0.073,
      roeMin: 0.2,
      yieldMin: 0.03,
      netDebtToEbitdaMax: -0.8,
      offHighMax: -0.15,
      featured: true,
      columns: "income" as const,
      search: "Oil & Gas",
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
    const view = parseQuery("?sort=nonsense&cap=huge&kind=wrong&gapMax=NaN&roe=abc&yield=%25&leverage=Infinity&pb=oops&value=sideways&book=above&ev=a-b&x=wrong&compare=a,b,c,d,e,a&view=pie&colour=hue&size=huge");
    expect(view).toEqual({ ...DEFAULT_QUERY, compare: ["A", "B", "C", "D"] });
  });

  it.each([[35, 35e9], [12.5, 12.5e9], [8.2, 8.2e9]])("round trips a $%sbn ceiling in dollars and exposes one removable chip", (billions, dollars) => {
    const query = parseQuery(`?capMax=${billions}`);
    expect(query).toEqual({ ...DEFAULT_QUERY, marketCapMax: dollars });
    expect(writeQuery(query)).toBe(`capMax=${billions}`);
    const chips = filterChips(query, ROWS);
    expect(chips).toEqual([{ label: `Market Cap ≤ $${billions}bn`, clear: { marketCapMax: null }, source: "drawer" }]);
    expect(writeQuery({ ...query, ...chips[0].clear })).toBe("");
  });

  it("replaces the previous Market Cap choice and ignores invalid ceilings", () => {
    const band = parseQuery("cap=mega");
    const ceiling = parseQuery("capMax=35");
    expect({ ...band, ...marketCapChange(35e9) }).toEqual(ceiling);
    expect({ ...ceiling, ...marketCapChange("mega") }).toEqual(band);
    expect(parseQuery("cap=mega&capMax=35")).toEqual(ceiling);
    for (const invalid of ["", "0", "-1", "NaN", "Infinity", "35bn", "1e305"]) {
      expect(parseQuery(`cap=mega&capMax=${invalid}`), invalid).toEqual(band);
    }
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
  it("includes the exact Market Cap ceiling and excludes missing and larger caps", () => {
    const rows = [35e9 - 1, 35e9, 35e9 + 1, null].map((marketCap, i) => row(String(i), { marketCap }));
    expect(filterRows(rows, parseQuery("capMax=35"))).toEqual(rows.slice(0, 2));
  });

  it("keeps toolbar chips removable without counting them as drawer controls", () => {
    const toolbar = parseQuery("sector=utilities,health-care&review=0&q=oil");
    const chips = filterChips(toolbar, ROWS);
    expect(chips.map(({ label }) => label)).toEqual(["Utilities", "Health Care", "Verified only", "Search “oil”"]);
    expect(chips.every(({ source }) => source === "toolbar")).toBe(true);
    const all = parseQuery([
      "industry=biotechnology&cap=mid&kind=operating&featured=1&all=1",
      "value=above&book=below&gapMin=0&gapMax=20&ev=5-30&pe=6-12&pb=0.3-1",
      "growth=0&margin=10&roe=15&yield=0&leverage=0&offHigh=-20",
      "review=0&q=oil&sector=health-care",
    ].join("&"));
    const drawer = (rows: ScreenRow[]) => filterChips(all, rows).filter(({ source }) => source === "drawer");
    expect(drawer(ROWS)).toHaveLength(21);
    expect(drawer(ROWS.filter((r) => r.state !== "closed"))).toHaveLength(20);
  });

  it("replaces even a legacy review filter with exactly three inclusive Deep Value bounds", () => {
    const query = applyScreen(parseQuery("review=0"), "deep-value");
    expect(filterChips(query, ROWS).map(({ label }) => label)).toEqual([
      "Model vs. Price ≥ +20%", "Model vs. Price ≤ +100%", "P / E ≤ 18x",
    ]);
    const candidates = [0.1999, 0.2, 1, 1.0001].map((gap, i) => row(String(i), { gap, priceEarnings: 18, state: "review" }));
    candidates.push(row("HIGH", { gap: 0.5, priceEarnings: 18.01 }));
    expect(filterRows(candidates, query)).toEqual(candidates.slice(1, 3));
  });

  it("omits review controls and ranks only measured, unflagged companies when at least eight qualify", () => {
    const eligible = Array.from({ length: 8 }, (_, i) => row(`Stock${i}`, { gap: i / 10 }));
    const extra = [row("High", { state: "review", gap: 4 }), row("Low", { state: "review", gap: -1 }), row("Missing", { gap: null })];
    const render = (rows: ScreenRow[]) => renderToStaticMarkup(createElement(Screen, { rows: [...rows, ...extra], priceDate: null }));
    const html = render(eligible);
    expect(html).not.toMatch(/Include review|Under review|market-review|review-key|data-review|Verified only/i);
    expect([...html.matchAll(/title="Follow (Stock\d|High|Low)"/g)].map((match) => match[1])).toEqual([
      "Stock7", "Stock6", "Stock5", "Stock0", "Stock1", "Stock2",
    ]);
    expect(render(eligible.slice(1))).not.toContain("field-extremes");
  });

  it.each([0, 0.1])("lets the latest model direction or gap limit win at ±%s", (limit) => {
    const downside = { ...DEFAULT_QUERY, value: "below" as const, gap: { min: -0.2, max: -limit } };
    const upside = { ...DEFAULT_QUERY, value: "above" as const, gap: { min: limit, max: 0.2 } };
    expect(modelValueChange(downside, "above")).toEqual({ value: "above", gap: { min: -0.2, max: null } });
    expect(modelValueChange(upside, "below")).toEqual({ value: "below", gap: { min: null, max: 0.2 } });
    expect(rangeChange(downside, "gap", "min", limit)).toEqual({ value: null, gap: { min: limit, max: -limit } });
    expect(rangeChange(upside, "gap", "max", -limit)).toEqual({ value: null, gap: { min: limit, max: -limit } });
  });

  it.each([1, 1.1])("lets the latest below-book choice or P / B floor win at %sx", (min) => {
    const query = { ...DEFAULT_QUERY, priceToBook: { min, max: 2 } };
    expect(bookChange(query, true)).toEqual({ book: "below", priceToBook: { min: null, max: 2 } });
    const belowBook = parseQuery("book=below&pb=-2");
    expect(rangeChange(belowBook, "priceToBook", "min", min)).toEqual({ book: null, priceToBook: { min, max: 2 } });
  });

  it("keeps compatible and open bounds and leaves unrelated multiples alone", () => {
    const query = parseQuery("value=above&gapMin=-5&gapMax=5&book=below&pb=0.9-2");
    for (const value of ["above", "below", null] as const) expect(modelValueChange(query, value)).toEqual({ value });
    expect(bookChange(query, true)).toEqual({ book: "below" });
    expect(bookChange(query, false)).toEqual({ book: null });
    expect(rangeChange(query, "gap", "max", null)).toEqual({ gap: { min: -0.05, max: null } });
    expect(rangeChange(query, "gap", "min", 0)).toEqual({ gap: { min: 0, max: 0.05 } });
    expect(rangeChange(query, "priceToBook", "min", 0.99)).toEqual({ priceToBook: { min: 0.99, max: 2 } });
    expect(rangeChange(query, "priceEarnings", "min", 10)).toEqual({ priceEarnings: { min: 10, max: null } });
  });

  it("leaves out the companies that do not open, unless asked to list them", () => {
    expect(filterRows(ROWS, DEFAULT_QUERY).map((entry) => entry.ticker)).toEqual(["AAA", "BBB", "CCC", "DDD"]);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, closed: true })).toHaveLength(5);
    expect(filterRows(ROWS, { ...DEFAULT_QUERY, review: false }).map((entry) => entry.ticker)).not.toContain("DDD");
  });

  it("narrows by sector, industry, Market Cap and model value against price", () => {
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

describe("rendered screening controls", () => {
  it("shows the ceiling in billions and counts alternative bands without it", () => {
    const panel = renderToStaticMarkup(createElement(FilterPanel, { rows: ROWS, query: parseQuery("capMax=35"), set: () => undefined }));
    expect(panel).toMatch(/aria-label="Market Cap at most \$bn"[^>]*value="35"/);
    expect(panel).toContain("Any Market Cap (4)");
    expect(panel).toContain("$500bn and above (1)");
  });

  it("only offers to list unavailable companies when there are any", () => {
    const panel = (rows: ScreenRow[]) => renderToStaticMarkup(
      createElement(FilterPanel, { rows, query: DEFAULT_QUERY, set: () => undefined }),
    );
    expect(panel(ROWS)).toContain("List the 1 company that does not open");
    expect(panel(ROWS.filter((r) => r.state !== "closed"))).not.toContain("List the");
  });

  it.each(["map", "spread", "chart"] as const)("orders the legend by increasing value in %s, keeping cheaper multiples and lower leverage teal", (mode) => {
    const rows = [-0.9, -0.7, -0.2, -0.1, 0.5].map((gap, i) => {
      const multiple = 10 + i * 5;
      return row(String(i), { gap, evEbitda: multiple, priceEarnings: multiple, priceToBook: multiple, netDebtToEbitda: multiple });
    });
    const render = (colour: ColourMetric) => renderToStaticMarkup(createElement(ScreenField, {
      mode, rows, universe: rows, query: { ...DEFAULT_QUERY, colour, view: mode }, onQuery: () => undefined,
    }));
    const parity = render("gap");
    expect(parity).toContain("0% at market price · outer bands at ±50%");
    expect(parity).toContain('title="≤ −50.0%: 2 companies"');
    expect(parity).toContain('title="≥ +50.0%: 1 company"');
    for (const metric of COLOUR_METRICS) {
      const html = render(metric);
      const inverted = ["evEbitda", "priceEarnings", "priceToBook", "netDebtToEbitda"].includes(metric);
      const colours = [...html.matchAll(/field-swatch" style="background:var\(--map-([\w-]+)\)/g)].map((match) => match[1]);
      const ramp = ["lo-4", "lo-3", "lo-2", "lo-1", "mid", "hi-1", "hi-2", "hi-3", "hi-4"];
      expect(colours, metric).toEqual(inverted ? ramp.reverse() : ramp);
      if (inverted) {
        const noun = metric === "netDebtToEbitda" ? "leverage" : "multiple";
        const low = html.indexOf('title="≤ 10.0x: 1 company"');
        const high = html.indexOf('title="≥ 30.0x: 1 company"');
        expect(html.indexOf(`Lower ${noun}`)).toBeGreaterThanOrEqual(0);
        expect(low).toBeGreaterThan(html.indexOf(`Lower ${noun}`));
        expect(high).toBeGreaterThan(low);
        expect(html.indexOf(`Higher ${noun}`)).toBeGreaterThan(high);
      }
    }
  });
});

describe("analyst screens", () => {
  const candidate = row("VAL", { name: "Useful Example", featured: true, priceToBook: 0.9, netDebtToEbitda: -0.8 });
  const missing = row("NA", {
    gap: null, priceToBook: null, growth: null, margin: null, returnOnEquity: null,
    dividendYield: null, netDebtToEbitda: null, offHigh: null, evEbitda: null, priceEarnings: null,
  });
  const match = (search: string) => filterRows([candidate, missing], parseQuery(search)).map(({ ticker }) => ticker);

  it("includes the boundaries of numeric thresholds and leaves missing values out", () => {
    for (const search of [
      "gapMin=10&gapMax=10", "pb=0.9-0.9", "ev=15-15", "pe=20-20", "growth=5", "margin=30", "roe=15",
      "yield=1", "leverage=-0.8", "offHigh=-25", "featured=1", "value=above", "book=below",
    ]) expect(match(search), search).toEqual(["VAL"]);
    for (const search of [
      "gapMax=-20", "gapMin=11", "pb=1-", "pb=-0.8", "growth=6", "margin=31", "roe=16", "yield=2",
      "leverage=-1", "offHigh=-26", "value=below", "gapMin=10&gapMax=-10",
    ]) expect(match(search), search).toEqual([]);
    expect(filterRows(ROWS, parseQuery("value=below&gapMax=-20")).map((r) => r.ticker)).toEqual(["BBB"]);
    expect(filterRows([row("AT", { gap: 0 })], parseQuery("value=above"))).toEqual([]);
    expect(filterRows([row("AT", { gap: 0 })], parseQuery("value=below"))).toEqual([]);
  });

  it("filters company types and searches ticker, name, sector and sub-industry in place", () => {
    const rows = [candidate, row("RE", { kind: "reit" }), row("FIN", { kind: "bank", state: "review" })];
    expect(filterRows(rows, parseQuery("kind=bank"))).toEqual([rows[2]]);
    expect(filterRows(rows, parseQuery("kind=specialist&review=0"))).toEqual([rows[1]]);
    expect(filterRows(rows, parseQuery("kind=operating"))).toEqual([candidate]);
    expect(match("q=vAl")).toEqual(["VAL"]);
    expect(match("q=EXAMPLE")).toEqual(["VAL"]);
    expect(match("q=Semicon")).toEqual(["VAL", "NA"]);
    expect(match("q=technology")).toEqual(["VAL", "NA"]);
  });

  it("includes exact decimal cutoffs without rounding a close miss into a match", () => {
    const exact = row("AT", { offHigh: 80 / 100 - 1, growth: 0.099, gap: 0.082 });
    const miss = { ...exact, ticker: "ABOVE", offHigh: 80.01 / 100 - 1 };
    const limits = parseQuery("growth=9.9&offHigh=-20&gapMin=8.2&gapMax=8.2");
    expect(filterRows([exact, miss], limits)).toEqual([exact]);
    expect(parseQuery(writeQuery(limits))).toEqual(limits);
    const tiny = { ...DEFAULT_QUERY, priceToBook: { min: 1e-7, max: 1.5 } };
    expect(parseQuery(writeQuery(tiny))).toEqual(tiny);
  });

  it("clears one limit per chip and drops an industry that no longer belongs to a selected sector", () => {
    const query = parseQuery("sector=information-technology,health-care,health-care&industry=semiconductors&gapMin=-20&gapMax=10&review=0");
    const chips = filterChips(query, ROWS);
    expect(query.sectors).toEqual(["information-technology", "health-care"]);
    expect(chips.find((chip) => chip.label === "Information Technology")?.clear).toEqual({ sectors: ["health-care"], industry: null });
    expect(chips.find((chip) => chip.label === "Health Care")?.clear).toEqual({ sectors: ["information-technology"], industry: "semiconductors" });
    expect(chips.find((chip) => chip.label.includes("≥"))?.clear).toEqual({ gap: { min: null, max: 0.1 } });
    expect(chips.find((chip) => chip.label.includes("≤"))?.clear).toEqual({ gap: { min: -0.2, max: null } });
    expect(chips.find((chip) => chip.label === "Verified only")?.clear).toEqual({ review: true });
  });

  it("keeps typed cutoffs in a URL and removes every filter without losing columns or compare", () => {
    const query = parseQuery("view=table&columns=income&compare=AAA&gapMin=-8.25&margin=15.75&pb=0.5-1.1&offHigh=-10&kind=bank&q=a&featured=1");
    expect(parseQuery(writeQuery(query))).toEqual(query);
    expect(writeQuery(clearFilters(query))).toBe("columns=income&compare=AAA&view=table");
    for (const screen of SCREENS) {
      const applied = parseQuery(writeQuery(applyScreen(query, screen.id)));
      expect(activeScreen(applied)).toBe(screen.id);
      expect(isFiltered(applied)).toBe(true);
      expect(isFiltered(clearFilters(applied))).toBe(false);
    }
  });

  it("prefers a clean featured default and handles filtered and empty universes", () => {
    const microsoft = row("MSFT", { featured: true });
    const large = row("BIG", { featured: true, marketCap: 800e9 });
    const review = row("AMZN", { featured: true, state: "review", marketCap: 900e9 });
    expect(defaultCompany([review, large, microsoft])).toBe(microsoft);
    expect(defaultCompany([candidate, { ...microsoft, state: "review" }, large])).toBe(large);
    expect(defaultCompany([missing, review])).toBe(missing);
    expect(defaultCompany([])).toBeUndefined();
  });

  it("formats net cash and drawdowns with an explicit sign, preserving zero and missing", () => {
    expect([2.4, -0.8, null].map(METRIC_INFO.netDebtToEbitda.format)).toEqual(["2.4x", "−0.8x", "—"]);
    expect([-0.142, 0, null].map(METRIC_INFO.offHigh.format)).toEqual(["−14.2%", "0.0%", "—"]);
    expect(missingReason(missing, "offHigh")).toMatch(/52-week high/);
    expect(missingReason(missing, "netDebtToEbitda")).toMatch(/positive LTM EBITDA/);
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
  it.each([
    ["lbo", ["Operating (DCF / Comps)", "Market Cap ≤ $35bn", "EV / EBITDA ≤ 12x", "P / E ≤ 25x", "EBITDA margin ≥ 20%", "Net Debt / EBITDA ≤ 3x"]],
    ["garp", ["EV / EBITDA ≤ 20x", "P / E ≤ 25x", "Revenue growth ≥ 15%", "ROE ≥ 15%", "Net Debt / EBITDA ≤ 3x"]],
    ["income", ["Model vs. Price ≥ +10%", "P / E ≤ 20x", "Dividend yield ≥ 3%"]],
    ["quality", ["Revenue growth ≥ 8%", "EBITDA margin ≥ 25%", "ROE ≥ 20%", "Net Debt / EBITDA ≤ 2.5x"]],
  ] as const)("exposes every %s rule as a removable drawer chip", (id, labels) => {
    const query = applyScreen(DEFAULT_QUERY, id);
    const chips = filterChips(query, ROWS);
    expect(chips.map(({ label }) => label)).toEqual(labels);
    expect(chips.every(({ source }) => source === "drawer")).toBe(true);
    expect(chips.reduce((view, chip) => ({ ...view, ...chip.clear }), query)).toEqual(DEFAULT_QUERY);
  });

  it("clear the other filters, set their own, and show as on until a filter changes", () => {
    const start = { ...DEFAULT_QUERY, sectors: ["energy"], sort: "gap" as const, view: "spread" as const };
    const screened = applyScreen(start, "garp");
    expect(screened).toMatchObject({ sectors: [], growthMin: 0.15, evEbitda: { min: null, max: 20 }, sort: "gap", view: "spread" });
    expect(activeScreen(screened)).toBe("garp");
    expect(activeScreen({ ...screened, colour: "margin", compare: ["AAA"] })).toBe("garp");
    expect(activeScreen({ ...screened, cap: "mega" })).toBeNull();
    expect(activeScreen(DEFAULT_QUERY)).toBeNull();
    expect(filterRows(ROWS, parseQuery("?value=above")).map((entry) => entry.ticker)).toEqual(["AAA", "DDD"]);
  });

  it("keep, below book value, only companies priced under their book value per share", () => {
    const below = parseQuery("?book=below");
    expect(writeQuery(below)).toBe("book=below");
    expect(activeScreen(below)).toBeNull();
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
    expect(filterRows(rows, applyScreen(DEFAULT_QUERY, "garp")).map((entry) => entry.ticker)).not.toContain("BNK");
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
