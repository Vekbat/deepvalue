import { dec8Inputs } from "./helpers/terminalPeers";
import apd from "@/data/demo/APD.json";
import lin from "@/data/demo/LIN.json";
import ppg from "@/data/demo/PPG.json";
import { universeEntry } from "@/data/universe";
import disSaved from "@/data/demo/DIS.json";
import iffSaved from "@/data/demo/IFF.json";
import { dec8, historicalDcf, quoteDay, rollingDcf } from "./fixtures/dec2026";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type Snapshot } from "@/terminal/data";
import { modelSnapshot } from "./helpers/modelData";
import { analyze, examplePositions, importHoldings, parseHolding, shareText } from "@/terminal/holdings";
import { ExampleBasket } from "@/terminal/Portfolio";
import { crossings } from "@/terminal/Controls";
import Inbox from "@/terminal/Inbox";
import { initial } from "@/terminal/filters";
import { fresh, prefs, type Prefs } from "@/terminal/preferences";

vi.mock("server-only", () => ({}));
let data: Snapshot;
// The saved models, whatever the published release withholds (tests/helpers/modelData.ts).
beforeAll(async () => {
  const saved = await modelSnapshot();
  data = { ...saved, rows: saved.rows.filter((r) => ["APD", "DIS", "IFF", "LIN", "PPG"].includes(r.ticker)) };
}, 30_000);
const shock = { shockTicker: "LIN", shock: -0.1, targetTicker: "", target: 0 };
const quiet = { ...shock, shockTicker: "", shock: 0 };
const row = (ticker: string) => data.rows.find((r) => r.ticker === ticker)!;
function inbox(overrides: Partial<Prefs>, rows = data.rows, date = data.date) {
  const p = prefs.parse({ ...fresh, ...overrides });
  return renderToStaticMarkup(
    createElement(Inbox, {
      p,
      patch: vi.fn(),
      data: { ...data, rows, date },
      run: vi.fn(),
      groups: {},
      restoreScreen: vi.fn(),
    }),
  );
}

describe("Portfolio preview and model exposure", () => {
  it("reproduces the December 8 APD and LIN review exposure", () => {
    // Quotes and coverage from demo and universe/companies.json at 682cdeea3.
    const rows = [
      { ...row("APD"), price: 310.55, state: "review" as const },
      { ...row("LIN"), price: 517.4, state: "review" as const },
      { ...row("PPG"), price: 122.79, state: "open" as const },
    ];
    const html = renderToStaticMarkup(createElement(ExampleBasket, { rows, add: vi.fn() }));
    expect(html).toContain("$950.74");
    expect(html).toContain("54.42%");
    expect(html).toContain("87.08%");
    const report = analyze(examplePositions(rows), rows, shock)!;
    expect(report.total).toBeCloseTo(950.74, 10);
    expect(report.impact).toBeCloseTo(-51.74, 10);
    expect(report.reviewAmount).toBeCloseTo(310.55 + 517.4, 10);
  });

  it("previews the actual saved example before adding anything and keeps shocks independent", () => {
    const add = vi.fn();
    const html = renderToStaticMarkup(createElement(ExampleBasket, { rows: data.rows, add }));
    expect(add).not.toHaveBeenCalled();
    expect(html).toContain("Illustrative basket");
    const quotes = [apd.quote, lin.quote, ppg.quote];
    const total = quotes.reduce((sum, q) => sum + q.price, 0);
    const pct = (amount: number) => (amount / total).toLocaleString("en-US", { style: "percent", maximumFractionDigits: 2 });
    const reviewAmount = quotes.filter(q => universeEntry(q.ticker)!.state === "covered-with-review")
      .reduce((sum, q) => sum + q.price, 0);
    for (const quote of quotes) {
      expect(quote.asOf).toBe(data.date);
      expect(row(quote.ticker).price).toBe(quote.price);
      expect(html).toContain(pct(quote.price));
    }
    expect(html).toContain(total.toLocaleString("en-US", { style: "currency", currency: "USD" }));
    expect(html).toContain(`Under review <strong class="${reviewAmount ? "pf-caution" : ""}">${pct(reviewAmount)}</strong>`);
    const sample = examplePositions(data.rows);
    expect(sample).toEqual(["APD", "LIN", "PPG"].map((ticker) => ({ ticker, shares: 1 })));
    const report = analyze(sample, data.rows, shock)!;
    expect(report.total).toBeCloseTo(total, 10);
    expect(report.impact).toBeCloseTo(-0.1 * lin.quote.price, 10);
    expect(report.reviewAmount).toBeCloseTo(reviewAmount, 10);
    expect(report.sectors[0][0]).toBe("Materials");
    expect(report.sectors[0][1]).toBeCloseTo(1, 10);
    expect(report.concentration).toBeCloseTo(quotes.reduce((sum, q) => sum + q.price ** 2, 0) / total ** 2, 10);
    expect(report.positions.reduce((sum, p) => sum + p.trade, 0)).toBeCloseTo(0, 10);
    expect(report.uncoveredAmount).toBe(0);
    expect(analyze(sample, data.rows, quiet)?.gap).toBe(report.gap);
  });

  it("keeps a withheld issuer in market and review weights but excludes it from the gap", () => {
    const held = importHoldings("ticker,shares\nDIS,1\nIFF,2", data.rows, []);
    const report = analyze(held, data.rows, quiet)!;
    const historical = [
      { ...row("DIS"), price: 133.07, value: historicalDcf("DIS").value, state: "open" as const },
      { ...row("IFF"), price: 82.44, value: null, state: "review" as const },
    ];
    const prior = analyze(held, historical, quiet)!;
    expect(prior.total).toBeCloseTo(133.07 + 2 * 82.44, 10);
    expect(prior.coveredAmount).toBe(133.07);
    expect(prior.uncoveredAmount).toBe(164.88);
    expect(prior.uncovered).toBeCloseTo(164.88 / (133.07 + 2 * 82.44), 10);
    expect(prior.review).toBeCloseTo(prior.uncovered, 10);
    expect(prior.gap).toBeCloseTo(107.70067698796822 / 133.07 - 1, 10);

    const price = disSaved.quote.price;
    const withheld = 2 * iffSaved.quote.price;
    expect(data.date).toBe(disSaved.quote.asOf);
    expect(data.date).toBe(iffSaved.quote.asOf);
    expect(report.total).toBeCloseTo(price + withheld, 10);
    expect(report.coveredAmount).toBe(price);
    expect(report.uncoveredAmount).toBe(withheld);
    expect(report.uncovered).toBeCloseTo(withheld / (price + withheld), 10);
    expect(report.review).toBeCloseTo(report.uncovered, 10);
    expect(report.gap).toBeCloseTo(rollingDcf("DIS", disSaved.quote.asOf).value / price - 1, 10);
    expect(report.positions[1].modelGap).toBeNull();
    expect(analyze([held[1]], data.rows, quiet)).toMatchObject({ covered: 0, uncovered: 1, gap: null });
    expect(analyze([held[0]], [{ ...row("DIS"), value: NaN }], quiet)).toMatchObject({ covered: 0, gap: null });
    expect(() => analyze(held, [row("DIS")], quiet)).toThrow("cannot be marked");
  });

  it("blocks an incomplete sample and keeps tiny fractional shares editable and re-importable", () => {
    const partial = data.rows.filter((r) => r.ticker !== "LIN");
    expect(() => examplePositions(partial)).toThrow("saved universe");
    const html = renderToStaticMarkup(createElement(ExampleBasket, { rows: partial, add: vi.fn() }));
    expect(html).toContain("Example unavailable");
    expect(html).not.toContain("Try one share");
    expect(() => parseHolding("LIN", "1", [{ ...row("LIN"), price: Infinity }])).toThrow("quote");
    const position = parseHolding("PPG", ".000000125", data.rows);
    expect(importHoldings("ticker,shares\nPPG," + shareText(position.shares), data.rows, [])).toEqual([position]);
  });
});

describe("Research inbox", () => {
  it("distinguishes an absent checkpoint, an unchanged checkpoint and expired screen membership", () => {
    const start = inbox({});
    expect(start).toContain("No baseline yet");
    expect(start).toContain("Freeze current results");
    expect(start).not.toContain("0 changes");
    const resumed = inbox({
      checkpoint: data,
      screens: [{ name: "Debt screen", filter: initial, columns: ["leverage"] }],
    });
    expect(resumed).toContain("0 changes");
    expect(resumed).toContain("No saved membership");
    expect(resumed).not.toContain("No baseline yet");
  });

  it("shows dated, actionable deltas without hiding missing or sub-cent values", () => {
    const changes: Partial<Prefs> = {
      checkpoint: {
        date: "2026-12-01",
        key: "earlier",
        rows: [
          { ...row("APD"), price: 291.02, value: 86.33 },
          { ...row("IFF"), value: 81.92, method: "DCF" },
          { ...row("PPG"), ticker: "OLD" },
        ],
      },
      notes: [{ ticker: "APD", version: "earlier", body: "Review spending targets" }],
      cases: [
        {
          ticker: "APD",
          snapshot: "earlier",
          date: "2026-12-01",
          bear: null,
          base: 87,
          bull: 94,
          stress: null,
          name: "Base study",
        },
      ],
    };
    // Keep a genuine sub-cent movement even when the current headline moves by dollars.
    const frozen = data.rows.map((r) => r.ticker === "APD"
      ? { ...r, price: dec8Inputs.APD.price, value: historicalDcf("APD").value } : r);
    const historical = inbox(changes, frozen, dec8);
    expect(historical).toContain("Dec 8, 2026");
    expect(historical).toContain("$310.55");
    expect(historical).toContain("$86.326714");
    const html = inbox(changes);
    const now = rollingDcf("APD", apd.quote.asOf).value;
    expect(data.date).toBe(apd.quote.asOf);
    expect(row("APD").value).toBeCloseTo(now, 9);
    for (const text of [
      "Dec 1, 2026",
      quoteDay(apd.quote.asOf),
      "$291.02",
      "$" + apd.quote.price.toFixed(2),
      "$" + now.toFixed(now.toFixed(2) === "86.33" ? 6 : 2),
      "$81.92",
      "—",
      "New coverage",
      "Left coverage",
      "Open APD",
      "Review spending targets",
      "Resolve",
      "Base study",
      "$87.00",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("Open OLD");
  });

  it("shows precise negative changes, handles bad dates and blocks missing watchlists", () => {
    const dis = row("DIS");
    const html = inbox(
      {
        checkpoint: { key: "earlier", date: "2026-99-99", rows: [{ ...dis, value: -1.002 }] },
        screens: [{ name: "Missing", filter: { ...initial, scope: "List · Energy" }, columns: ["price"] }],
      },
      [{ ...dis, value: -1.003 }],
    );
    expect(html).toContain("−$1.002000");
    expect(html).toContain("−$1.003000");
    expect(html).not.toContain("$-");
    expect(html).toContain("Date unavailable");
    expect(html).toContain('disabled="">Missing');
    expect(html).toContain("original watchlist is unavailable");
  });

  it("uses the same split test for legacy and current screens, even with review filters", () => {
    for (const filter of [
      { ...initial, scope: "Method gaps" },
      { ...initial, position: "split" as const },
    ]) {
      const html = inbox({
        screens: [
          { name: "Disagreements", filter: { ...filter, hideReview: true }, columns: ["price"], members: ["LIN"] },
        ],
      });
      expect(html).toContain("Entered · 1");
      expect(html).toContain("DIS →");
      expect(html).toContain("Left · 1");
      expect(html).toContain("LIN →");
      expect(html).not.toContain("APD →");
    }
  });

  it("checks scaled thresholds on load and excludes equality, missing values and invalid data", () => {
    const alert = { ticker: "DIS", field: "growth" as const, anchor: 6, limit: 5.9, direction: "below" as const };
    for (const growth of [0.059, 0.06, null, NaN, Infinity])
      expect(crossings([alert], [{ ...row("DIS"), growth }])[0].crossed).toBe(false);
    expect(crossings([alert], [{ ...row("DIS"), growth: 0.05899999 }])[0].crossed).toBe(true);
    const alerts: Partial<Prefs> = {
      alerts: [
        { ticker: "PPG", field: "marketCap", anchor: 26000, limit: 27000, direction: "above", date: "2026-12-01" },
        { ticker: "IFF", field: "value", anchor: 84, limit: 80, direction: "below" },
      ],
    };
    const marketCap = dec8Inputs.PPG.price * dec8Inputs.PPG.dilutedShares;
    const historical = inbox(alerts, data.rows.map(r => r.ticker === "PPG" ? { ...r, marketCap } : r), dec8);
    for (const text of ["Dec 8, 2026", "Crossed · PPG", "$27,000.00m", "$27,124.31m"])
      expect(historical).toContain(text);
    const html = inbox(alerts);
    const current = ppg.quote.price * 220900000;
    expect(row("PPG").marketCap).toBe(current);
    for (const text of [
      "checked on load",
      current > 27e9 ? "Crossed · PPG" : "Watching · PPG",
      "$27,000.00m",
      "$" + (current / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "m",
      "Dec 1, 2026",
      quoteDay(apd.quote.asOf),
      "Acknowledge",
      "Open PPG",
      "Unavailable · IFF",
      "Date unavailable",
    ])
      expect(html).toContain(text);
  });
});
