import { beforeAll, describe, expect, it } from "vitest";
import { checkMemo, MemoRequestSchema, type Memo } from "@/ai/memo";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { SAMPLE_DEALS } from "@/workspace/deals";
import { memoFacts, type MemoFactsInput } from "@/workspace/memoFacts";
import { defaultInputs, evaluate, quoteInUse } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor, type PeerData } from "@/workspace/relative";
import { setSharePrice } from "@/workspace/store";

const reference = { riskFreeRate: 0.0501, equityRiskPremium: 0.0423, industryBeta: 0.9, industryDebtToEquity: 0.4 };
let hca: CompanyFinancials;
let peers: Record<string, PeerData>;
beforeAll(async () => {
  hca = (await loadSnapshot("HCA")).financials;
  peers = {};
  for (const ticker of ["JNJ", "UNH", "PG"]) {
    peers[ticker] = { ...peerFigures(toHistoricalFinancials((await loadSnapshot(ticker)).financials), ticker, "LTM"), price: 150, priceSource: "test", priceAsOf: "2026-12-07" };
  }
});

function input(options: { price?: number; peers?: string[]; sample?: boolean } = {}): MemoFactsInput {
  const financials = toHistoricalFinancials(hca);
  const defaults = defaultInputs(financials, null, reference);
  let inputs = { ...defaults.inputs, peers: options.peers ?? [], deals: options.sample ? SAMPLE_DEALS : [] };
  if (options.price) inputs = setSharePrice(inputs, options.price);
  const quote = quoteInUse(null, inputs, "HCA");
  const subject = peerFigures(financials, "HCA Healthcare", "LTM Sep 2026");
  return {
    company: hca,
    subject,
    quote,
    inputs,
    results: evaluate(financials, quote, inputs),
    comps: compsFor(subject, inputs, peers),
    precedents: precedentsFor(subject, inputs.deals, quote?.price ?? null),
    notes: defaults.notes,
  };
}

const value = (facts: ReturnType<typeof memoFacts>, label: string): string | undefined => facts.find((fact) => fact.label === label)?.value;

describe("the facts a memo is written from", () => {
  it("state each result exactly as the app shows it", () => {
    const source = input();
    const facts = memoFacts(source);
    expect(value(facts, "DCF value per share, base case")).toBe("$" + source.results.dcf.base.impliedSharePrice.toFixed(2));
    expect(value(facts, "DCF discount rate (WACC)")).toMatch(/^\d+\.\d{2}%$/);
    expect(value(facts, "Revenue, LTM Sep 2026")).toMatch(/^\$[\d,]+ million$/);
    expect(value(facts, "Buyout return to the sponsor (IRR), base case")).toMatch(/%$/);
    expect(value(facts, "Price per share a sponsor could pay for a 20% yearly return, base case")).toMatch(/^\$/);
  });

  it("say plainly which methods have no result, so the memo cannot write about them", () => {
    const facts = memoFacts(input());
    expect(value(facts, "Share price")).toContain("None available");
    expect(value(facts, "Trading comparables")).toContain("No result");
    expect(value(facts, "Precedent transactions")).toContain("No result");
  });

  it("give no figures at all from sample deals", () => {
    const facts = memoFacts(input({ sample: true }));
    expect(value(facts, "Precedent transactions")).toContain("sample deals");
    expect(facts.some((fact) => fact.label.startsWith("Deals'") || fact.label.includes("on deals'"))).toBe(false);
  });

  it("include the comparables once peers are priced, and what the price implies once there is one", () => {
    const facts = memoFacts(input({ price: 480, peers: ["JNJ", "UNH", "PG"] }));
    expect(value(facts, "Share price, entered by the analyst")).toBe("$480.00");
    expect(value(facts, "Peers' median EV / EBITDA")).toMatch(/x$/);
    expect(value(facts, "Value per share on peers' EV / EBITDA, lower to upper quartile")).toMatch(/^\$[\d,.]+ to \$[\d,.]+$/);
    expect(facts.some((fact) => fact.label.startsWith("Yearly revenue growth the share price implies"))).toBe(true);
  });

  it("carry every data caveat", () => {
    const facts = memoFacts(input());
    const caveats = facts.filter((fact) => fact.label === "Data note").map((fact) => fact.value);
    expect(caveats.some((text) => text.includes("Operating income is not reported"))).toBe(true);
    expect(caveats).toHaveLength(hca.warnings.filter((warning) => !warning.code.endsWith("-not-possible")).length);
  });

  it("fit the request the server accepts, and support a memo that quotes them", () => {
    const source = input({ price: 480, peers: ["JNJ", "UNH", "PG"] });
    const facts = memoFacts(source);
    const request = { company: "HCA Healthcare", ticker: "HCA", asOf: "2026-12-08", facts };
    expect(MemoRequestSchema.safeParse(request).success).toBe(true);

    // A memo that quotes facts word for word passes the check; one that rounds does not.
    const dcf = value(facts, "DCF value per share, base case")!;
    const wacc = value(facts, "DCF discount rate (WACC)")!;
    const memo: Memo = { headline: "The DCF gives " + dcf + " a share at a " + wacc + " discount rate.", summary: "", sections: [], caveats: [] };
    expect(checkMemo(memo, request).unsupported).toEqual([]);
    const rounded: Memo = { ...memo, headline: "The DCF gives about $" + (Math.round(source.results.dcf.base.impliedSharePrice) + 1) + " a share." };
    expect(checkMemo(rounded, request).unsupported).toHaveLength(1);
  });
});
