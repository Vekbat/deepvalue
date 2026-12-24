// Advice in a memo's sentence (scripts/memos/checks.ts, `adviceIn`): what the slot checks refuse in a draft and in a
// reviewer's edit, whatever the subject, and the ordinary sentences that only look like it.
import { describe, expect, it } from "vitest";
import { adviceIn } from "../../scripts/memos/checks";

const aapl = { ticker: "AAPL", company: "Apple" };

describe("memo checks: advice", () => {
  it("finds advice, ratings, price targets and forecasts of the price, not a view on an assumption", () => {
    for (const sentence of ["Investors should buy the shares.", "We recommend buying the stock.", "Our price target is $400.00.",
      "The shares will rise after the filing.", "This is an attractive entry point.", "We would sell the shares here."]) {
      expect(adviceIn(sentence), sentence).not.toEqual([]);
    }
    for (const sentence of ["The terminal growth assumption deserves the most scrutiny.", "The price implies 25.9% growth a year.",
      "A buyer would hold the cash flows for five years."]) {
      expect(adviceIn(sentence), sentence).toEqual([]);
    }
  });

  it("finds a rating stated as what the stock is and an order naming the issuer (review finding #6)", () => {
    for (const sentence of ["Buy AAPL now.", "The stock is a sell.", "It remains a strong buy at this price.", "Sell into the rally.",
      "Investors could buy AAPL at $338.65.", "We would be selling Apple shares here."]) {
      expect(adviceIn(sentence, aapl), sentence).not.toEqual([]);
    }
    // Words that only look like advice.
    const agilent = { ticker: "A", company: "Agilent" };
    for (const sentence of ["Sell-side estimates assume 8.0% growth.", "Buyback spending is not in the facts.", "Short interest is not in the facts.",
      "The gap remains a short distance.", "Customers buy Apple devices on contract.", "The parent is a holding company.", "A buyer would buy a stake."]) {
      expect(adviceIn(sentence, sentence.includes("stake") ? agilent : aapl), sentence).toEqual([]);
    }
  });

  it("finds a rating however it is named, and an order to hold, trim or avoid the issuer", () => {
    for (const sentence of ["Our rating is Strong Buy.", "Hold AAPL.", "The recommendation: Hold.", "We upgrade the shares to Outperform.",
      "AAPL is rated a buy.", "It is a buy-rated stock.", "We rate AAPL a Buy.", "Our stance remains neutral.", "Apple is a strong buy at $338.65.",
      "We would avoid Apple here.", "Investors could trim AAPL now.", "Add to AAPL on weakness.", "Stay away from Apple.", "Overweight AAPL.",
      "Recommendation — Underperform."]) {
      expect(adviceIn(sentence, aapl), sentence).not.toEqual([]);
    }
    expect(["Our rating is Strong Buy.", "Hold AAPL."].map((x) => adviceIn(x, aapl))).toEqual([['a rating: "Our rating is Strong Buy."'], ['a trading instruction: "Hold AAPL."']]);
    // The same verbs and words describing something else.
    for (const sentence of ["Hold the WACC at 9.97% and the value is $142.03.", "Funds hold Apple for years.", "If rates hold at current levels, the DCF stands.",
      "Customers who upgrade tend to buy new devices.", "A sponsor could own Apple at 37.0x EBITDA.", "Strong buyer demand supports revenue.",
      "Reduce the WACC by a point and the value rises to $162.80.", "The rating agencies watch leverage.", "Apple holds cash; customers keep Apple devices."]) {
      expect(adviceIn(sentence, aapl), sentence).toEqual([]);
    }
  });
});
