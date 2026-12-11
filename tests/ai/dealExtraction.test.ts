import { describe, expect, it } from "vitest";
import {
  checkExtraction,
  dealFromExtraction,
  DealExtractionSchema,
  EXTRACTION_SYSTEM,
  FIGURE_FIELDS,
  normalise,
  numbersIn,
  quoteStates,
  type DealExtraction,
} from "@/ai/dealExtraction";

// An invented announcement, in the wording such announcements use.
const TEXT = `NORTHFIELD, Ill. — Harbor Industrial Corp. (“Harbor”) today announced a definitive agreement to acquire
Meridian Flow Systems, Inc. for $42.50 per share in cash, representing a total enterprise value of approximately
$3.2 billion, including the assumption of $410 million of net debt. The offer represents a premium of 34% to
Meridian’s closing share price on March 3, 2025. Meridian generated revenue of $1,180 million and adjusted EBITDA
of $236 million in fiscal year 2024.`;

const none = { value: null, quote: null, basis: null };
const extraction = (fields: Partial<DealExtraction> = {}): DealExtraction => ({
  target: "Meridian Flow Systems, Inc.",
  acquirer: "Harbor Industrial Corp.",
  announced: "2025-03-04",
  consideration: "cash",
  enterpriseValueMillions: { value: 3200, quote: "a total enterprise value of approximately\n$3.2 billion", basis: "includes assumed net debt" },
  equityValueMillions: none,
  offerPricePerShare: { value: 42.5, quote: "for $42.50 per share in cash", basis: null },
  premiumPercent: { value: 34, quote: "a premium of 34% to\nMeridian's closing share price", basis: null },
  revenueMillions: { value: 1180, quote: "revenue of $1,180 million", basis: "fiscal year 2024" },
  ebitdaMillions: { value: 236, quote: "adjusted EBITDA\nof $236 million in fiscal year 2024", basis: "fiscal year 2024, adjusted" },
  notes: "",
  ...fields,
});

describe("the schema", () => {
  it("accepts a full answer and one with nothing stated", () => {
    expect(DealExtractionSchema.safeParse(extraction()).success).toBe(true);
    const empty = Object.fromEntries(FIGURE_FIELDS.map((field) => [field, none]));
    expect(DealExtractionSchema.safeParse({ target: null, acquirer: null, announced: null, consideration: "unknown", ...empty, notes: "Not an acquisition." }).success).toBe(true);
  });

  it("rejects an answer that leaves a field out or invents a kind of consideration", () => {
    const withoutNotes: Record<string, unknown> = { ...extraction() };
    delete withoutNotes.notes;
    expect(DealExtractionSchema.safeParse(withoutNotes).success).toBe(false);
    expect(DealExtractionSchema.safeParse({ ...extraction(), consideration: "barter" }).success).toBe(false);
    expect(DealExtractionSchema.safeParse({ ...extraction(), revenueMillions: { value: "1180", quote: null, basis: null } }).success).toBe(false);
  });

  it("tells the model not to compute what the text does not state", () => {
    expect(EXTRACTION_SYSTEM).toContain("Do not compute a figure the text does not give");
    expect(EXTRACTION_SYSTEM).toContain("character for character");
  });
});

describe("reading numbers out of a passage", () => {
  it("scales by the word that follows", () => {
    expect(numbersIn("approximately $3.2 billion")).toEqual([{ bare: 3.2, inMillions: 3200 }]);
    expect(numbersIn("$410 million of net debt")).toEqual([{ bare: 410, inMillions: 410 }]);
    expect(numbersIn("US$68.7bn")).toEqual([{ bare: 68.7, inMillions: 68700 }]);
    expect(numbersIn("$1.2 trillion")).toEqual([{ bare: 1.2, inMillions: 1_200_000 }]);
  });

  it("reads thousands separators and leaves an unscaled number bare", () => {
    expect(numbersIn("revenue of $1,180 million and a 34% premium")).toEqual([
      { bare: 1180, inMillions: 1180 },
      { bare: 34, inMillions: null },
    ]);
  });

  it("accepts an amount stated with a scale word, in full dollars, or already in millions", () => {
    expect(quoteStates("enterpriseValueMillions", 2.5, "Enterprise value is $2.5 billion.")).toBe(false);
    expect(quoteStates("enterpriseValueMillions", 2500, "Enterprise value is $2.5 billion.")).toBe(true);
    expect(quoteStates("enterpriseValueMillions", 3200, "$3.2 billion")).toBe(true);
    expect(quoteStates("enterpriseValueMillions", 3200, "$3,200,000,000")).toBe(true);
    expect(quoteStates("revenueMillions", 1180, "Revenue 1,180 (in millions)")).toBe(true);
    expect(quoteStates("enterpriseValueMillions", 3200, "$4.1 billion")).toBe(false);
    expect(quoteStates("premiumPercent", 34, "a premium of 34%")).toBe(true);
    expect(quoteStates("premiumPercent", 34, "a premium of 43%")).toBe(false);
    expect(quoteStates("offerPricePerShare", 42.5, "$42.50 per share")).toBe(true);
  });
});

describe("checking an answer against the text", () => {
  it("verifies figures whose passages are in the text, across line breaks and curly quotes", () => {
    const checked = checkExtraction(extraction(), TEXT);
    expect(checked.stated).toBe(5);
    expect(checked.verified).toBe(5);
    expect(checked.figures.find((figure) => figure.field === "equityValueMillions")!.status).toBe("not-stated");
    // The text has a curly apostrophe and a line break where the passage has a straight one and a newline.
    expect(normalise("Meridian’s closing")).toBe("meridian's closing");
  });

  it("catches a passage that is not in the text", () => {
    const checked = checkExtraction(extraction({ ebitdaMillions: { value: 236, quote: "EBITDA of $236 million for the last twelve months", basis: null } }), TEXT);
    expect(checked.figures.find((figure) => figure.field === "ebitdaMillions")!.status).toBe("quote-not-found");
    expect(checked.verified).toBe(4);
  });

  it("catches a figure that its own passage does not state", () => {
    // A real passage, but the figure was computed, not read: 3,200 less 410.
    const checked = checkExtraction(extraction({ equityValueMillions: { value: 2790, quote: "including the assumption of $410 million of net debt", basis: null } }), TEXT);
    expect(checked.figures.find((figure) => figure.field === "equityValueMillions")!.status).toBe("number-not-in-quote");
  });

  it("catches a figure given with no passage", () => {
    const checked = checkExtraction(extraction({ revenueMillions: { value: 1180, quote: " ", basis: null } }), TEXT);
    expect(checked.figures.find((figure) => figure.field === "revenueMillions")!.status).toBe("no-quote");
  });
});

describe("turning a checked answer into a deal", () => {
  it("keeps verified figures, in the table's units", () => {
    const deal = dealFromExtraction(checkExtraction(extraction(), TEXT), "d1", "Extracted from pasted text");
    expect(deal).toMatchObject({
      id: "d1",
      target: "Meridian Flow Systems, Inc.",
      acquirer: "Harbor Industrial Corp.",
      announced: "2025-03-04",
      enterpriseValue: 3200,
      revenue: 1180,
      ebitda: 236,
      premium: 0.34,
      consideration: "cash",
      source: "Extracted from pasted text",
    });
    expect(deal.sample).toBeUndefined();
  });

  it("leaves out every figure that failed its check", () => {
    const checked = checkExtraction(
      extraction({
        enterpriseValueMillions: { value: 9999, quote: "a total enterprise value of approximately\n$3.2 billion", basis: null },
        premiumPercent: { value: 34, quote: "a premium that the board considered compelling", basis: null },
      }),
      TEXT,
    );
    const deal = dealFromExtraction(checked, "d1", "x");
    expect(deal.enterpriseValue).toBeNull();
    expect(deal.premium).toBeNull();
    expect(deal.revenue).toBe(1180);
  });

  it("does not pass on a date in the wrong form, or a missing name", () => {
    const deal = dealFromExtraction(checkExtraction(extraction({ target: " ", acquirer: null, announced: "March 4, 2025" }), TEXT), "d1", "x");
    expect(deal).toMatchObject({ target: "Not named", acquirer: "Not stated", announced: "" });
  });
});
