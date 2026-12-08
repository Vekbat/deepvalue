import { afterEach, describe, expect, it } from "vitest";
import {
  dollarsAsMillions,
  editableText,
  money,
  moneyMillions,
  moneyUnit,
  setDisplayCurrency,
  signFor,
  formatFigure,
  millions,
  multiple,
  parseFigure,
  percent,
  perShare,
  projectionStart,
  projectionYearLabel,
  signedPercent,
} from "@/workspace/format";

describe("projection year headings", () => {
  const statements = (yearEnd: string, ltmEnd: string | null) => ({
    annual: { incomeStatements: [{ date: "2024-12-31" }, { date: yearEnd }] },
    ltm: { incomeStatement: ltmEnd ? { date: ltmEnd } : null },
  });

  it("run by fiscal year from a fiscal year end", () => {
    expect(projectionStart(statements("2025-12-31", null))).toBeNull();
    expect(projectionStart(statements("2025-12-31", "2025-12-31"))).toBeNull();
    expect([0, 1].map((i) => projectionYearLabel(i, 2025, null))).toEqual(["FY2026E", "FY2027E"]);
  });

  it("run twelve months at a time from the end of the last twelve months", () => {
    const start = projectionStart(statements("2025-12-31", "2026-09-30"));
    expect(start).toBe("2026-09-30");
    expect([0, 1, 4].map((i) => projectionYearLabel(i, 2025, start))).toEqual(["Sep 2027E", "Sep 2028E", "Sep 2031E"]);
  });
});

describe("figures", () => {
  it("show amounts in millions with separators and negatives in parentheses", () => {
    expect(millions(75600)).toBe("75,600");
    expect(millions(-1234.4)).toBe("(1,234)");
    expect(dollarsAsMillions(75_600_000_000)).toBe("75,600");
    expect(millions(12.345, 1)).toBe("12.3");
  });

  it("show a missing figure as a dash, never as zero", () => {
    expect(millions(null)).toBe("—");
    expect(percent(undefined)).toBe("—");
    expect(multiple(Number.NaN)).toBe("—");
    expect(perShare(null)).toBe("—");
    expect(millions(0)).toBe("0");
  });

  it("do not show a negative sign on a value that rounds to zero", () => {
    expect(millions(-0.2)).toBe("0");
    expect(percent(-0.0001)).toBe("0.0%");
  });

  it("show percentages, multiples and per-share amounts in one form each", () => {
    expect(percent(0.1234)).toBe("12.3%");
    expect(percent(-0.05)).toBe("(5.0%)");
    expect(multiple(11.42)).toBe("11.4x");
    expect(perShare(412.5)).toBe("$412.50");
    expect(perShare(-3.2)).toBe("($3.20)");
  });

  it("show a comparison with its direction", () => {
    expect(signedPercent(0.094)).toBe("+9.4%");
    expect(signedPercent(-0.031)).toBe("−3.1%");
    expect(signedPercent(0)).toBe("0.0%");
  });

  it("format by kind", () => {
    expect(formatFigure(0.5, "percent")).toBe("50.0%");
    expect(formatFigure(1500, "millions")).toBe("1,500");
    expect(formatFigure(7, "number")).toBe("7");
    expect(formatFigure(15.1, "shares")).toBe("15.1");
  });
});

describe("typed values", () => {
  it("read a percentage however it is typed", () => {
    expect(parseFigure("12.5", "percent")).toBeCloseTo(0.125, 12);
    expect(parseFigure("12.5%", "percent")).toBeCloseTo(0.125, 12);
    expect(parseFigure(" 12.5 % ", "percent")).toBeCloseTo(0.125, 12);
    expect(parseFigure("(2)", "percent")).toBeCloseTo(-0.02, 12);
    expect(parseFigure("-2", "percent")).toBeCloseTo(-0.02, 12);
  });

  it("read amounts and multiples with their marks", () => {
    expect(parseFigure("1,250", "millions")).toBe(1250);
    expect(parseFigure("(300)", "millions")).toBe(-300);
    expect(parseFigure("11.5x", "multiple")).toBe(11.5);
    expect(parseFigure("$42.10", "perShare")).toBe(42.1);
    expect(parseFigure(".5", "multiple")).toBe(0.5);
  });

  it("reject what is not a number", () => {
    for (const text of ["", "  ", "abc", "1.2.3", "12a", "--", "1-2"]) {
      expect(parseFigure(text, "millions"), text).toBeNull();
    }
  });

  it("round-trip through the text shown for editing", () => {
    expect(parseFigure(editableText(0.1234, "percent"), "percent")).toBeCloseTo(0.123, 12);
    expect(parseFigure(editableText(11.46, "multiple"), "multiple")).toBe(11.5);
    expect(editableText(1500.4, "millions")).toBe("1500");
  });
});

describe("the currency amounts are shown in", () => {
  afterEach(() => setDisplayCurrency("USD"));

  it("is dollars unless a company reports in something else", () => {
    expect(money()).toBe("$");
    expect(perShare(12.3)).toBe("$12.30");
    expect(moneyMillions()).toBe("$ millions");
  });

  it("follows the company's reporting currency", () => {
    setDisplayCurrency("GBP");
    expect(perShare(12.3)).toBe("£12.30");
    expect(perShare(-4)).toBe("(£4.00)");
    expect(moneyUnit()).toBe("£ in millions");
    setDisplayCurrency("eur");
    expect(formatFigure(1.5, "perShare")).toBe("€1.50");
  });

  it("uses the code, with a space, where a currency has no common sign", () => {
    expect(signFor("CHF")).toBe("CHF");
    setDisplayCurrency("CHF");
    expect(perShare(12.3)).toBe("CHF 12.30");
    expect(moneyMillions()).toBe("CHF millions");
  });

  it("keeps a US peer's share price in dollars", () => {
    setDisplayCurrency("GBP");
    expect(formatFigure(250, "usdPerShare")).toBe("$250.00");
  });

  it("reads back what was typed with any of the signs", () => {
    expect(parseFigure("£12.30", "perShare")).toBe(12.3);
    expect(parseFigure("CHF 12.30", "perShare")).toBe(12.3);
    expect(parseFigure("C$12", "perShare")).toBe(12);
    expect(parseFigure("(€4)", "perShare")).toBe(-4);
  });
});
