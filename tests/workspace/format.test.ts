import { describe, expect, it } from "vitest";
import {
  dollarsAsMillions,
  editableText,
  formatFigure,
  millions,
  multiple,
  parseFigure,
  percent,
  perShare,
  signedPercent,
} from "@/workspace/format";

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
