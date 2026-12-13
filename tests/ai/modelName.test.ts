import { describe, expect, it } from "vitest";
import { Spend } from "@/ai/spend";
import scores from "../../evals/results/latest.json";
import { parseUpload } from "@/components/upload/uploads";
import { dealsFromCsv } from "@/workspace/deals";

describe("legacy AI attribution", () => {
  it("removes model metadata from saved uploads without changing names or evidence", () => {
    const fileName = "Claude Holdings 2024.pdf";
    const citation = "GPT-6 was mentioned in the filing.";
    const stored = parseUpload(JSON.stringify({
      workspace: { company: {
        report: { model: "claude-sonnet-5-5", fileName },
        warnings: [
          { code: "figures-left-out", message: "2 of the 36 figures Claude read could not be confirmed in the report's text and were left out." },
          { code: "source-note", message: citation },
        ],
      } },
    }));
    expect(stored?.workspace.company.report).toEqual({ model: "AI", fileName });
    expect(stored?.workspace.company.warnings.map(w => w.message)).toEqual([
      "2 of the 36 figures read by AI could not be confirmed in the report's text and were left out.",
      citation,
    ]);
  });

  it("recognises generated credits in CSV imports regardless of model version", () => {
    const csv = [
      "target,enterprise_value_musd,source",
      "Steel,100,Read by GPT-6.3 Astra High from pasted announcement text; each figure found in the text",
      "Paper,120,Read by Claude Smith from the SEC filing",
    ].join("\n");
    const result = dealsFromCsv(csv, i => "test-" + i);
    expect(result.deals.map(d => d.source)).toEqual([
      "Read by AI from pasted announcement text; each figure found in the text",
      "Read by Claude Smith from the SEC filing",
    ]);
  });
});

it("anonymizes published token counts while preserving model-specific pricing", () => {
  const spend = new Spend();
  const usage = { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
  spend.add("claude-sonnet-5-5", usage);
  spend.add("claude-opus-5-5", usage);
  expect(spend.dollars()).toBe(6);
  expect(spend.report()).toContain("AI 2: 1,000,000 input tokens");
  expect(spend.report()).not.toMatch(/claude|sonnet|opus/i);
  expect(scores.model).toBe("AI");
  expect(scores.spend).toMatch(/^AI: /);
});
