import { peerEstimate, withDec8Peers } from "./helpers/terminalPeers";
import apdSaved from "@/data/demo/APD.json";
import dowSaved from "@/data/demo/DOW.json";
import { dec8, quoteDay } from "./fixtures/dec2026";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Charts, { chartPeriods, chartScale, fiscal, indexSeries } from "@/terminal/Charts";
import { ResearchDesk } from "@/terminal/ResearchDesk";
import { ResearchEvidence, type Study } from "@/terminal/ResearchEvidence";
import { loadCompanies, researchSymbols, reviewReplacement, type Company } from "@/terminal/linkedResearch";
import { validatePlan } from "@/ai/researchPlan";
import { research } from "@/terminal/data";
import { modelResearch, modelSnapshot } from "./helpers/modelData";
import { staleSnapshot } from "@/terminal/inspectorView";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());

const checked = ["ALB", "CF", "DD", "DOW"];
// The saved models, whatever the published release withholds (tests/helpers/modelData.ts).
async function scope(symbols: string[]) {
  const { rows, key, date } = await modelSnapshot();
  return { rows, version: key, date, symbols };
}
async function company(ticker: string): Promise<Company> {
  const { rows } = await modelSnapshot();
  return { ...rows.find((row) => row.ticker === ticker)!, detail: (await modelResearch(ticker))! };
}

describe("Linked Charts and Research", () => {
  it("keeps checked order, an explicit single issuer, and an empty selection without adding a peer", async () => {
    const onSymbolsChange = vi.fn();
    for (const symbols of [checked, ["APD"], []]) {
      const props = { ...(await scope(symbols)), onSymbolsChange };
      const charts = renderToStaticMarkup(createElement(Charts, props));
      const review = renderToStaticMarkup(createElement(ResearchDesk, props));
      expect(review).toContain('value="' + symbols.join(" ") + '"');
      if (symbols.length > 1)
        expect(Array.from(charts.matchAll(/aria-label="Remove ([A-Z]+)"/g), (m) => m[1])).toEqual(symbols);
      else if (symbols.length) expect(charts).toContain('aria-label="APD"');
      else for (const page of [charts, review]) expect(page).toContain("Choose a company");
      expect(review).not.toContain("APD LIN");
      expect(review).not.toContain("Send paid request");
    }
    expect(onSymbolsChange).not.toHaveBeenCalled();
  }, 30000);

  it("normalizes separators and case while preserving repeated and excess tickers for validation", () => {
    const plan = { industry: null, frequency: "annual", steps: ["history"] };
    const universe = new Set([...checked, "APD"]);
    expect(researchSymbols("  alb, cf DD  Dow ")).toEqual(checked);
    for (const text of ["", "APD, apd", "ALB CF DD DOW APD", "ALB, PRIVATE"]) {
      expect(validatePlan({ ...plan, symbols: researchSymbols(text) }, universe)).toBeNull();
    }
  });

  it("offers the existing slots for a single new ticker in any position without committing a change", () => {
    for (let i = 0; i <= checked.length; i++) {
      const edited = [...checked];
      edited.splice(i, 0, "APD");
      const replacement = reviewReplacement(checked, edited);
      expect(replacement?.incoming).toBe("APD");
      expect(replacement?.choices.map((c) => c.ticker)).toEqual(checked);
      expect(replacement?.choices[1].symbols).toEqual(["ALB", "APD", "DD", "DOW"]);
    }
    expect(reviewReplacement(checked, ["DD", "APD", "DOW", "CF", "ALB"])?.choices[3].symbols).toEqual([
      "ALB", "CF", "DD", "APD",
    ]);
    expect(checked).toEqual(["ALB", "CF", "DD", "DOW"]);
    expect(reviewReplacement(checked, checked)).toBeNull();
    expect(reviewReplacement(checked, [...checked, "DD"])).toBeNull();
    const fresh = ["APD", "LIN", "MSFT", "AMZN", "GOOGL"];
    for (const prior of [checked, ["APD"], []]) {
      const replacement = reviewReplacement(prior, fresh);
      expect(replacement?.incoming).toBeNull();
      expect(replacement?.choices.map((c) => c.ticker)).toEqual(fresh);
      expect(replacement?.choices[2].symbols).toEqual(["APD", "LIN", "AMZN", "GOOGL"]);
    }
  });

  it("reserves room for dates on a 12-day chart while keeping the endpoints and middle tick", () => {
    expect(chartPeriods(1)).toEqual([0]);
    expect(chartPeriods(8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(chartPeriods(12)).toEqual([0, 2, 5, 8, 11]);
    for (const count of [9, 10, 11, 12, 13, 100, 501]) {
      const ticks = chartPeriods(count);
      expect(ticks).toEqual(expect.arrayContaining([0, Math.floor((count - 1) / 2), count - 1]));
      expect(new Set(ticks).size).toBe(ticks.length);
    }
  });

  it("keeps chart padding on the observed side of zero and preserves real losses and gaps", () => {
    expect(chartScale([null, null])).toBeNull();
    for (const values of [[null, 2, 100], [0], [1, null, 1]]) {
      const scale = chartScale(values)!;
      expect(scale.bottom).toBeGreaterThanOrEqual(0);
      expect(scale.top).toBeGreaterThan(scale.bottom);
      expect(scale.ticks.every((n) => Number.isFinite(n) && n >= 0)).toBe(true);
    }
    expect(chartScale([null, 100])?.bottom).toBe(88);
    expect(chartScale([-100, -2])?.top).toBe(0);
    const mixed = chartScale([-1417, null, 227])!;
    expect(mixed.bottom).toBeLessThan(-1417);
    expect(mixed.top).toBeGreaterThan(227);
    expect(chartScale([-1.408, 9.592])?.ticks[1]).toBe(0);
    const tiny = chartScale([1e-14, 2e-14])!;
    expect(tiny.ticks.every(n => n > 0)).toBe(true);
  });

  it("verifies the whole response against Terminal, including the SEC issuer, accession and snapshot", async () => {
    const args = await scope(["APD", "LIN"]);
    const signal = new AbortController().signal;
    const apd = await company("APD"),
      lin = await company("LIN");
    const body = { key: args.version, date: args.date, results: [apd, lin] };
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    for (const symbols of [[], ["PRIVATE"], ["APD", "APD"], [...checked, "APD"]]) {
      await expect(loadCompanies({ ...args, symbols }, signal)).rejects.toThrow(/distinct/);
    }
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(loadCompanies(args, signal)).rejects.toThrow(staleSnapshot);
    for (const changed of [{ key: "drift" }, { date: null }]) {
      request.mockResolvedValueOnce(Response.json({ ...body, ...changed }));
      await expect(loadCompanies(args, signal)).rejects.toThrow(staleSnapshot);
    }
    const badLink = { ...apd.detail.docs[0], url: lin.detail.docs[0].url };
    for (const results of [
      [apd],
      [lin, apd],
      [apd, apd],
      [apd, { ...lin, detail: null }],
      [{ ...apd, detail: lin.detail }, lin],
      [{ ...apd, detail: { ...apd.detail, cik: lin.cik } }, lin],
      [{ ...apd, detail: { ...apd.detail, docs: [badLink] } }, lin],
    ]) {
      request.mockResolvedValueOnce(Response.json({ ...body, results }));
      await expect(loadCompanies(args, signal)).rejects.toThrow(/verify/);
    }
    const abort = new AbortController();
    request.mockResolvedValueOnce(Response.json(body));
    const canceled = loadCompanies(args, abort.signal);
    abort.abort();
    await expect(canceled).rejects.toMatchObject({ name: "AbortError" });
    request.mockResolvedValueOnce(Response.json(body));
    const companies = await loadCompanies(args, signal);
    expect(companies.map((c) => c.ticker)).toEqual(["APD", "LIN"]);
    expect(request.mock.calls.at(-1)?.[0]).toBe(
      "/api/terminal?detail=1&symbols=APD%2CLIN&snapshot=" + args.version,
    );
  }, 30000);

  it("distinguishes unadjusted fiscal figures from adjusted trailing EBITDA and links the actual filing", async () => {
    const apd = await company("APD");
    const { version, date } = await scope(["APD"]);
    const study: Study = {
      companies: [apd],
      key: version,
      date,
      plan: {
        symbols: ["APD"],
        frequency: "annual",
        industry: null,
        steps: ["history", "peers"],
      },
    };
    const output = renderToStaticMarkup(createElement(ResearchEvidence, { study }));
    expect(output).toContain("APD · FY2026 · 2026-09-30 · USD m");
    expect(output).toContain("EBITDA · 1,545.2");
    expect(output).toContain("Adjusted EBITDA 4,697.1 USD m");
    expect(output).toContain("APD · FY2026 · Revenue · USD m · SEC · 10-K");
    expect(output).toContain("https://www.sec.gov/Archives/edgar/data/2969/000000296926000050/");
    expect(output).toContain("us-gaap:OperatingIncomeLoss");
    const latest = (field: string) => fiscal(apd.detail, "Annual", field).points.at(-1)!;
    expect(latest("Revenue").value).toBe(12990.9);
    expect(latest("EBITDA").value).toBeCloseTo(23.3 + 1521.9, 8);
    expect(latest("EBITDA").urls).toEqual(["https://www.sec.gov/Archives/edgar/data/2969/000000296926000050/"]);
    expect(latest("EBITDA margin").value).toBeCloseTo((100 * (23.3 + 1521.9)) / 12990.9, 8);
    expect(latest("Free cash flow").value).toBeCloseTo(4680.7 - 4203.9, 8);
    expect(fiscal(apd.detail, "Quarterly", "Revenue").points.at(-1)).toMatchObject({
      label: "FY2026Q4",
      value: 3555.6,
    });
  }, 30000);

  it("keeps dates precise in the table and filings, and readable in review prose", async () => {
    const apd = await company("APD");
    const dow = await company("DOW");
    const { version, date } = await scope(["APD", "DOW"]);
    const study: Study = {
      companies: [apd, dow],
      key: version,
      date,
      plan: { symbols: ["APD", "DOW"], frequency: "annual", industry: null, steps: ["history", "peers", "filings"] },
    };
    const html = renderToStaticMarkup(createElement(ResearchEvidence, { study }));
    const historical = renderToStaticMarkup(createElement(ResearchEvidence, { study: {
      ...study, date: dec8,
      companies: [{ ...apd, detail: (await withDec8Peers("APD", research))! }],
      plan: { ...study.plan, symbols: ["APD"], steps: ["peers"] },
    } }));
    expect(historical).toContain("Trading comparables · Dec 8, 2026");
    expect(date).toBe(apdSaved.quote.asOf);
    expect(date).toBe(dowSaved.quote.asOf);
    expect(apd.detail.priceDate).toBe(date);
    expect(dow.detail.priceDate).toBe(date);
    expect(html).toContain("Trading comparables · " + quoteDay(apdSaved.quote.asOf));
    expect(html).toContain("the quarter to Jun 30, 2026");
    expect(html).toContain("2026-09-30 · USD m</small>");
    expect(html).toContain("10-K · 2026-");
    expect(html).toContain("APD · 10-K</b> 2026-11-19");
    expect(html).toContain("DOW · 10-Q</b> 2026-10-23");
    expect(html).toContain("(1,417.0)");
    expect(fiscal(dow.detail, "Annual", "Free cash flow").points.at(-1)?.value).toBe(1062 - 2479);
    expect(historical).toContain("moves from 352.34 to 361.46");
    const base = peerEstimate("APD").price;
    const alternatives = ["LIN", "ECL", "PPG", "SHW"].map(t => peerEstimate("APD", t).price);
    const largest = alternatives.sort((a, b) => Math.abs(b - base) - Math.abs(a - base))[0];
    expect(html).toContain(`moves from ${base.toFixed(2)} to ${largest.toFixed(2)}`);
  }, 30000);

  it("distinguishes zero, sub-cent and unavailable peer omission effects", async () => {
    const apd = await company("APD");
    const peers = apd.detail.peers!;
    const [base, omission] = peers.sets;
    const render = (price: number | null) => {
      const sets = [{ ...base, price: 35.21 }, { ...omission, price }];
      const study: Study = {
        companies: [{ ...apd, detail: { ...apd.detail, peers: { ...peers, sets } } }],
        key: "fixture",
        date: null,
        plan: { symbols: ["APD"], frequency: "annual", industry: null, steps: ["peers"] },
      };
      return renderToStaticMarkup(createElement(ResearchEvidence, { study }));
    };
    expect(render(35.21)).not.toContain("moves from");
    expect(render(35.21)).toContain("stays at 35.21 USD per share");
    expect(render(35.211)).toContain("less than one cent per share");
    expect(render(null)).not.toMatch(/stays at|moves from|less than one cent/);
    expect(render(null)).toContain("Undated saved prices");
  }, 30000);

  it("leaves an unsupported observation blank and indexes only overlapping positive periods", async () => {
    const { detail } = await company("APD");
    for (const damaged of [
      { ...detail, docs: [] },
      { ...detail, history: [{ ...detail.history.at(-1)!, date: "2025-09-30" }] },
    ]) {
      for (const field of ["Revenue", "EBITDA margin", "Free cash flow"]) {
        const result = fiscal(damaged, "Annual", field).points.at(-1)!;
        expect(result.value).toBeNull();
        expect(result.source).toContain("Source unavailable");
      }
    }
    const points = fiscal(detail, "Annual", "Revenue").points;
    const line = { ticker: "APD", points };
    const other = {
      ticker: "B",
      points: points.map((p, i) => ({ ...p, value: i === 0 ? null : i === 1 ? 0 : i === 2 ? -1 : i })),
    };
    const indexed = indexSeries([line, other]);
    expect(indexed[0].points[0].label).toBe(points[3].label);
    expect(indexed[1].points[0].value).toBe(100);
    expect(indexSeries([line, { ...other, points: other.points.slice(0, 3) }])).toEqual([]);
  }, 30000);
});
