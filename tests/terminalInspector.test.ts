import { dec8Price, peerEstimate, withDec8Peers } from "./helpers/terminalPeers";
import { historicalRows } from "./helpers/comparisons";
import dis from "@/data/demo/DIS.json";
import { dec8, historicalDcf, quoteDay, rollingDcf } from "./fixtures/dec2026";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import prices from "@/data/reference/peer-multiples.json";
import { research, terminalRows } from "@/terminal/data";
import { modelResearch, modelSnapshot } from "./helpers/modelData";
import { MetricSources } from "@/terminal/MetricSources";
import { Inspector } from "@/terminal/Inspector";
import {
  comparisonText,
  loadDetails,
  peerIssue,
  staleSnapshot,
  suggestedOmission,
  usd,
} from "@/terminal/inspectorView";
import { reviewSummary } from "@/terminal/reviewSummary";
import { METRIC_INFO, type ScreenRow } from "@/terminal/catalog";
import { displayCurrency, setDisplayCurrency } from "@/workspace/format";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());

// The saved models, whatever the published release withholds (tests/helpers/modelData.ts).
const issuer = async (ticker: string) => (await modelSnapshot()).rows.find((row) => row.ticker === ticker)!;
const render = (row: ScreenRow, field: "marketCap" | "price" = "price", date = prices.priceDate) =>
  renderToStaticMarkup(
    createElement(Inspector, {
      row,
      version: "test",
      filingsTrace: 0,
      field,
      trace: 0,
      date,
      names: {},
      cases: [],
      star: false,
      saveCase: vi.fn(),
      toggle: vi.fn(),
    }),
  );

describe("Terminal company inspector", () => {
  it("keeps saved dollar figures in USD while a separate report uses GBP", async () => {
    const row = await issuer("DIS");
    const previous = displayCurrency();
    try {
      setDisplayCurrency("GBP");
      const historical = { ...row, price: dec8Price("DIS") };
      expect(METRIC_INFO.price.format(historical.price)).toBe("$133.07");
      expect(render(historical, "price", dec8)).toContain("$133.07");
      expect(METRIC_INFO.price.format(row.price)).toBe(`$${dis.quote.price.toFixed(2)}`);
      expect(METRIC_INFO.value.format(107.7)).toBe("$107.70");
      const html = render(row);
      expect(html).toContain("Loading quote source");
      expect(html).not.toContain("Quote source unavailable");
      expect(html).toContain(`$${dis.quote.price.toFixed(2)}`);
      expect(html).not.toContain("£");
      expect(displayCurrency()).toBe("GBP");
    } finally {
      setDisplayCurrency(previous);
    }
    expect(render(await issuer("AMT"))).toContain("peer enterprise value multiple");
  }, 30000);

  it("explains specialist reviews and negative cash flows without implying an earnings loss", async () => {
    const rows = terminalRows((await modelSnapshot()).rows);
    const get = (t: string) => rows.find((r) => r.ticker === t)!;
    expect(get("VMRK").note).toContain("45 days");
    expect(reviewSummary(get("VMRK"))).toContain("reporting period");
    expect(reviewSummary(get("KKR"))).toContain("cannot be compared");
    for (const t of ["P", "MRNA"])
      expect(reviewSummary(get(t))).toBe("Review negative free cash flow throughout the forecast.");
  }, 30000);

  it("links the actual denominator filing and distinguishes adjusted and derived REIT figures", async () => {
    const rows = terminalRows((await modelSnapshot()).rows);
    const evidence = (ticker: string) =>
      renderToStaticMarkup(
        createElement(MetricSources, { row: rows.find((x) => x.ticker === ticker)!, field: "priceToFfo" }),
      );
    const pld = evidence("PLD");
    expect(pld).toContain("000119312526051453");
    expect(pld).toContain("$5.9363");
    expect(pld).toContain("2025-12-31");
    const well = evidence("WELL");
    expect(well).toContain("$2.6800");
    expect(well).toContain("$4.7484");
    expect(well).toContain("adjusts");
    expect(evidence("SBAC")).toContain("derives");
    expect(evidence("SBAC")).not.toContain("href=");
    expect(evidence("DIS")).toBe("");
    const apd = rows.find((x) => x.ticker === "APD")!;
    const annual = renderToStaticMarkup(
      createElement(MetricSources, { row: apd, field: "ebitdaGrowth", detail: await modelResearch("APD") }),
    );
    expect(annual).toContain("000000296926000050");
    expect(annual).toContain("1,545.2m USD");
  }, 30000);

  it("retains the December 8 Disney and Air Products omission examples", async () => {
    const saved = (ticker: string) => historicalRows.find(r => r.ticker === ticker)!;
    const disney = { ...await issuer("DIS"), ...saved("DIS") };
    const group = (await withDec8Peers("DIS", research))!.peers!;
    const omitted = group.sets.find(s => s.excluded === "LYV")!;
    expect(usd(disney.price)).toBe("$133.07");
    expect(usd(disney.valuation?.evEbitda)).toBe("$172.57");
    expect(group.sets[0].price).toBeCloseTo(disney.valuation!.evEbitda!, 8);
    expect(suggestedOmission(disney, group)).toBe("LYV");
    expect(usd(omitted.price)).toBe("$118.05");
    expect(comparisonText(disney, omitted.price, "Live Nation")).toBe(
      "Without Live Nation, both estimates sit below the close.",
    );
    expect(render(disney, "price", dec8).match(/\$133\.07/g)).toHaveLength(1);
    const apd = (await withDec8Peers("APD", research))!.peers!;
    const linde = apd.sets.find(s => s.excluded === "LIN")!;
    expect(suggestedOmission(saved("APD"), apd)).toBe("LIN");
    expect([apd.sets[0].n, usd(apd.sets[0].price), linde.n, usd(linde.price)])
      .toEqual([4, "$352.34", 3, "$361.46"]);
    expect(comparisonText(saved("APD"), linde.price, "Linde")).toContain("opposite sides");
  }, 30000);

  it("preserves Disney's base and reconciles every omission to the saved inputs", async () => {
    const row = await issuer("DIS");
    const group = (await modelResearch("DIS"))!.peers!;
    const { DIS } = prices.companies;
    const symbols = ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"] as const;
    const original = structuredClone(group);
    expect(usd(historicalDcf("DIS").value)).toBe("$107.70");
    expect(DIS.priceAsOf).toBe(dis.quote.asOf);
    const expected = rollingDcf("DIS", dis.quote.asOf).value;
    expect(row.valuation?.dcf).toBeCloseTo(expected, 9);
    expect(usd(row.valuation?.dcf)).toBe(`$${expected.toFixed(2)}`);
    const close = `$${dis.quote.price.toFixed(2)}`;
    expect(usd(row.price)).toBe(close);
    expect(row.valuation?.evEbitda).toBeCloseTo(peerEstimate("DIS").price, 8);
    expect(usd(row.valuation?.evEbitda)).toBe(`$${peerEstimate("DIS").price.toFixed(2)}`);
    expect(group.sets).toHaveLength(6);
    expect(suggestedOmission(row, group)).toBe("LYV");
    // Rebuild the median from full-precision saved measures independently of the comps engine.
    for (const excluded of [null, ...symbols]) {
      const set = group.sets.find((s) => s.excluded === excluded)!;
      const multiples = symbols
        .filter((t) => t !== excluded)
        .map((t) => {
          const peer = prices.companies[t];
          return (peer.price * peer.dilutedShares + peer.netDebtAndOtherClaims) / peer.ebitda;
        })
        .sort((a, b) => a - b);
      const median = multiples.length === 5 ? multiples[2] : (multiples[1] + multiples[2]) / 2;
      const estimate = (median * DIS.ebitda - DIS.netDebtAndOtherClaims) / DIS.dilutedShares;
      expect(set.n).toBe(multiples.length);
      expect(peerIssue(set, group.bridge)).toBeNull();
      expect(set.multiple).toBeCloseTo(median, 10);
      expect(set.price).toBeCloseTo(estimate, 8);
    }
    const test = group.sets.find((s) => s.excluded === "LYV")!;
    expect(usd(test.price)).toBe(`$${peerEstimate("DIS", "LYV").price.toFixed(2)}`);
    expect(comparisonText(row, test.price, "Live Nation")).toBe(
      "Without Live Nation, both estimates sit below the close.",
    );
    expect(comparisonText(row, group.sets[0].price)).toContain(
      "cash flows put the value below the close and peers put it above",
    );
    expect(group).toEqual(original);
    const screen = render(row);
    expect(screen.split(close)).toHaveLength(2);
    expect(render(row, "price", dec8)).toContain("Dec 8, 2026");
    expect(screen).toContain(quoteDay(dis.quote.asOf));
    expect(screen).toContain("/company/DIS?view=memo");
    expect(render(row, "marketCap")).toContain("USD billions");
  }, 30000);

  it("explains an APD omission that still straddles the close and keeps technical detail in evidence", async () => {
    const row = await issuer("APD");
    const group = (await modelResearch("APD"))!.peers!;
    const test = group.sets.find((s) => s.excluded === "LIN")!;
    expect(suggestedOmission(row, group)).toBe("LIN");
    expect([group.sets[0].n, usd(group.sets[0].price), test.n, usd(test.price)]).toEqual([
      4,
      `$${peerEstimate("APD").price.toFixed(2)}`,
      3,
      `$${peerEstimate("APD", "LIN").price.toFixed(2)}`,
    ]);
    expect(comparisonText(row, test.price, "Linde")).toContain("opposite sides");
    expect(reviewSummary(row)).toMatch(/Review spending and recurring costs/);
    expect(reviewSummary(row)).not.toMatch(/RECURRING_CHARGE_RULE|workspace\//);
    expect(render(row)).toContain("RECURRING_CHARGE_RULE");
  }, 30000);

  it("distinguishes equality, a genuine crossing, nonpositive results and missing inputs", async () => {
    const row = await issuer("DIS");
    expect(comparisonText(row, row.price)).toContain("matches the close");
    expect(comparisonText(row, row.price! + 0.0001)).toContain("above");
    expect(comparisonText(row, null)).toContain("unavailable");
    expect(comparisonText(row, NaN)).toContain("unavailable");
    expect(comparisonText(row, -5)).toContain("shortfall");
    expect(comparisonText({ ...row, price: 0 }, 12)).toContain("positive saved close");
    const group = (await modelResearch("TSLA"))!.peers!;
    expect(peerIssue(group.sets[0], group.bridge)).toMatch(/Only 2 eligible peers remain/);
    expect(peerIssue(group.sets[1], group.bridge)).toMatch(/Only 1 eligible peer remains/);
    expect(peerIssue(undefined, group.bridge)).toMatch(/unavailable/);
    const missing = (await modelResearch("MRNA"))!.peers!;
    expect(peerIssue(missing.sets[0], missing.bridge)).toMatch(/positive adjusted EBITDA/);
    expect(usd(null)).toBe("—");
    expect(usd(NaN)).toBe("—");
    expect(render({ ...row, valuation: { ...row.valuation!, dcf: 3 * row.price! } })).toContain("capped");
  }, 30000);

  it("labels the specialist methods and explains a withheld value without guessing one", async () => {
    expect(render(await issuer("JPM"))).toContain("Excess return");
    expect(render(await issuer("PLD"))).toContain("Net asset value (NAV)");
    const withheld = render(await issuer("IFF"));
    expect(withheld).toContain("Valuation withheld");
    expect(withheld).toContain("Food Ingredients");
    expect(withheld).not.toContain("$0.00");
    expect(withheld).not.toContain("dv-base-chart");
  }, 30000);

  it("rejects snapshot drift, mismatched issuers and missing details before a retry", async () => {
    const detail = await modelResearch("DIS");
    const ask = () => loadDetails("DIS", "expected", new AbortController().signal);
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ key: "other", results: [{ ticker: "DIS", detail }] }))
      .mockResolvedValueOnce(
        Response.json({ key: "expected", results: [{ ticker: "DIS", detail: { ...detail, ticker: "APD" } }] }),
      )
      .mockResolvedValueOnce(Response.json({ key: "expected", results: [{ ticker: "DIS", detail: null }] }))
      .mockResolvedValueOnce(Response.json({ key: "expected", results: [{ ticker: "DIS", detail }] }));
    vi.stubGlobal("fetch", request);
    await expect(ask()).rejects.toThrow(staleSnapshot);
    await expect(ask()).rejects.toThrow(staleSnapshot);
    await expect(ask()).rejects.toThrow(/verify/);
    await expect(ask()).rejects.toThrow(/verify/);
    await expect(ask()).resolves.toMatchObject({ ticker: "DIS", priceDate: prices.priceDate });
    expect(request.mock.calls.at(-1)?.[0]).toBe("/api/terminal?detail=1&symbols=DIS&snapshot=expected");
  });
});
