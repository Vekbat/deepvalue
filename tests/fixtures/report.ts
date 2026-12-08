// An invented annual report, written for these tests: the company and every
// figure in it are made up. Its statements balance and its cash flow adds up,
// as a real report's do. Amounts are in £ millions.

import type { StatementExtraction } from "@/ai/statementExtraction";

/** One printed row: a label and its figures for FY2025 and FY2024. */
type Row = [label: string, current: string, prior: string];

export const COVER = [
  "Harrow & Finch plc",
  "Annual Report and Accounts 2025",
  "Harrow & Finch makes garden tools and outdoor furniture, sold through its own shops and through other retailers in the United Kingdom and Ireland.",
  "Our year in brief: revenue grew by 13.6% to £1,250.0 million, and the board proposes a final dividend of 6.0p a share.",
  "Chair's statement: the year saw strong trading in both of our markets, a new distribution centre and a lower level of borrowing.",
];

export const INCOME: Row[] = [
  ["Revenue", "1,250.0", "1,100.0"],
  ["Cost of sales", "(750.0)", "(660.0)"],
  ["Gross profit", "500.0", "440.0"],
  ["Administrative expenses", "(300.0)", "(270.0)"],
  ["Operating profit", "200.0", "170.0"],
  ["Finance income", "5.0", "4.0"],
  ["Finance costs", "(25.0)", "(24.0)"],
  ["Profit before tax", "180.0", "150.0"],
  ["Taxation", "(45.0)", "(37.5)"],
  ["Profit for the year attributable to owners of the parent", "135.0", "112.5"],
  ["Basic earnings per share (pence)", "27.0", "22.5"],
  ["Diluted earnings per share (pence)", "26.8", "22.3"],
  ["Weighted average shares, basic (millions)", "500.0", "500.0"],
  ["Weighted average shares, diluted (millions)", "503.7", "504.5"],
];

export const BALANCE: Row[] = [
  ["Property, plant and equipment", "600.0", "580.0"],
  ["Goodwill", "150.0", "150.0"],
  ["Total non-current assets", "750.0", "730.0"],
  ["Inventories", "120.0", "110.0"],
  ["Trade and other receivables", "180.0", "170.0"],
  ["Cash and cash equivalents", "95.0", "60.0"],
  ["Total current assets", "395.0", "340.0"],
  ["Total assets", "1,145.0", "1,070.0"],
  ["Trade and other payables", "(210.0)", "(200.0)"],
  ["Borrowings", "(50.0)", "(40.0)"],
  ["Total current liabilities", "(260.0)", "(240.0)"],
  ["Borrowings due after one year", "(300.0)", "(320.0)"],
  ["Total non-current liabilities", "(300.0)", "(320.0)"],
  ["Total liabilities", "(560.0)", "(560.0)"],
  ["Total equity", "585.0", "510.0"],
];

export const CASH_FLOW: Row[] = [
  ["Profit for the year", "135.0", "112.5"],
  ["Depreciation and amortisation", "60.0", "55.0"],
  ["Share-based payments", "5.0", "4.0"],
  ["Net cash from operating activities", "170.0", "150.0"],
  ["Purchase of property, plant and equipment", "(80.0)", "(70.0)"],
  ["Net cash used in investing activities", "(80.0)", "(70.0)"],
  ["Repayment of borrowings", "(10.0)", "(20.0)"],
  ["Dividends paid", "(45.0)", "(40.0)"],
  ["Net cash used in financing activities", "(55.0)", "(60.0)"],
  ["Net increase in cash and cash equivalents", "35.0", "20.0"],
];

/** The pages of the report as printed: a title, the column heads, then the rows. */
export const PAGES: { title: string; rows: Row[] }[] = [
  { title: "Consolidated income statement for the year ended 31 March 2025 (£ million)", rows: INCOME },
  { title: "Consolidated balance sheet at 31 March 2025 (£ million)", rows: BALANCE },
  { title: "Consolidated cash flow statement for the year ended 31 March 2025 (£ million)", rows: CASH_FLOW },
];

/** A row as the report's text reads once laid out: label, then the two figures. */
export const line = ([label, current, prior]: Row): string => `${label} ${current} ${prior}`;

const find = (rows: Row[], label: string): Row => {
  const row = rows.find((entry) => entry[0] === label);
  if (!row) throw new Error(`No row ${label}`);
  return row;
};

/** A figure as printed: brackets make it negative. */
const printed = (text: string): number => (text.startsWith("(") ? -1 : 1) * Number(text.replace(/[(),]/g, ""));

/** One answer row, as Claude would return it for a printed row. Signs follow the app's convention. */
function answerRow(
  key: string,
  rows: Row[],
  label: string,
  part: number,
  options: { scale?: "units" | "hundredths" | "thousands" | "millions" | "billions"; absolute?: boolean } = {},
): StatementExtraction["rows"][number] {
  const row = find(rows, label);
  const value = (text: string): number => (options.absolute ? Math.abs(printed(text)) : printed(text));
  return {
    line: key,
    printedLabel: label,
    part,
    quote: line(row),
    scale: options.scale ?? "millions",
    values: [
      { fiscalYear: 2025, value: value(row[1]) },
      { fiscalYear: 2024, value: value(row[2]) },
    ],
  };
}

/** Costs and liabilities printed in brackets are positive in the app's convention. */
const positive = { absolute: true };

/** What a correct reading of the report looks like. Parts: 1 cover, 2 income, 3 balance, 4 cash flow. */
export function correctAnswer(): StatementExtraction {
  return {
    companyName: "Harrow & Finch plc",
    ticker: null,
    exchange: "London Stock Exchange",
    currency: "GBP",
    business: "Garden tools and outdoor furniture maker",
    sic: "3420",
    fiscalYears: [
      { fiscalYear: 2025, start: "2024-04-01", end: "2025-03-31" },
      { fiscalYear: 2024, start: "2023-04-01", end: "2024-03-31" },
    ],
    rows: [
      answerRow("income.revenue", INCOME, "Revenue", 2),
      answerRow("income.costOfRevenue", INCOME, "Cost of sales", 2, positive),
      answerRow("income.grossProfit", INCOME, "Gross profit", 2),
      answerRow("income.sellingGeneralAndAdministrativeExpenses", INCOME, "Administrative expenses", 2, positive),
      answerRow("income.operatingIncome", INCOME, "Operating profit", 2),
      answerRow("income.interestIncome", INCOME, "Finance income", 2),
      answerRow("income.interestExpense", INCOME, "Finance costs", 2, positive),
      answerRow("income.incomeBeforeTax", INCOME, "Profit before tax", 2),
      answerRow("income.incomeTaxExpense", INCOME, "Taxation", 2, positive),
      answerRow("income.netIncome", INCOME, "Profit for the year attributable to owners of the parent", 2),
      answerRow("income.eps", INCOME, "Basic earnings per share (pence)", 2, { scale: "hundredths" }),
      answerRow("income.epsDiluted", INCOME, "Diluted earnings per share (pence)", 2, { scale: "hundredths" }),
      answerRow("income.weightedAverageSharesOut", INCOME, "Weighted average shares, basic (millions)", 2),
      answerRow("income.weightedAverageSharesOutDiluted", INCOME, "Weighted average shares, diluted (millions)", 2),
      answerRow("balance.propertyPlantEquipmentNet", BALANCE, "Property, plant and equipment", 3),
      answerRow("balance.goodwill", BALANCE, "Goodwill", 3),
      answerRow("balance.totalNonCurrentAssets", BALANCE, "Total non-current assets", 3),
      answerRow("balance.inventory", BALANCE, "Inventories", 3),
      answerRow("balance.accountsReceivable", BALANCE, "Trade and other receivables", 3),
      answerRow("balance.cashAndCashEquivalents", BALANCE, "Cash and cash equivalents", 3),
      answerRow("balance.totalCurrentAssets", BALANCE, "Total current assets", 3),
      answerRow("balance.totalAssets", BALANCE, "Total assets", 3),
      answerRow("balance.accountsPayable", BALANCE, "Trade and other payables", 3, positive),
      answerRow("balance.shortTermDebt", BALANCE, "Borrowings", 3, positive),
      answerRow("balance.totalCurrentLiabilities", BALANCE, "Total current liabilities", 3, positive),
      answerRow("balance.longTermDebt", BALANCE, "Borrowings due after one year", 3, positive),
      answerRow("balance.totalNonCurrentLiabilities", BALANCE, "Total non-current liabilities", 3, positive),
      answerRow("balance.totalLiabilities", BALANCE, "Total liabilities", 3, positive),
      answerRow("balance.totalStockholdersEquity", BALANCE, "Total equity", 3),
      answerRow("cashFlow.netIncome", CASH_FLOW, "Profit for the year", 4),
      answerRow("cashFlow.depreciationAndAmortization", CASH_FLOW, "Depreciation and amortisation", 4),
      answerRow("cashFlow.stockBasedCompensation", CASH_FLOW, "Share-based payments", 4),
      answerRow("cashFlow.operatingCashFlow", CASH_FLOW, "Net cash from operating activities", 4),
      answerRow("cashFlow.capitalExpenditure", CASH_FLOW, "Purchase of property, plant and equipment", 4),
      answerRow("cashFlow.investingCashFlow", CASH_FLOW, "Net cash used in investing activities", 4),
      answerRow("cashFlow.debtRepayment", CASH_FLOW, "Repayment of borrowings", 4),
      answerRow("cashFlow.dividendsPaid", CASH_FLOW, "Dividends paid", 4),
      answerRow("cashFlow.financingCashFlow", CASH_FLOW, "Net cash used in financing activities", 4),
      answerRow("cashFlow.netChangeInCash", CASH_FLOW, "Net increase in cash and cash equivalents", 4),
    ],
    notes: "",
  };
}

// ── A real PDF of the report ────────────────────────────────────────────────

const escape = (text: string): string => text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/£/g, "GBP ");

/** A page's text runs: [text, x, y], y from the bottom of an A4 page. */
type Run = [string, number, number];

function pageRuns(index: number): Run[] {
  if (index === 0) return COVER.map((text, i) => [text, 50, 780 - i * 20]);
  const page = PAGES[index - 1]!;
  const runs: Run[] = [[page.title, 50, 790], ["2025", 360, 765], ["2024", 450, 765]];
  page.rows.forEach(([label, current, prior], i) => {
    const y = 745 - i * 18;
    runs.push([label, 50, y], [current, 360, y], [prior, 450, y]);
  });
  return runs;
}

/**
 * The report as a PDF a reader can open: four pages of positioned text in
 * Helvetica. Written by hand, object by object, so the test needs no PDF library.
 */
export function reportPdf(): Uint8Array {
  const pages = [0, 1, 2, 3];
  const objects: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  const kids: string[] = [];
  pages.forEach((index) => {
    const pageObject = 4 + index * 2;
    const contentObject = pageObject + 1;
    kids.push(`${pageObject} 0 R`);
    const stream = pageRuns(index)
      .map(([text, x, y]) => `BT /F1 9 Tf ${x} ${y} Td (${escape(text)}) Tj ET`)
      .join("\n");
    objects[pageObject] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObject} 0 R >>`;
    objects[contentObject] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;

  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i += 1) {
    offsets[i] = Buffer.byteLength(body, "latin1");
    body += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i += 1) body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, "latin1"));
}
