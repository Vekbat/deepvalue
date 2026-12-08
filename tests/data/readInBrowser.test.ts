import { describe, expect, it, vi } from "vitest";
import { selectParts } from "@/ai/statementExtraction";
import { readReport } from "@/data/documents/read";
import { UnreadableReportError } from "@/data/documents/text";
import { readInBrowser } from "@/components/upload/readInBrowser";
import { reportPdf } from "../fixtures/report";

vi.mock("server-only", () => ({}));

const asFile = (bytes: Uint8Array, name: string): File => new File([new Uint8Array(bytes)], name);

describe("reading a large report in the browser", () => {
  it("gives the same parts the server would read from the file", async () => {
    // The PDF reader takes over the buffer it reads, so each reader gets its own copy.
    const server = await readReport(reportPdf(), "harrow-finch-2025.pdf");
    const browser = await readInBrowser(asFile(reportPdf(), "harrow-finch-2025.pdf"));
    expect(browser.format).toBe("PDF");
    expect(browser.totalParts).toBe(server.parts.length);
    expect(browser.parts).toEqual(selectParts(server));
  });

  it("reads a web page and a CSV file, and says why it cannot read others", async () => {
    const page = await readInBrowser(asFile(new TextEncoder().encode("<html><body><p>Revenue 1,250</p></body></html>"), "report.htm"));
    expect(page.format).toBe("Web page");
    expect(page.parts[0]!.text).toContain("Revenue 1,250");
    const csv = await readInBrowser(asFile(new TextEncoder().encode("Line,2025\nRevenue,1250\n"), "statements.csv"));
    expect(csv.parts[0]!.text).toContain("Revenue");
    await expect(readInBrowser(asFile(new Uint8Array([0x50, 0x4b, 3, 4]), "book.xlsx"))).rejects.toBeInstanceOf(UnreadableReportError);
    await expect(readInBrowser(asFile(new Uint8Array([1, 2, 3]), "photo.jpg"))).rejects.toThrow("not one the app can read");
  });
});
