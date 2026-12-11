import { describe, expect, it } from "vitest";
import { METHOD_LABEL as BANK, bankShortMethod } from "@/workspace/kinds/bank";
import { METHOD_LABEL as REIT, reitShortMethod } from "@/workspace/kinds/reit";
import { METHOD_LABEL as INSURER, insurerShortMethod } from "@/workspace/kinds/insurer";

describe("the first page's short method names", () => {
  it("names every bank method", () => {
    expect(bankShortMethod(BANK.excessReturn)).toBe("Excess return");
    expect(bankShortMethod(BANK.priceEarnings)).toBe("P/E");
    expect(bankShortMethod(BANK.priceToTangibleBook)).toBe("P/TBV");
    expect(bankShortMethod("something else")).toBeUndefined();
  });
  it("names every REIT method, including a NAV with its basis and an indicative EV/EBITDA", () => {
    expect(reitShortMethod(`${REIT.nav} at peers' cap rate`)).toBe("NAV");
    expect(reitShortMethod(`${REIT.evToEbitda} (indicative)`)).toBe("EV/EBITDA");
    expect(reitShortMethod(REIT.priceToAffo)).toBe("P/AFFO");
    expect(reitShortMethod(REIT.priceToFfo)).toBe("P/FFO");
    expect(reitShortMethod(REIT.dividendDiscount)).toBe("Dividend discount");
  });
  it("names every insurer method, on book or on book excluding AOCI", () => {
    expect(insurerShortMethod(INSURER.book)).toBe("Excess return");
    expect(insurerShortMethod(INSURER.bookExAoci)).toBe("Excess return");
    expect(insurerShortMethod(INSURER.priceEarnings)).toBe("P/E");
  });
});
