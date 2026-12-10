// =============================================================================
// REPORT TEXT
// An uploaded report as numbered parts of plain text: the pages of a PDF or a
// web page, or the worksheets of a spreadsheet. This text is what Claude reads
// and what every passage it quotes is checked against, so both see the same.
//
// Pure: no file access. Reading the bytes of a PDF or a spreadsheet is in
// read.ts; turning HTML and CSV into text is here, so it can be tested.
// =============================================================================

/** A report the app cannot read, with the reason in plain words. */
export class UnreadableReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableReportError";
  }
}

export interface ReportPart {
  /** 1-based position in the report. */
  number: number;
  /** How the part is named to a reader: "Page 87" or "Sheet: Balance sheet". */
  location: string;
  text: string;
}

export interface ReportText {
  /** "PDF", "Web page", "Spreadsheet" or "CSV". */
  format: string;
  parts: ReportPart[];
  /** Parts of the file past the reader's limits and not read (a workbook's sheets past the sixtieth). */
  omitted?: number;
}

/**
 * Text reduced for display and matching: compatibility forms folded (ligatures,
 * full-width digits), non-breaking spaces made plain, runs of spaces within a
 * line made one, blank lines dropped.
 */
export function tidy(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/ | | /g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

// ── Web pages ───────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  bull: "•",
  middot: "·",
  pound: "£",
  euro: "€",
  yen: "¥",
  cent: "¢",
  copy: "©",
  reg: "®",
  trade: "™",
  sect: "§",
  para: "¶",
  times: "×",
  minus: "−",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** A page break as SEC filings and most printed web reports mark one. */
const PAGE_BREAK = /<[^>]+page-break-(?:before|after)\s*:\s*always[^>]*>/gi;

/**
 * A web page as text, split into pages where it marks page breaks (as SEC
 * filings do). Table cells are kept apart by a space and each row ends a line,
 * so a row of a financial statement reads as one line.
 */
export function htmlToText(html: string): ReportText {
  const body = html
    // Inline XBRL keeps a hidden copy of tagged facts in its header.
    .replace(/<ix:header[\s\S]*?<\/ix:header>/gi, " ")
    .replace(/<(script|style|head|noscript|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+display\s*:\s*none[^>]*>[\s\S]*?<\/(?:div|span|p)>/gi, " ");

  const pages = body.split(PAGE_BREAK).map((chunk) =>
    tidy(
      decodeEntities(
        chunk
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/(p|div|tr|li|h[1-6]|table|section|article|blockquote|caption|dt|dd)\s*>/gi, "\n")
          .replace(/<(td|th)\b[^>]*>/gi, " ")
          .replace(/<[^>]+>/g, ""),
      ),
    ),
  );
  const nonEmpty = pages.filter((text) => text.length > 0);
  const paged = nonEmpty.length > 1;
  return {
    format: "Web page",
    parts: nonEmpty.map((text, index) => ({
      number: index + 1,
      location: paged ? `Page ${index + 1} of the web page` : "The web page",
      text,
    })),
  };
}

// ── CSV ─────────────────────────────────────────────────────────────────────

/** Rows of a CSV file. Quoted fields may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  // A file saved from a European spreadsheet separates fields with semicolons.
  const firstLine = source.split(/\r?\n/, 1)[0] ?? "";
  const separator = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * A grid of cells as lines of text. Cells are set apart by " | ", so numbers
 * in neighbouring columns can never run together into one.
 */
export function gridToText(rows: string[][]): string {
  return tidy(
    rows
      .map((cells) => {
        let last = cells.length;
        while (last > 0 && !cells[last - 1]!.trim()) last -= 1;
        return cells
          .slice(0, last)
          .map((cell) => cell.replace(/\s+/g, " ").trim())
          .join(" | ");
      })
      .filter((line) => line.replace(/[|\s]/g, "").length > 0)
      .join("\n"),
  );
}

export function csvToText(csv: string): ReportText {
  return { format: "CSV", parts: [{ number: 1, location: "The CSV file", text: gridToText(parseCsv(csv)) }] };
}

// ── PDF pages from positioned text ──────────────────────────────────────────

/** A PDF's pages, each as its positioned text runs, as numbered parts; refuses a scan with almost no text. */
export function pdfToText(pages: PositionedText[][]): ReportText {
  const parts = pages.map((items, index) => ({ number: index + 1, location: `Page ${index + 1}`, text: layoutPage(items) }));
  const characters = parts.reduce((total, part) => total + part.text.length, 0);
  if (characters < 200 * Math.max(1, Math.min(parts.length, 5))) {
    throw new UnreadableReportError(
      "This PDF has almost no text in it: it is probably a scan, a picture of each page. Upload the version the company publishes on its website, which has text you can select.",
    );
  }
  return { format: "PDF", parts };
}

/** What a PDF reader throws, said in plain words. */
export function pdfFailure(error: unknown): UnreadableReportError {
  const message = error instanceof Error ? error.message : String(error);
  if (/password/i.test(message)) return new UnreadableReportError("This PDF is protected by a password. Save a copy without one and upload that.");
  return new UnreadableReportError("This PDF could not be read. It may be damaged; try downloading it again.");
}

/** A run of text on a PDF page with its position, as a PDF reader reports it. */
export interface PositionedText {
  str: string;
  x: number;
  /** From the bottom of the page. */
  y: number;
  width: number;
  fontSize: number;
}

/**
 * Lays a PDF page's text runs out as lines: runs at the same height form a
 * line, read left to right, with a space wherever there is a visible gap. A
 * row of a financial statement then reads as its label followed by its
 * figures, each set apart.
 */
export function layoutPage(items: PositionedText[]): string {
  const runs = items.filter((item) => item.str.trim().length > 0);
  if (runs.length === 0) return "";
  // Top of the page first; runs within half a line of each other share a line.
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PositionedText[][] = [];
  for (const run of sorted) {
    const line = lines[lines.length - 1];
    const tolerance = Math.max(run.fontSize, 1) * 0.5;
    if (line && Math.abs(line[0]!.y - run.y) <= tolerance) line.push(run);
    else lines.push([run]);
  }
  return tidy(
    lines
      .map((line) => {
        const ordered = line.sort((a, b) => a.x - b.x);
        let text = "";
        let end = -Infinity;
        for (const run of ordered) {
          const gap = run.x - end;
          // A gap wider than a fifth of the type size is a space between words or columns.
          if (text && gap > Math.max(run.fontSize, 1) * 0.2 && !text.endsWith(" ") && !run.str.startsWith(" ")) text += " ";
          text += run.str;
          end = run.x + run.width;
        }
        return text;
      })
      .join("\n"),
  );
}
