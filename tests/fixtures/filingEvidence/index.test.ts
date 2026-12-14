import { describe, expect, it } from "vitest";
import { PRO_FORMA_QUARTER } from "@/workspace/kinds/reit";
import { filingEvidence } from ".";

describe("filing excerpt proofs", () => {
  const source = { ticker: "VMRK", ...PRO_FORMA_QUARTER.VMRK! };
  const evidence = filingEvidence(source, "reitFilingText");

  it("rejects changed wording, numbers and absent evidence", () => {
    expect(() => evidence.verify([source.words.replace("Rental", "Other")])).toThrow("Unverified excerpt");
    expect(() => evidence.verify([source.words.replace("1,588,012", "1,588,013")])).toThrow("Unverified excerpt");
    expect(() => evidence.verify([])).toThrow("Unverified excerpt");
  });

  it("rejects a different issuer, accession, document or parser for the same words", () => {
    for (const change of [{ ticker: "EXR" }, { accession: "0000000000-00-000000" }, { url: source.url + ".other" }]) {
      expect(() => filingEvidence({ ...source, ...change }, "reitFilingText").verify([source.words])).toThrow("Unverified filing identity");
    }
    expect(() => filingEvidence(source, "filingWords").verify([source.words])).toThrow("Unverified filing identity");
  });
});
