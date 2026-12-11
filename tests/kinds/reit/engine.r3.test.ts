// K5 round 3 (banker review 1): the REIT spec on the saved companies, rule by rule.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { readReit } from "@/workspace/kinds/reit";

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };

describe("AMT's dividends per share", () => {
  it("are the 10-K's declared distributions for fiscal 2025, standing for the twelve months no filing gives", async () => {
    const { financials } = await snapshotOf("AMT");
    const read = readReit(financials);
    expect(read.period?.isLtm).toBe(true);
    expect(read.figures.dividendsPerShare).toBe(6.8);
    const source = read.sources.dividendsPerShare?.source;
    expect(source?.kind).toBe("derived");
    expect(source?.kind === "derived" && source.formula).toContain("Common Stock $ 6.80 $ 3,180.8");
    expect(source?.kind === "derived" && source.formula).toContain("0001053507-26-000035");
  });
});
