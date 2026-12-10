// =============================================================================
// READING AN UPLOADED REPORT
// Server-side: turns the bytes of a PDF, web page, spreadsheet or CSV file into
// numbered parts of text (see text.ts). Nothing is sent anywhere from here.
// =============================================================================

import "server-only";
import ExcelJS from "exceljs";
import { extractTextItems, getDocumentProxy } from "unpdf";
import { csvToText, gridToText, htmlToText, pdfFailure, pdfToText, UnreadableReportError, type PositionedText, type ReportText } from "./text";

export { UnreadableReportError } from "./text";

/** The largest file accepted. An annual report with photographs can be large; its text is small. */
export const MAX_FILE_BYTES = 40 * 1024 * 1024;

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
  let pages: PositionedText[][];
  try {
    const document = await getDocumentProxy(bytes);
    pages = (await extractTextItems(document)).items;
  } catch (error) {
    throw pdfFailure(error);
  }
  return pdfToText(pages);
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

/** A sheet named as one of the statements, read first when a workbook has more sheets than the limit. */
const STATEMENT_SHEET = /income|operations|earnings|profit|loss|balance|financial position|cash ?flow|equity|statement/i;

/** Limits on what a workbook may expand to: a statement fits well inside them, a crafted file does not. */
const SPREADSHEET_LIMITS = { unzippedBytes: 200 * 1024 * 1024, sheets: 60, rows: 20_000, columns: 200, cells: 2_000_000 };

/**
 * The size the workbook's files unzip to, as its zip directory states it, read before anything is unzipped.
 * Null when the directory cannot be read, which the spreadsheet reader then reports in its own words.
 */
export function unzippedSize(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-directory record sits in the last 22 bytes plus a comment of at most 65,535.
  for (let end = bytes.byteLength - 22; end >= Math.max(0, bytes.byteLength - 22 - 65_535); end -= 1) {
    if (view.getUint32(end, true) !== 0x06054b50) continue;
    const entries = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    let total = 0;
    for (let i = 0; i < entries; i += 1) {
      if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) return null;
      total += view.getUint32(at + 24, true);
      at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return total;
  }
  return null;
}

async function readSpreadsheet(bytes: Uint8Array): Promise<ReportText> {
  // A workbook whose directory cannot be read, or states more than the limit, is not opened: ExcelJS would unzip all
  // of it before any other limit applied.
  const unzipped = unzippedSize(bytes);
  if (unzipped === null) throw new UnreadableReportError("This spreadsheet could not be opened. Save it as .xlsx and try again.");
  if (unzipped > SPREADSHEET_LIMITS.unzippedBytes) {
    throw new UnreadableReportError("This spreadsheet expands to more than the app reads. Save the financial statements on their own and try again.");
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new UnreadableReportError("This spreadsheet could not be opened. Save it as .xlsx and try again.");
  }
  // Past the limits, sheets, rows and columns are left unread: statements sit at the top left of their sheets. With
  // more sheets than the limit, those named as statements are read first, and the count left unread is kept, so the
  // review says how much of the file was read.
  let cellsRead = 0;
  const visible = workbook.worksheets.filter((sheet) => sheet.state === "visible");
  const named = (sheet: ExcelJS.Worksheet): boolean => STATEMENT_SHEET.test(sheet.name);
  const chosen = new Set(
    (visible.length > SPREADSHEET_LIMITS.sheets ? [...visible.filter(named), ...visible.filter((sheet) => !named(sheet))] : visible).slice(0, SPREADSHEET_LIMITS.sheets),
  );
  const parts = visible
    .filter((sheet) => chosen.has(sheet))
    .map((sheet, index) => {
      const rows: string[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        if (rows.length >= SPREADSHEET_LIMITS.rows || cellsRead >= SPREADSHEET_LIMITS.cells) return;
        const cells: string[] = [];
        row.eachCell({ includeEmpty: false }, (cell, column) => {
          if (column > SPREADSHEET_LIMITS.columns) return;
          cells[column - 1] = cellText(cell);
        });
        cellsRead += cells.length;
        rows.push(Array.from(cells, (cell) => cell ?? ""));
      });
      return { number: index + 1, location: `Sheet: ${sheet.name}`, text: gridToText(rows) };
    })
    .filter((part) => part.text.length > 0);
  const omitted = visible.length - chosen.size;
  return { format: "Spreadsheet", parts, ...(omitted > 0 ? { omitted } : {}) };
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
