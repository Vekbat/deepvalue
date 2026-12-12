export async function download(name: string, records: (string | number | null)[][], notes: string[]) {
  const Excel = await import("exceljs");
  const book = new Excel.Workbook();
  const table = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1, xSplit: 1 }] });
  table.addRows(records);
  table.columns.forEach((col, i) => {
    col.width = i === 0 ? 22 : 24;
  });
  table.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: records[0].length } };
  const sources = book.addWorksheet("Sources");
  sources.getColumn(1).width = 115;
  sources.addRows([["Snapshot and methodology"], ...notes.map((v) => [v])]);
  for (const sheet of [table, sources]) {
    const header = sheet.getRow(1);
    header.height = 24;
    header.font = { bold: true, color: { argb: "FFFFD0AA" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B2226" } };
  }
  const blob = new Blob([await book.xlsx.writeBuffer()], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "DeepValue-" + name + ".xlsx";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
