import { describe, expect, it } from "vitest";
import { Workbook } from "exceljs";
import { audit } from "../../scripts/check/parity.cjs";

// NVIDIA's October 25, 2026 10-Q (0001045810-26-000101) reports
// $65,528m in non-marketable investments. Small round values for the
// remaining inputs isolate a missing or duplicated row in the downloaded file.
function bridge(extra: boolean) {
  const sheet = new Workbook().addWorksheet("DCF");
  const equity = 100000 + 30000 - 10000 + (extra ? 65528 : 0);
  for (const [row, n] of [[78,100000],[79,30000],[81,10000],[82,0],[83,0],[84,0],
    [85,0],[86,0],[87,0],[89,1000],[95,equity / 1000]]) sheet.getCell("C" + row).value = n;
  if (extra) {
    sheet.getCell("A99").value = "Plus: strategic investments (estimate)";
    sheet.getCell("C99").value = 65528;
  }
  sheet.getCell("C80").value = { formula: "C78+C79", result: 130000 };
  sheet.getCell("C88").value = {
    formula: "C80-C81-C82-C83+C84+C85" + (extra ? "+C99" : "") + "-C86-C87", result: equity,
  };
  sheet.getCell("C90").value = { formula: "C88/C89", result: equity / 1000 };
  sheet.getCell("C96").value = { formula: "C90-C95", result: 0 };
  return sheet;
}

describe("downloaded DCF investment bridge", () => {
  it("ties both layouts using the investment exactly once", () => {
    audit(bridge(false), 120);
    audit(bridge(true), 185.53);
  });
  it("rejects a missing amount, an omitted or duplicated reference and an incorrect cache", () => {
    const blank = bridge(true);
    blank.getCell("C99").value = null;
    expect(() => audit(blank, 185.53)).toThrow();
    for (const adjustment of ["", "+C99+C99", "-C99"]) {
      const wrong = bridge(true);
      wrong.getCell("C88").value = { formula: "C80-C81-C82-C83+C84+C85" + adjustment + "-C86-C87", result: 185528 };
      expect(() => audit(wrong, 185.53)).toThrow();
    }
    const cache = bridge(true);
    cache.getCell("C99").value = 65527;
    expect(() => audit(cache, 185.53)).toThrow(/C88/);
  });
});
