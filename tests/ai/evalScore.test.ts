import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkExtraction, FIGURE_FIELDS, type DealExtraction } from "@/ai/dealExtraction";
import { scoreDeal, summarise, type EvalDeal } from "../../evals/score";
import { htmlToText } from "../../evals/sources";

const none = { value: null, quote: null, basis: null };
const answer = (fields: Partial<DealExtraction> = {}): DealExtraction => ({
  target: "Splunk Inc.",
  acquirer: "Cisco Systems, Inc.",
  announced: "2023-09-21",
  consideration: "cash",
  enterpriseValueMillions: none,
  equityValueMillions: { value: 28000, quote: "approximately $28 billion in equity value", basis: null },
  offerPricePerShare: { value: 157, quote: "$157 per share in cash", basis: null },
  premiumPercent: none,
  revenueMillions: none,
  ebitdaMillions: none,
  notes: "",
  ...fields,
});
const TEXT = "Cisco intends to acquire Splunk for $157 per share in cash, representing approximately $28 billion in equity value.";
const deals = (JSON.parse(readFileSync(new URL("../../evals/deals.json", import.meta.url), "utf8")) as { deals: EvalDeal[] }).deals;
const splunk = deals.find((deal) => deal.id === "splunk-cisco-2023")!;
const activision = deals.find((deal) => deal.id === "activision-microsoft-2022")!;

describe("the evaluation set", () => {
  it("has at least five deals, each from SEC EDGAR, each saying what the text does not state", () => {
    expect(deals.length).toBeGreaterThanOrEqual(5);
    for (const deal of deals) {
      expect(deal.url, deal.id).toMatch(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d+\/[\w.-]+\.htm$/);
      expect(deal.expected.announced, deal.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Object.values(deal.expected.figures).some((value) => value === null), deal.id).toBe(true);
      for (const field of Object.keys(deal.expected.figures)) expect(FIGURE_FIELDS as readonly string[], deal.id).toContain(field);
    }
    expect(new Set(deals.map((deal) => deal.id)).size).toBe(deals.length);
  });
});

describe("scoring an extraction", () => {
  it("gives full marks to a correct answer", () => {
    const score = scoreDeal(splunk, checkExtraction(answer(), TEXT));
    expect(score.correct).toBe(score.total);
    expect(score.total).toBe(10);
    expect(score.invented).toBe(0);
    expect([score.verified, score.stated]).toEqual([2, 2]);
  });

  it("counts a figure the text does not state as invented, apart from other mistakes", () => {
    // Splunk's premium was widely reported as 31%, but this announcement does not state it.
    const score = scoreDeal(splunk, checkExtraction(answer({ premiumPercent: { value: 31, quote: "a premium of 31%", basis: null } }), TEXT));
    expect(score.invented).toBe(1);
    expect(score.fields.find((field) => field.field === "premiumPercent")).toMatchObject({ verdict: "invented", expected: "not stated", got: "31" });
    // The app's own check also catches it: the passage is not in the text.
    expect(score.verified).toBe(2);
    expect(score.stated).toBe(3);
  });

  it("tells a missed figure from a wrong one", () => {
    const missed = scoreDeal(splunk, checkExtraction(answer({ offerPricePerShare: none }), TEXT));
    expect(missed.fields.find((field) => field.field === "offerPricePerShare")!.verdict).toBe("missed");
    const wrong = scoreDeal(splunk, checkExtraction(answer({ equityValueMillions: { value: 28, quote: "$28 billion", basis: null } }), TEXT));
    expect(wrong.fields.find((field) => field.field === "equityValueMillions")!.verdict).toBe("wrong");
  });

  it("accepts a name that contains the expected one, and any of several stated values", () => {
    const vmware = deals.find((deal) => deal.id === "vmware-broadcom-2022")!;
    const base = answer({ target: "VMware, Inc.", acquirer: "Broadcom Inc.", announced: "2022-05-26", consideration: "mixed", equityValueMillions: { value: 61000, quote: null, basis: null }, premiumPercent: { value: 44, quote: null, basis: null } });
    for (const price of [142.5, 138.23]) {
      const score = scoreDeal(vmware, checkExtraction({ ...base, offerPricePerShare: { value: price, quote: null, basis: null } }, ""));
      expect(score.correct).toBe(score.total);
    }
  });

  it("takes one transaction value in either place, but not in both", () => {
    const base = answer({ target: "Activision Blizzard", acquirer: "Microsoft Corp.", announced: "2022-01-18", offerPricePerShare: { value: 95, quote: null, basis: null }, equityValueMillions: none });
    const value = { value: 68700, quote: null, basis: null };
    const field = "transaction value (enterprise or equity, not both)";
    const verdict = (extraction: DealExtraction) => scoreDeal(activision, checkExtraction(extraction, "")).fields.find((entry) => entry.field === field)!.verdict;
    expect(verdict({ ...base, enterpriseValueMillions: value })).toBe("correct");
    expect(verdict({ ...base, equityValueMillions: value })).toBe("correct");
    expect(verdict({ ...base, enterpriseValueMillions: value, equityValueMillions: { value: 75000, quote: null, basis: null } })).toBe("invented");
    expect(verdict(base)).toBe("missed");
    expect(verdict({ ...base, enterpriseValueMillions: { value: 687, quote: null, basis: null } })).toBe("wrong");
  });

  it("adds deals up", () => {
    const good = scoreDeal(splunk, checkExtraction(answer(), TEXT));
    const bad = scoreDeal(splunk, checkExtraction(answer({ premiumPercent: { value: 31, quote: null, basis: null } }), TEXT));
    const summary = summarise([good, bad]);
    expect(summary).toMatchObject({ deals: 2, total: 20, correct: 19, invented: 1 });
    expect(summary.accuracy).toBeCloseTo(0.95, 12);
    expect(summarise([]).accuracy).toBe(0);
  });
});

describe("reading a filing's text", () => {
  it("drops tags and scripts, decodes entities, and keeps one paragraph a line", () => {
    const html = "<html><head><title>x</title><style>p{}</style></head><body><p>Cisco&nbsp;to acquire Splunk&rsquo;s business for&#160;$157 &amp; change</p><div>Second&#146;s line<br>third</div><script>alert(1)</script></body></html>";
    expect(htmlToText(html)).toBe("Cisco to acquire Splunk's business for $157 & change\nSecond's line\nthird");
  });
});
