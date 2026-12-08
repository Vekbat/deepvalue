import { describe, expect, it, vi } from "vitest";
import { csvToText, gridToText, htmlToText, layoutPage, parseCsv, tidy } from "@/data/documents/text";
import { formatOf, readReport, UnreadableReportError } from "@/data/documents/read";
import { BALANCE, CASH_FLOW, INCOME, line, reportPdf } from "../fixtures/report";

vi.mock("server-only", () => ({}));

describe("report text", () => {
  it("folds compatibility forms and tidies spacing, keeping lines", () => {
    expect(tidy("Proﬁt  before tax\n\n  1,234  \n")).toBe("Profit before tax\n1,234");
  });

  it("reads a web page's tables a row to a line, split at its page breaks", () => {
    const html = `<html><head><title>x</title><style>td{}</style></head><body>
      <ix:header><ix:hidden>9999999</ix:hidden></ix:header>
      <p>Cover &amp; contents</p>
      <hr style="page-break-after: always">
      <table><tr><td>Revenue</td><td>$</td><td>391,035</td><td>$</td><td>383,285</td></tr>
      <tr><td>Cost of sales</td><td>(210,352</td><td>)</td></tr></table>
      <div style="display:none">hidden 12345</div>
    </body></html>`;
    const text = htmlToText(html);
    expect(text.format).toBe("Web page");
    expect(text.parts).toHaveLength(2);
    expect(text.parts[0]!.text).toBe("Cover & contents");
    expect(text.parts[1]!.location).toBe("Page 2 of the web page");
    expect(text.parts[1]!.text.split("\n")).toEqual(["Revenue $ 391,035 $ 383,285", "Cost of sales (210,352 )"]);
    expect(text.parts.map((part) => part.text).join(" ")).not.toMatch(/9999999|12345/);
  });

  it("parses CSV with quoted fields, and semicolon-separated files", () => {
    expect(parseCsv('Line,FY2025,FY2024\n"Revenue, net","1,250.0",1100\n')).toEqual([
      ["Line", "FY2025", "FY2024"],
      ["Revenue, net", "1,250.0", "1100"],
    ]);
    expect(parseCsv("Line;2025\r\nRevenue;1250\r\n")).toEqual([
      ["Line", "2025"],
      ["Revenue", "1250"],
    ]);
  });

  it("keeps neighbouring cells apart so their numbers cannot run together", () => {
    expect(gridToText([["Revenue", "1250", "1100", ""], ["", "", ""]])).toBe("Revenue | 1250 | 1100");
    expect(csvToText("Revenue,1250,1100").parts[0]!.text).toBe("Revenue | 1250 | 1100");
  });

  it("lays out a PDF page's runs as lines, label then figures", () => {
    const text = layoutPage([
      { str: "1,100.0", x: 450, y: 700.4, width: 30, fontSize: 9 },
      { str: "Revenue", x: 50, y: 700, width: 35, fontSize: 9 },
      { str: "1,250.0", x: 360, y: 700, width: 30, fontSize: 9 },
      { str: "Group", x: 50, y: 720, width: 25, fontSize: 9 },
      { str: "plc", x: 78, y: 720, width: 12, fontSize: 9 },
    ]);
    expect(text).toBe("Group plc\nRevenue 1,250.0 1,100.0");
  });
});

describe("reading an uploaded file", () => {
  it("tells a file's format from its bytes and name", () => {
    expect(formatOf(new TextEncoder().encode("%PDF-1.7\n"), "a.bin")).toBe("pdf");
    expect(formatOf(new TextEncoder().encode("<!DOCTYPE html><html>"), "filing")).toBe("html");
    expect(formatOf(new Uint8Array([0x50, 0x4b, 3, 4]), "book.xlsx")).toBe("xlsx");
    expect(formatOf(new TextEncoder().encode("a,b"), "statements.csv")).toBe("csv");
    expect(formatOf(new TextEncoder().encode("hello"), "notes.docx")).toBeNull();
  });

  it("reads a PDF into pages whose rows read as the report prints them", async () => {
    const report = await readReport(reportPdf(), "harrow-finch-2025.pdf");
    expect(report.format).toBe("PDF");
    expect(report.parts.map((part) => part.location)).toEqual(["Page 1", "Page 2", "Page 3", "Page 4"]);
    const lines = (n: number) => report.parts[n]!.text.split("\n");
    for (const row of INCOME) expect(lines(1)).toContain(line(row));
    for (const row of BALANCE) expect(lines(2)).toContain(line(row));
    for (const row of CASH_FLOW) expect(lines(3)).toContain(line(row));
  });

  it("refuses an empty file, an unknown format and a PDF with no text", async () => {
    await expect(readReport(new Uint8Array(), "a.pdf")).rejects.toBeInstanceOf(UnreadableReportError);
    await expect(readReport(new TextEncoder().encode("hello"), "a.docx")).rejects.toThrow(/not one the app can read/);
    const blank = new TextDecoder("latin1").decode(reportPdf()).replace(/\(([^)]*)\) Tj/g, (_, text: string) => `(${" ".repeat(text.length)}) Tj`);
    await expect(readReport(new Uint8Array(Buffer.from(blank, "latin1")), "scan.pdf")).rejects.toThrow(/scan/);
  });
});
