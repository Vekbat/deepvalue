import { describe, expect, it } from "vitest";
import { LINE_KEYS } from "@/ai/statementExtraction";
import { LINE_LABEL, lineLabel } from "@/data/documents/labels";

describe("line names for an uploaded report's review", () => {
  it("names every line Claude is asked for, and nothing else", () => {
    expect(Object.keys(LINE_LABEL).sort()).toEqual([...LINE_KEYS].sort());
  });

  it("falls back to the key for a line it does not know", () => {
    expect(lineLabel("income.revenue")).toBe("Revenue");
    expect(lineLabel("income.unknown")).toBe("income.unknown");
  });
});
