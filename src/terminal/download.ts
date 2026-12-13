import type { Worksheet } from "exceljs";

type Cells = (string | number | null)[][];
type Table = {
  name: string;
  records: Cells;
  formats?: Record<string, string>;
  links?: string[];
};
export type FrozenWorkbook = Table & {
  notes: string[];
  supplements?: Table[];
};

function styleHeader(sheet: Worksheet) {
  const header = sheet.getRow(1);
  header.height = 28;
  header.font = { bold: true, color: { argb: "FFFFD0AA" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B2226" } };
  header.alignment = { vertical: "middle", wrapText: true };
}

// Build one value-only workbook for both the browser download and offline reconciliation.
export async function frozenWorkbook(file: FrozenWorkbook) {
  const excel = await import("exceljs");
  const { Workbook } = excel.default ?? excel;
  const book = new Workbook();
  book.creator = "DeepValue";
  book.title = "DeepValue · " + file.name + " · Frozen snapshot";
  for (const { name, records, formats, links } of [file, ...(file.supplements ?? [])]) {
    const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1, xSplit: 1 }] });
    sheet.addRows(records);
    records[0].forEach((header, i) => {
      const col = sheet.getColumn(i + 1);
      const heading = String(header);
      const link = links?.includes(heading);
      const format = formats?.[heading];
      const width = records.reduce(
        (max, r) => (typeof r[i] === "string" ? Math.max(max, r[i].length + 2) : max),
        Math.max(16, heading.length + 6),
      );
      col.width = Math.min(link ? 38 : 52, width);
      col.eachCell((cell, row) => {
        if (row === 1) return;
        if (format && typeof cell.value === "number") cell.numFmt = format;
        if (link && typeof cell.value === "string" && /^https?:\/\//.test(cell.value)) {
          cell.value = { text: cell.value, hyperlink: cell.value };
          cell.font = { color: { argb: "FF235E82" }, underline: true };
        } else if (typeof cell.value === "string" && cell.value.length > col.width! - 2) {
          cell.alignment = { wrapText: true, vertical: "middle" };
        }
      });
    });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: records.length, column: records[0].length } };
    styleHeader(sheet);
  }
  const sources = book.addWorksheet("Sources", { views: [{ state: "frozen", ySplit: 1 }] });
  sources.getColumn(1).width = 114;
  sources.addRows([["Snapshot and methodology"], ...file.notes.map((v) => [v])]);
  sources.getColumn(1).alignment = { wrapText: true, vertical: "middle" };
  styleHeader(sources);
  return book;
}

export async function downloadWorkbook(file: FrozenWorkbook) {
  const book = await frozenWorkbook(file);
  const blob = new Blob([await book.xlsx.writeBuffer()], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "DeepValue-" + file.name + ".xlsx";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function download(name: string, records: Cells, notes: string[]) {
  return downloadWorkbook({ name, records, notes });
}
