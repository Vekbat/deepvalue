import { describe, expect, it } from "vitest";
import { checkMemo, MEMO_SYSTEM, MemoRequestSchema, memoSegments, MemoSchema, memoText, memoUserMessage, type Memo, type MemoRequest } from "@/ai/memo";

const request: MemoRequest = {
  company: "Meridian Flow Systems",
  ticker: "MFS",
  asOf: "2026-12-08",
  facts: [
    { label: "DCF value per share, base case", value: "$725.58" },
    { label: "DCF value per share, downside to upside", value: "$523.15 to $957.09" },
    { label: "WACC", value: "6.88%" },
    { label: "Terminal value as a share of enterprise value", value: "81.9%" },
    { label: "Revenue, last twelve months", value: "$78,701 million" },
    { label: "What a sponsor could pay for a 20% yearly return", value: "$412.38" },
    { label: "Caveat", value: "Operating income is not reported and is estimated." },
  ],
};

const memo = (fields: Partial<Memo> = {}): Memo => ({
  headline: "The DCF values Meridian Flow Systems at $725.58 a share in the base case.",
  summary: "Across three cases the DCF gives $523.15 to $957.09. A sponsor seeking a 20% return could pay $412.38.",
  sections: [
    { heading: "Discounted cash flow", paragraphs: ["At a WACC of 6.88% the terminal value is 81.9% of enterprise value, on revenue of $78,701 million."] },
  ],
  caveats: ["Operating income is estimated, so the margins rest on an estimate."],
  ...fields,
});

describe("the memo's instructions", () => {
  it("give the model only the facts, and forbid new figures and advice", () => {
    expect(MEMO_SYSTEM).toContain("These are the only figures you may use");
    expect(MEMO_SYSTEM).toContain("Do not compute new figures");
    expect(MEMO_SYSTEM).toContain("Do not recommend buying, selling or holding");
    const message = memoUserMessage(request);
    expect(message).toContain("- WACC: 6.88%");
    expect(message).toContain("Meridian Flow Systems (MFS), as of Dec 8, 2026");
  });

  it("accept a well-formed memo and request, and reject malformed ones", () => {
    expect(MemoSchema.safeParse(memo()).success).toBe(true);
    expect(MemoSchema.safeParse({ ...memo(), sections: "none" }).success).toBe(false);
    expect(MemoRequestSchema.safeParse(request).success).toBe(true);
    expect(MemoRequestSchema.safeParse({ ...request, ticker: "not a ticker" }).success).toBe(false);
    expect(MemoRequestSchema.safeParse({ ...request, facts: [] }).success).toBe(false);
  });
});

describe("checking a memo against its facts", () => {
  it("passes a memo whose every figure is in the facts", () => {
    const check = checkMemo(memo(), request);
    expect(check.unsupported).toEqual([]);
    // 725.58, 523.15, 957.09, 20, 412.38, 6.88, 81.9, 78,701: eight figures. "three" is a word, not a figure.
    expect(check.figures).toBe(8);
  });

  it("flags a rounded figure, a computed one and an invented one", () => {
    const check = checkMemo(
      memo({
        headline: "The DCF values the company at about $726 a share.",
        summary: "The upside case is $433.94 above the downside, and peers trade at 14.2x.",
      }),
      request,
    );
    expect(check.unsupported).toEqual(["$726", "$433.94", "14.2x"]);
  });

  it("reads a figure the same however it is punctuated", () => {
    const check = checkMemo(memo({ summary: "Revenue was $78701 million; the WACC is 6.880%." }), request);
    expect(check.unsupported).toEqual([]);
  });

  it("lets small counts and the date through, but not a small figure with decimals", () => {
    const counts = checkMemo(memo({ summary: "Over 5 years and 3 cases, as of 8 December 2026." }), request);
    expect(counts.unsupported).toEqual([]);
    const decimal = checkMemo(memo({ summary: "Leverage is 3.1x." }), request);
    expect(decimal.unsupported).toEqual(["3.1x"]);
  });

  it("links each figure to the fact it was found in, and keeps a sentence's full stop out of it", () => {
    const segments = memoSegments("The base case is $725.58. A 20% return pays $412.38, over 5 years; leverage is 3.1x.", request);
    const figures = segments.filter((segment) => segment.kind === "figure");
    expect(figures).toEqual([
      { kind: "figure", text: "$725.58", fact: 0 },
      { kind: "figure", text: "20%", fact: 5 },
      { kind: "figure", text: "$412.38", fact: 5 },
      { kind: "figure", text: "3.1x", fact: null },
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe("The base case is $725.58. A 20% return pays $412.38, over 5 years; leverage is 3.1x.");
  });

  it("reads dates and years as words, never as figures", () => {
    const segments = memoSegments("Priced on 2026-12-07 (Dec 7, 2026), for FY2025 and 2026, at $725.58, 7, 1,180.", request);
    // A comma after a number ends a clause; only one followed by three digits groups thousands.
    expect(segments.filter((segment) => segment.kind === "figure")).toEqual([
      { kind: "figure", text: "$725.58", fact: 0 },
      { kind: "figure", text: "1,180", fact: null },
    ]);
  });

  it("requires the same sign, currency, scale and unit", () => {
    const facts = [{ label: "WACC", value: "12.5%" }, { label: "Sales", value: "$24 million" }];
    const headline = "Revenue was $12.5 billion. Shares trade at 12.5x. WACC was -12.5%. Sales were $24 billion or €24 million.";
    const checked = checkMemo(memo({ headline, summary: "", sections: [], caveats: [] }), { ...request, facts });
    expect(checked.unsupported).toEqual(["$12.5", "12.5x", "-12.5%", "$24", "€24"]);
  });

  it("reads every part of the memo, caveats included", () => {
    expect(memoText(memo())).toContain("Operating income is estimated");
    const check = checkMemo(memo({ caveats: ["Net debt of $49,585 million is carried forward."] }), request);
    expect(check.unsupported).toEqual(["$49,585"]);
  });
});

describe("a memo on a company that reports in another currency", () => {
  const pounds: MemoRequest = {
    company: "John Lewis plc",
    ticker: "JL",
    asOf: "2026-12-08",
    facts: [
      { label: "DCF value per share, base case", value: "£7,772.49" },
      { label: "WACC", value: "8.42%" },
      { label: "Revenue, last twelve months", value: "£11,113 million" },
    ],
  };

  it("finds pound figures among the facts and strikes out ones that are not there", () => {
    const check = checkMemo(memo({ headline: "The DCF values John Lewis plc at £7,772.49 a share.", summary: "At a WACC of 8.42% the range is €12.50 wide.", sections: [], caveats: [] }), pounds);
    expect(check.unsupported).toEqual(["€12.50"]);
  });

  it("accepts a ticker made from digits and dots, as on exchanges outside the US", () => {
    expect(MemoRequestSchema.safeParse({ ...pounds, ticker: "7203.T" }).success).toBe(true);
    expect(MemoRequestSchema.safeParse({ ...pounds, ticker: "ULVR.L" }).success).toBe(true);
  });
});
