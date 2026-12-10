// =============================================================================
// READING A LARGE REPORT IN THE BROWSER
// A hosted copy of the app accepts requests of at most 4.5 MB, and an annual
// report with photographs is often larger. For such a file the browser turns
// it into text itself, with the same code the server uses, keeps the parts the
// app would read, and sends those: a few hundred kilobytes.
// =============================================================================

import { selectParts } from "@/ai/statementExtraction";
import { csvToText, htmlToText, pdfFailure, pdfToText, UnreadableReportError, type PositionedText, type ReportPart } from "@/data/documents/text";

/** Files up to this size are sent as they are; larger ones as text. Under the 4.5 MB a Vercel function accepts. */
export const SEND_AS_FILE_BYTES = 4 * 1024 * 1024;

export interface BrowserReading {
  fileName: string;
  format: "PDF" | "Web page" | "CSV";
  /** Parts in the whole report. */
  totalParts: number;
  /** The parts the app reads. */
  parts: ReportPart[];
}

async function pdfPages(bytes: Uint8Array, signal?: AbortSignal): Promise<PositionedText[][]> {
  // Loaded only when needed: the PDF reader is large.
  const { extractTextItems, getDocumentProxy } = await import("unpdf");
  let stop: (() => void) | null = null;
  try {
    const document = await getDocumentProxy(bytes);
    // Stop reading destroys the document, which ends the page reads still to run.
    stop = () => void (document as unknown as { destroy?: () => Promise<void> }).destroy?.();
    signal?.addEventListener("abort", stop, { once: true });
    // Stopped while the document was opening: destroyed now, as the listener above will never fire.
    if (signal?.aborted) {
      stop();
      throw new DOMException("Stopped", "AbortError");
    }
    const { items } = await extractTextItems(document);
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    return items;
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    throw pdfFailure(error);
  } finally {
    if (stop) signal?.removeEventListener("abort", stop);
  }
}

/** Reads a file into the parts the app would send to Claude, or throws UnreadableReportError. */
export async function readInBrowser(file: File, signal?: AbortSignal): Promise<BrowserReading> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  const name = file.name || "report";
  let text;
  if (head.startsWith("%pdf-")) text = pdfToText(await pdfPages(bytes, signal));
  else if (head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<?xml") || /\.(x?html?)$/i.test(name)) text = htmlToText(new TextDecoder("utf-8").decode(bytes));
  else if (/\.(csv|txt)$/i.test(name)) text = csvToText(new TextDecoder("utf-8").decode(bytes));
  else if (/\.xlsx$/i.test(name)) {
    throw new UnreadableReportError("This workbook is larger than this copy of the app accepts. Save the statement sheets as a smaller workbook, or each as a CSV file, and upload that.");
  } else {
    throw new UnreadableReportError("This file is not one the app can read. Upload the report as a PDF, a web page (.htm or .html), an Excel workbook (.xlsx) or a CSV file.");
  }
  if (text.parts.length === 0) throw new UnreadableReportError("No text was found in the file.");
  const parts = selectParts(text);
  // The same words the server gives: nothing is sent when no part is one the app would read.
  if (parts.length === 0) {
    throw new UnreadableReportError(
      "No part of this file looks like a financial statement the app can read: a single page or sheet longer than the app reads at once, or no statement tables. Upload the annual report as a PDF, or its financial statements.",
    );
  }
  return { fileName: name, format: text.format as BrowserReading["format"], totalParts: text.parts.length, parts };
}
