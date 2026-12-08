// =============================================================================
// READING AN UPLOADED REPORT
// Server-side: turns the bytes of a PDF, web page, spreadsheet or CSV file into
// numbered parts of text (see text.ts). Nothing is sent anywhere from here.
// =============================================================================

import "server-only";
import ExcelJS from "exceljs";
import { extractTextItems, getDocumentProxy } from "unpdf";
import { csvToText, gridToText, htmlToText, layoutPage, type ReportText } from "./text";

/** The largest file accepted. An annual report with photographs can be large; its text is small. */
export const MAX_FILE_BYTES = 40 * 1024 * 1024;

export class UnreadableReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableReportError";
  }
}

type Format = "pdf" | "html" | "xlsx" | "csv";

/** Works out what a file is from its first bytes, then its name. */
export function formatOf(bytes: Uint8Array, fileName: string): Format | null {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith("%pdf-")) return "pdf";
  // A spreadsheet is a zip archive.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && /\.xlsx$/i.test(fileName)) return "xlsx";
  if (head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<?xml") || /\.(x?html?)$/i.test(fileName)) return "html";
  if (/\.(csv|txt)$/i.test(fileName)) return "csv";
  return null;
}

async function readPdf(bytes: Uint8Array): Promise<ReportText> {
  let pages: Awaited<ReturnType<typeof extractTextItems>>;
  try {
    const document = await getDocumentProxy(bytes);
    pages = await extractTextItems(document);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/password/i.test(message)) throw new UnreadableReportError("This PDF is protected by a password. Save a copy without one and upload that.");
    throw new UnreadableReportError("This PDF could not be read. It may be damaged; try downloading it again.");
  }
  const parts = pages.items.map((items, index) => ({
    number: index + 1,
    location: `Page ${index + 1}`,
    text: layoutPage(items),
  }));
  const characters = parts.reduce((total, part) => total + part.text.length, 0);
  if (characters < 200 * Math.max(1, Math.min(parts.length, 5))) {
    throw new UnreadableReportError(
      "This PDF has almost no text in it: it is probably a scan, a picture of each page. Upload the version the company publishes on its website, which has text you can select.",
    );
  }
  return { format: "PDF", parts };
}

/** A cell as the spreadsheet shows it: formatted where it has a number format. */
function cellText(cell: ExcelJS.Cell): string {
  try {
    const text = cell.text;
    if (typeof text === "string") return text;
  } catch {
    // A formula whose result was not saved has no text; fall through.
  }
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "result" in value) return String(value.result ?? "");
  return String(value);
}

async function readSpreadsheet(bytes: Uint8Array): Promise<ReportText> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new UnreadableReportError("This spreadsheet could not be opened. Save it as .xlsx and try again.");
  }
  const parts = workbook.worksheets
    .filter((sheet) => sheet.state === "visible")
    .map((sheet, index) => {
      const rows: string[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const cells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, column) => {
          cells[column - 1] = cellText(cell);
        });
        rows.push(Array.from(cells, (cell) => cell ?? ""));
      });
      return { number: index + 1, location: `Sheet: ${sheet.name}`, text: gridToText(rows) };
    })
    .filter((part) => part.text.length > 0);
  return { format: "Spreadsheet", parts };
}

/** Reads a report into numbered parts of text, or says in plain words why it cannot. */
export async function readReport(bytes: Uint8Array, fileName: string): Promise<ReportText> {
  if (bytes.byteLength === 0) throw new UnreadableReportError("The file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new UnreadableReportError(`The file is ${(bytes.byteLength / 1024 / 1024).toFixed(0)} MB; the limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  }
  const format = formatOf(bytes, fileName);
  let report: ReportText;
  switch (format) {
    case "pdf":
      report = await readPdf(bytes);
      break;
    case "xlsx":
      report = await readSpreadsheet(bytes);
      break;
    case "html":
      report = htmlToText(new TextDecoder("utf-8").decode(bytes));
      break;
    case "csv":
      report = csvToText(new TextDecoder("utf-8").decode(bytes));
      break;
    default:
      throw new UnreadableReportError(
        /\.pdf$/i.test(fileName)
          ? "This file is named as a PDF but its contents are not a PDF. Download the report again and upload that copy."
          : "This file is not one the app can read. Upload the report as a PDF, a web page (.htm or .html), an Excel workbook (.xlsx) or a CSV file.",
      );
  }
  if (report.parts.length === 0) throw new UnreadableReportError("No text was found in the file.");
  return report;
}
