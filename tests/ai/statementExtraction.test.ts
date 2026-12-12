import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  checkStatementExtraction,
  LINE_KEYS,
  LINES,
  passageStates,
  selectParts,
  STATEMENT_SYSTEM,
  StatementExtractionSchema,
  statementUserMessage,
} from "@/ai/statementExtraction";
import { readReport } from "@/data/documents/read";
import type { ReportText } from "@/data/documents/text";
import { correctAnswer, reportPdf } from "../fixtures/report";

vi.mock("server-only", () => ({}));

let report: ReportText;
beforeAll(async () => {
  report = await readReport(reportPdf(), "harrow-finch-2025.pdf");
});

describe("what Claude is asked for", () => {
  it("asks for every line by a key the checks know, and names each in the instructions", () => {
    expect(new Set(LINE_KEYS).size).toBe(LINE_KEYS.length);
    for (const key of LINE_KEYS) expect(STATEMENT_SYSTEM).toContain(`${key}:`);
    // Lines the app derives are never asked for.
    for (const derived of ["income.ebitda", "balance.netDebt", "balance.totalDebt", "cashFlow.freeCashFlow"]) expect(LINE_KEYS).not.toContain(derived);
    expect(LINES.every((spec) => spec.guide.endsWith("."))).toBe(true);
  });

  it("accepts a correct answer as the schema", () => {
    expect(StatementExtractionSchema.safeParse(correctAnswer()).success).toBe(true);
  });

  it("marks each part with its number and location", () => {
    const message = statementUserMessage(report, report.parts);
    expect(message).toContain("<<<PART 2 | Page 2>>>");
    expect(message).toContain("The whole report is below: 4 parts.");
  });
});

describe("choosing the pages to send", () => {
  it("sends a report that fits whole", () => {
    expect(selectParts(report)).toHaveLength(4);
  });

  it("sends the statement pages first when a report is too long, in page order", () => {
    const padding = Array.from({ length: 30 }, (_, i) => ({ number: i + 5, location: `Page ${i + 5}`, text: "Our people and our communities. ".repeat(60) }));
    const long: ReportText = { format: "PDF", parts: [...report.parts, ...padding] };
    const chosen = selectParts(long, 3_500);
    expect(chosen.map((part) => part.number)).toEqual(expect.arrayContaining([2, 3, 4]));
    expect(chosen.map((part) => part.number)).toEqual([...chosen.map((part) => part.number)].sort((a, b) => a - b));
    expect(chosen.reduce((sum, part) => sum + part.text.length, 0)).toBeLessThanOrEqual(3_500);
  });
});

describe("checking the answer against the report", () => {
  it("confirms every figure of a correct reading, and finds each passage's page itself", () => {
    const answer = correctAnswer();
    answer.rows[0]!.part = 4; // A wrong page given for revenue: the check finds the right one.
    const checked = checkStatementExtraction(answer, report);
    expect(checked.verified).toBe(checked.figures);
    expect(checked.figures).toBe(answer.rows.length * 2);
    expect(checked.rows[0]!.location).toBe("Page 2");
    expect(checked.fiscalYears.map((year) => year.fiscalYear)).toEqual([2024, 2025]);
  });

  it("preserves the sign of a loss and checks even a single proposed year against the header", () => {
    const check = (values: number[]) => {
      const answer = correctAnswer();
      const quote = "Net income (125) 80";
      answer.rows = [{ line: "income.netIncome", printedLabel: "Net income", quote, part: 1, scale: "millions",
        values: values.map((value, i) => ({ fiscalYear: 2025 - i, value })) }];
      const result = checkStatementExtraction(answer, { format: "PDF", parts: [{ number: 1, location: "Page 1", text: "USD millions\n2025 2024\n" + quote }] });
      return result.rows[0]!.values.map((v) => v.status);
    };
    expect(check([125, 80])).toEqual(["number-not-in-quote", "verified"]);
    expect(check([80])).toEqual(["wrong-column"]);
    expect(check([-125, 80])).toEqual(["verified", "verified"]);
  });

  it("leaves out a figure whose passage is not in the report, or does not state it", () => {
    const answer = correctAnswer();
    answer.rows[0]!.quote = "Revenue 1,350.0 1,100.0"; // Not what the report says.
    answer.rows[1]!.values[0]!.value = 755; // Not in the passage.
    answer.rows[2]!.values.push({ fiscalYear: 2023, value: 400 }); // A year the answer did not list.
    answer.rows.push({ ...answer.rows[4]! }); // Operating profit given twice.
    const checked = checkStatementExtraction(answer, report);
    const status = (row: number, year: number) => checked.rows[row]!.values.find((value) => value.fiscalYear === year)!.status;
    expect(status(0, 2025)).toBe("quote-not-found");
    expect(status(0, 2024)).toBe("quote-not-found");
    expect(checked.rows[0]!.location).toBeNull();
    expect(status(1, 2025)).toBe("number-not-in-quote");
    expect(status(1, 2024)).toBe("verified");
    expect(status(2, 2023)).toBe("year-unknown");
    expect(status(checked.rows.length - 1, 2025)).toBe("duplicate");
    expect(checked.figures - checked.verified).toBe(4);
  });

  it("finds a passage copied with its spacing changed", () => {
    const answer = correctAnswer();
    answer.rows[0]!.quote = "Revenue  1,250.0\n1,100.0";
    expect(checkStatementExtraction(answer, report).rows[0]!.values.every((value) => value.status === "verified")).toBe(true);
  });

  it("reads a passage's numbers whole, brackets and all, and a dash as zero", () => {
    expect(passageStates("Cost of sales (750.0) (660.0)", 750, "income.costOfRevenue")).toBe(true);
    expect(passageStates("Net income (£750.0) €-660.0", 750)).toBe(false);
    expect(passageStates("Net income (£750.0) €-660.0", -660)).toBe(true);
    expect(passageStates("Cost of sales (750.0) (660.0)", -660)).toBe(true);
    expect(passageStates("Cost of sales (750.0) (660.0)", 75)).toBe(false);
    expect(passageStates("Preference shares — —", 0)).toBe(true);
    expect(passageStates("Preference shares | - | 12", 0)).toBe(true);
    expect(passageStates("Preference shares 12 14", 0)).toBe(false);
  });

  it("keeps only a well-formed currency and SIC code", () => {
    const answer = { ...correctAnswer(), currency: "pounds", sic: "34" };
    const checked = checkStatementExtraction(answer, report);
    expect(checked.currency).toBeNull();
    expect(checked.sic).toBeNull();
  });
});
