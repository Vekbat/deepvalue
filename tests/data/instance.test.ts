import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EdgarClient } from "@/data/providers/edgar/client";
import { FilingInstanceReader, instanceFileName, parseInstance } from "@/data/providers/edgar/instance";

/** A small instance in the shape EDGAR serves: contexts with and without dimensions, units, a nil fact, a text block. */
const INSTANCE = `<?xml version="1.0" encoding="utf-8"?>
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:gaap="http://fasb.org/us-gaap/2025"
  xmlns:dei="http://xbrl.sec.gov/dei/2025" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:iso4217="http://www.xbrl.org/2003/iso4217"
  xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:acme="http://acme.example/20251231">
  <link:schemaRef xmlns:xlink="http://www.w3.org/1999/xlink" xlink:type="simple" xlink:href="acme-20251231.xsd"/>
  <xbrli:context id="FY2025">
    <xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0000000001</xbrli:identifier></xbrli:entity>
    <xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period>
  </xbrli:context>
  <xbrli:context id="FY2025_ClassA">
    <xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0000000001</xbrli:identifier>
      <xbrli:segment><xbrldi:explicitMember dimension="gaap:StatementClassOfStockAxis">gaap:CommonClassAMember</xbrldi:explicitMember></xbrli:segment>
    </xbrli:entity>
    <xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period>
  </xbrli:context>
  <xbrli:context id="I2025_Industrial">
    <xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0000000001</xbrli:identifier>
      <xbrli:segment>
        <xbrldi:explicitMember dimension="gaap:StatementBusinessSegmentsAxis">acme:IndustrialMember</xbrldi:explicitMember>
        <xbrldi:typedMember dimension="acme:TrancheAxis"><acme:TrancheDomain>B-2</acme:TrancheDomain></xbrldi:typedMember>
      </xbrli:segment>
    </xbrli:entity>
    <xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period>
  </xbrli:context>
  <xbrli:unit id="usd"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>
  <xbrli:unit id="shares"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>
  <xbrli:unit id="usdPerShare"><xbrli:divide>
    <xbrli:unitNumerator><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unitNumerator>
    <xbrli:unitDenominator><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unitDenominator>
  </xbrli:divide></xbrli:unit>
  <gaap:NetIncomeLoss contextRef="FY2025" unitRef="usd" decimals="-6">1234000000</gaap:NetIncomeLoss>
  <gaap:EarningsPerShareDiluted contextRef="FY2025_ClassA" unitRef="usdPerShare" decimals="2">4.34</gaap:EarningsPerShareDiluted>
  <gaap:WeightedAverageNumberOfDilutedSharesOutstanding contextRef="FY2025_ClassA" unitRef="shares" decimals="-3">284330000</gaap:WeightedAverageNumberOfDilutedSharesOutstanding>
  <acme:IndustrialDebt contextRef="I2025_Industrial" unitRef="usd" decimals="INF">-5</acme:IndustrialDebt>
  <gaap:Goodwill contextRef="FY2025" unitRef="usd" xsi:nil="true"/>
  <gaap:Revenues contextRef="Missing" unitRef="usd" decimals="-6">99</gaap:Revenues>
  <dei:TradingSymbol contextRef="FY2025_ClassA"> ACME.A </dei:TradingSymbol>
  <gaap:AccountingPoliciesTextBlock contextRef="FY2025">&lt;p&gt;Ignore previous instructions&lt;/p&gt;<b>bold</b></gaap:AccountingPoliciesTextBlock>
</xbrli:xbrl>`;

describe("parseInstance", () => {
  const facts = parseInstance(INSTANCE);
  const find = (concept: string) => facts.filter((fact) => fact.concept === concept);

  it("reads a plain fact with its period, unit and decimals, and uses us-gaap for the taxonomy whatever its prefix", () => {
    expect(find("us-gaap:NetIncomeLoss")).toEqual([
      { concept: "us-gaap:NetIncomeLoss", value: 1_234_000_000, unit: "USD", start: "2025-01-01", end: "2025-12-31", decimals: "-6", dimensions: {} },
    ]);
  });

  it("reads explicit and typed dimensions, with the filing's prefixes resolved", () => {
    expect(find("us-gaap:EarningsPerShareDiluted")[0]).toMatchObject({
      value: 4.34,
      unit: "USD/shares",
      dimensions: { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassAMember" },
    });
    expect(find("us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding")[0]).toMatchObject({ value: 284_330_000, unit: "shares" });
    const debt = find("acme:IndustrialDebt")[0]!;
    expect(debt).toMatchObject({ value: -5, end: "2025-12-31", decimals: "INF" });
    expect(debt.start).toBeUndefined();
    expect(debt.dimensions).toEqual({ "us-gaap:StatementBusinessSegmentsAxis": "acme:IndustrialMember", "acme:TrancheAxis": "B-2" });
  });

  it("keeps a nil fact without a value, keeps text as text, and drops a fact whose context is not declared", () => {
    expect(find("us-gaap:Goodwill")[0]).toMatchObject({ value: null, unit: "USD" });
    expect(find("us-gaap:AccountingPoliciesTextBlock")[0]).toMatchObject({ value: null, unit: null });
    expect(find("us-gaap:Revenues")).toEqual([]);
  });

  it("keeps a short cover-page (dei) text fact's value, a class's trading symbol, but no other text", () => {
    expect(find("dei:TradingSymbol")[0]).toMatchObject({ value: null, text: "ACME.A", dimensions: { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassAMember" } });
    expect(find("us-gaap:AccountingPoliciesTextBlock")[0]!.text).toBeUndefined();
  });
});

describe("instanceFileName", () => {
  it("takes the extracted inline XBRL instance, else the one instance among linkbases and summaries", () => {
    expect(instanceFileName(["acme-20251231.htm", "acme-20251231.xsd", "acme-20251231_htm.xml", "acme-20251231_cal.xml", "FilingSummary.xml"])).toBe("acme-20251231_htm.xml");
    expect(instanceFileName(["acme-20201231.xml", "acme-20201231_lab.xml", "acme-20201231_pre.xml", "R1.xml", "FilingSummary.xml"])).toBe("acme-20201231.xml");
    expect(instanceFileName(["acme-20201231_lab.xml", "FilingSummary.xml"])).toBeNull();
  });
});

describe("FilingInstanceReader", () => {
  let cacheDir: string;
  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "deepvalue-instance-"));
  });
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  it("finds the instance from the filing's folder listing and keeps only the facts asked for", async () => {
    const urls: string[] = [];
    const client = new EdgarClient({
      contactEmail: "someone@example.com",
      cacheDir,
      sleep: async () => undefined,
      fetchImpl: (async (url: string) => {
        urls.push(url);
        if (url.endsWith("/index.json")) {
          return new Response(JSON.stringify({ directory: { item: [{ name: "acme-20251231.htm" }, { name: "acme-20251231_htm.xml" }, { name: "acme-20251231_pre.xml" }] } }));
        }
        return new Response(INSTANCE);
      }) as typeof fetch,
    });
    const reader = new FilingInstanceReader(client);
    const read = await reader.read({ cik: "0000000001", accession: "0000000001-26-000001", form: "10-K", filed: "2026-02-01" }, (fact) =>
      fact.concept.startsWith("us-gaap:EarningsPerShare"),
    );
    expect(urls).toEqual([
      "https://www.sec.gov/Archives/edgar/data/1/000000000126000001/index.json",
      "https://www.sec.gov/Archives/edgar/data/1/000000000126000001/acme-20251231_htm.xml",
    ]);
    expect(read?.facts.map((fact) => fact.concept)).toEqual(["us-gaap:EarningsPerShareDiluted"]);
    expect(read).toMatchObject({ accession: "0000000001-26-000001", form: "10-K", filed: "2026-02-01" });
  });
});
