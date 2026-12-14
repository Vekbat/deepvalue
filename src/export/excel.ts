// =============================================================================
// EXCEL WRITER
// Turns a workbook model into an .xlsx file. All of the workbook's content is
// decided in build.ts; this file only decides how each kind of cell looks.
// =============================================================================

import ExcelJS from "exceljs";
import type { CellModel, CellRole, CellStyle, WorkbookModel } from "./model";

// The app's colour code, as Excel colours.
const INK = "FF171C24";
const INK_2 = "FF434A57";
const INK_3 = "FF5E636D";
const INPUT = "FF1442BE";
const INPUT_TINT = "FFF1F4FD";
const SOURCED = "FF005831";
const SHELL = "FF49141C";
const SHELL_INK = "FFFAF3F1";
const BAND = "FFE9EDF3";
const RULE = "FFD9DEE6";

const FONT = "Arial";

interface Look {
  font: Partial<ExcelJS.Font>;
  fill?: string;
}

const LOOK: Record<CellRole, Look> = {
  title: { font: { size: 14, bold: true, color: { argb: INK } } },
  subtitle: { font: { size: 10, color: { argb: INK_3 } } },
  header: { font: { size: 10, bold: true, color: { argb: SHELL_INK } }, fill: SHELL },
  section: { font: { size: 9, bold: true, color: { argb: INK_2 } }, fill: BAND },
  label: { font: { size: 10, color: { argb: INK } } },
  note: { font: { size: 9, color: { argb: INK_3 } } },
  input: { font: { size: 10, color: { argb: INPUT } }, fill: INPUT_TINT },
  reported: { font: { size: 10, color: { argb: SOURCED } } },
  derived: { font: { size: 10, italic: true, color: { argb: INK } } },
  estimated: { font: { size: 10, italic: true, color: { argb: INK } } },
  model: { font: { size: 10, color: { argb: INK } } },
  missing: { font: { size: 10, color: { argb: INK_3 } } },
};

function applyStyle(cell: ExcelJS.Cell, style: CellStyle | undefined): void {
  const look = LOOK[style?.role ?? "label"];
  cell.font = {
    name: FONT,
    ...look.font,
    // A subtitle used as a table heading is set in ink.
    ...(style?.role === "subtitle" && style.bold ? { color: { argb: INK } } : {}),
    ...(style?.bold ? { bold: true } : {}),
    ...(style?.italic ? { italic: true } : {}),
  };
  if (look.fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: look.fill } };
  if (style?.numFmt) cell.numFmt = style.numFmt;

  const numeric = typeof cell.value === "number" || (typeof cell.value === "object" && cell.value !== null);
  cell.alignment = {
    vertical: style?.wrap ? "top" : "middle",
    horizontal: style?.align ?? (numeric && style?.role !== "label" ? "right" : "left"),
    ...(style?.indent ? { indent: style.indent } : {}),
    ...(style?.wrap ? { wrapText: true } : {}),
  };

  const border: Partial<ExcelJS.Borders> = {};
  if (style?.ruleAbove) border.top = { style: "thin", color: { argb: INK } };
  // An input carries a dotted underline, as it does in the app.
  if (style?.role === "input") border.bottom = { style: "dotted", color: { argb: INPUT } };
  else if (style?.role !== "title" && style?.role !== "subtitle" && style?.role !== "note") {
    border.bottom = { style: "hair", color: { argb: RULE } };
  }
  cell.border = border;
}

function cellValue(model: CellModel): ExcelJS.CellValue {
  if (model.formula !== undefined) {
    const result = model.result;
    return { formula: model.formula, ...(result === null || result === undefined ? {} : { result }) } as ExcelJS.CellFormulaValue;
  }
  return model.value ?? null;
}

/** Writes the workbook as an .xlsx file and returns its bytes. */
export async function writeWorkbook(model: WorkbookModel, appName = "DeepValue"): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = appName;
  workbook.title = model.title;
  // Excel recalculates on opening, so the formulas' own results replace the stored ones.
  workbook.calcProperties.fullCalcOnLoad = true;

  for (const sheet of model.sheets) {
    const frozen = sheet.frozen && (sheet.frozen.rows > 0 || sheet.frozen.columns > 0);
    const worksheet = workbook.addWorksheet(sheet.name, {
      views: [
        frozen
          ? { state: "frozen", xSplit: sheet.frozen!.columns, ySplit: sheet.frozen!.rows, showGridLines: false }
          : { state: "normal", showGridLines: false },
      ],
    });
    sheet.widths.forEach((width, i) => {
      worksheet.getColumn(i + 1).width = width;
    });

    for (const [address, cell] of sheet.cells) {
      const target = worksheet.getCell(address);
      target.value = cellValue(cell);
      applyStyle(target, cell.style);
      if (cell.style?.span) {
        const columns = cell.style.span;
        const row = Number(target.row);
        worksheet.mergeCells(row, 1, row, columns);
        // Excel does not auto-fit merged rows. Leave room for word wrapping.
        const width = sheet.widths.slice(0, columns).reduce((total, w) => total + w, 0);
        worksheet.getRow(row).height = 8 + 16 * Math.ceil(target.text.length / (width * 0.8));
      }
    }
    for (const rule of sheet.validations ?? []) {
      worksheet.getCell(rule.address).dataValidation = {
        type: "custom",
        allowBlank: false,
        formulae: [rule.formula],
        showErrorMessage: true,
        errorStyle: "stop",
        errorTitle: "Invalid assumption",
        error: rule.error,
      };
    }
    for (const list of sheet.lists ?? []) {
      worksheet.getCell(list.address).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`"${list.options.join(",")}"`],
        showErrorMessage: true,
        errorTitle: "Not one of the choices",
        error: `Choose one of: ${list.options.join(", ")}.`,
      };
    }
  }

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}
