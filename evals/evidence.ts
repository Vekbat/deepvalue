// Offline regression corpus. The labels describe support in each passage,
// not whether the hypothetical transaction or forecast actually occurred.
import { checkExtraction, DealExtractionSchema, type FigureField } from "../src/ai/dealExtraction";
import { checkMemo } from "../src/ai/memoText";
import examples from "../src/ai/saved/examples.json";

type DealCase = [
  field: FigureField,
  amount: number,
  quote: string | null,
  expected: boolean,
  text?: string,
  basis?: string,
];
const mixed = "Equity value of $3 billion and enterprise value of $4 billion.";
const operations = "The target reported revenue of $300 million and EBITDA of $42 million for FY2025.";
const deals: DealCase[] = [
  ["enterpriseValueMillions", 3000, mixed, false],
  ["enterpriseValueMillions", 4000, mixed, true],
  ["equityValueMillions", 4000, mixed, false],
  ["equityValueMillions", 3000, mixed, true],
  ["equityValueMillions", 3000, "about US$3bn in equity value", true],
  ["enterpriseValueMillions", 3500, "transaction value of $3.5 billion, including net debt", true],
  ["enterpriseValueMillions", 3500, "transaction value of $3.5 billion", false],
  ["enterpriseValueMillions", 3500, "$3.5 billion", false, "equity value of $3.5 billion"],
  ["enterpriseValueMillions", 3500, "enterprise value of $3.5 billion", false, ""],
  ["premiumPercent", 25, "A price of $25 per share", false],
  ["premiumPercent", 25, "A 25% premium over the close", true],
  ["premiumPercent", 25, "A 25% EBITDA margin and a premium of 18%", false],
  ["premiumPercent", 25, null, false],
  ["premiumPercent", 25, "A premium of 25.10%", false],
  ["offerPricePerShare", 25, "A 25% premium", false],
  ["offerPricePerShare", 25, "For $25 per share", true],
  ["offerPricePerShare", 25, "Closing share price of $25 per share", false],
  ["offerPricePerShare", 25, "For C$25 per share", false],
  ["revenueMillions", 300, operations, true, operations, "FY2025"],
  ["revenueMillions", 300, operations, false, operations, "FY2024"],
  ["revenueMillions", 42, operations, false],
  ["ebitdaMillions", 42, operations, true],
  ["ebitdaMillions", 300, operations, false],
  ["ebitdaMillions", 42, "Projected EBITDA of $42 million", false],
  ["ebitdaMillions", 42, "EBITDA of $42 million", false, "Projected EBITDA of $42 million"],
  ["ebitdaMillions", 42, "EBITDA of -$42 million", false],
  ["ebitdaMillions", -42, "EBITDA of -$42 million", true],
  ["ebitdaMillions", 42, "EBITDA of €42 million", false],
  ["ebitdaMillions", 42, "EBITDA of 42 million euros", false],
  ["ebitdaMillions", 42, "EBITDA of $42 million", false, "Harbor reported EBITDA of $42 million."],
  ["ebitdaMillions", 42, "EBITDA of $42 million", false, "Combined EBITDA of $42 million."],
  ["ebitdaMillions", 42, "EBITDA of $42 billion", false],
  ["ebitdaMillions", 42, "EBITDA of $42 million", false, "EBITDA of $42 millionaires"],
];

type MemoCase = [prose: string, label: string, value: string, expected: boolean];
const memos: MemoCase[] = [
  ["WACC is 11.5%.", "Gross margin", "11.5%", false],
  ["WACC is 11.5% in FY2024.", "FY2025 WACC", "11.5%", false],
  ["WACC is 11.5% in FY2024.", "FY2024 WACC", "11.5%", true],
  ["Gross margin was 11.5%.", "FY2025 WACC", "11.5%", false],
  ["Discount rate is 11.5%.", "WACC", "11.50%", true],
  ["The rate is 11.5% WACC.", "Gross margin", "11.5%", false],
  ["The base case DCF implies $15.", "DCF value per share, upside case", "$15", false],
  ["The base case DCF implies $15.", "DCF value per share, base case", "$15", true],
  ["Revenue grew to $320 million.", "Sales", "$320 million", true],
  ["Net debt was $320 million.", "Revenue", "$320 million", false],
  ["Equity value was $320 million.", "Enterprise value", "$320 million", false],
  ["The EV / EBITDA multiple was 11.5x.", "EV / EBITDA", "11.5x", true],
  ["The EV / EBITDA multiple was 11.5x.", "P / E", "11.5x", false],
  ["Revenue was $320 billion.", "Revenue", "$320 million", false],
  ["FY2025 EBITDA margin was 11.5%.", "EBITDA margin, LTM", "11.5%", false],
];

export function evaluateEvidence() {
  const saved = examples.extraction;
  const example = DealExtractionSchema.parse(saved.checked.extraction);
  const decisions = [
    ...deals.map(([field, value, quote, expected, text, basis]) => {
      const answer = { ...example, [field]: { value, quote, basis: basis ?? null } };
      const figure = checkExtraction(answer, text ?? quote ?? "").figures.find((f) => f.field === field)!;
      return { field, expected, accepted: figure.status === "verified", quote };
    }),
    ...memos.map(([headline, label, value, expected]) => {
      const checked = checkMemo(
        { headline, summary: "", sections: [], caveats: [] },
        { company: "Example AG", ticker: "EX", asOf: "2026-12-08", facts: [{ label, value }] },
      );
      return {
        field: label,
        expected,
        accepted: checked.figures === 1 && checked.unsupported.length === 0,
        quote: headline,
      };
    }),
  ];
  const supported = decisions.filter((d) => d.expected);
  const accepted = decisions.filter((d) => d.accepted);
  const falsePositives = accepted.filter((d) => !d.expected).length;
  const correct = accepted.length - falsePositives;
  const abstentions = decisions.length - supported.length;
  const replay = checkExtraction(example, saved.text);
  return {
    total: decisions.length,
    supported: supported.length,
    unsupportedAccepted: falsePositives,
    correctAbstentions: abstentions - falsePositives,
    precision: accepted.length ? correct / accepted.length : null,
    recall: correct / supported.length,
    accuracy: (correct + abstentions - falsePositives) / decisions.length,
    citationReplay: { stated: replay.stated, verified: replay.verified },
    failures: decisions.filter((d) => d.accepted !== d.expected),
  };
}
