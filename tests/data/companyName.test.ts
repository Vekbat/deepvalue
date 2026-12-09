import { describe, expect, it } from "vitest";
import { cleanCompanyName, displayName } from "@/data/companyName";
import { DEMO_TICKERS } from "@/data/demo/companies";

describe("company names", () => {
  it("drop the SEC's re-registration and state markers", () => {
    expect(cleanCompanyName("COSTCO WHOLESALE CORP /NEW")).toBe("Costco Wholesale Corp.");
    expect(cleanCompanyName("EXAMPLE HOLDINGS INC /DE/")).toBe("Example Holdings Inc.");
    expect(cleanCompanyName("Tesla, Inc.")).toBe("Tesla, Inc.");
  });

  it("turn capitals into ordinary casing, keeping initials and legal forms", () => {
    expect(cleanCompanyName("LOCKHEED MARTIN CORP")).toBe("Lockheed Martin Corp.");
    expect(cleanCompanyName("JPMORGAN CHASE & CO")).toBe("Jpmorgan Chase & Co.");
    expect(cleanCompanyName("INTERNATIONAL BUSINESS MACHINES CORP")).toBe("International Business Machines Corp.");
    expect(cleanCompanyName("HCA HOLDINGS INC")).toBe("HCA Holdings Inc.");
    expect(cleanCompanyName("BANK OF AMERICA CORP")).toBe("Bank of America Corp.");
    expect(cleanCompanyName("COCA COLA FEMSA")).toBe("Coca Cola Femsa");
  });

  it("read the SEC's spelling of a .com name", () => {
    expect(cleanCompanyName("AMAZON COM INC")).toBe("Amazon.com Inc.");
  });

  it("leave a name that already has ordinary casing as it is", () => {
    expect(cleanCompanyName("HCA Healthcare, Inc.")).toBe("HCA Healthcare, Inc.");
    expect(cleanCompanyName("Alphabet Inc.")).toBe("Alphabet Inc.");
  });

  it("use the name in common use for every company with saved data", () => {
    for (const ticker of DEMO_TICKERS) {
      const name = displayName(ticker, "SOME REGISTRANT NAME INC");
      expect(name, ticker).not.toBe("Some Registrant Name Inc.");
      expect(name, ticker).not.toMatch(/\b(INC|CORP|CO)\b/);
    }
    expect(displayName("cost", "COSTCO WHOLESALE CORP /NEW")).toBe("Costco");
    // An S&P 500 member takes its name in common use from the universe list; any other company keeps its registrant name.
    expect(displayName("TSLA", "Tesla, Inc.")).toBe("Tesla");
    expect(displayName("ZZZZ", "Example Holdings, Inc.")).toBe("Example Holdings, Inc.");
  });
});
