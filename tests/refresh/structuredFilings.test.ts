// The class a Form 25 removes, read from its own description (scripts/refresh/structuredFilings.ts): one class of debt
// or of preferred stock clears; anything naming equity, a second class or an unplaced share withholds.
import { expect, it } from "vitest";
import { readXml, removedClass } from "../../scripts/refresh/structuredFilings";

it.each([
  ["1.900% Notes due 2026", "debt"], ["Guarantor of 0.318% Notes due 2026", "debt"], ["Floating Rate Notes due 2026", "debt"],
  ["5.875% Junior Subordinated Debentures due 2066", "debt"], ["1.25% Convertible Senior Notes due 2028", "debt"],
  ["Series A Preferred Stock", "preferred"], ["6.000% Non-Cumulative Perpetual Preferred Stock, Series F, par value $0.01 per share", "preferred"],
  ["5.85% Series A Preferred Stock, liquidation preference $25 per share", "preferred"],
  // The KEY Series E removal in the Dec 11-15 replay.
  ["Depositary Shares each representing a 1/40th ownership interest in a share of Fixed-to-Floating Rate Perpetual Non-Cumulative Preferred Stock, Series E", "preferred"],
])("reads %j as one %s class", (description, kind) => {
  expect(removedClass(description)).toBe(kind);
});

it.each([
  // Review of bd9f9a51: equity beside a preferred class, and a second class beside convertible notes.
  "Class A Shares and Series A Preferred Stock", "1.25% Convertible Senior Notes due 2028 and Common Stock",
  "Common Stock", "Common Stock, par value $0.01", "Ordinary Shares", "Units", "Warrants to purchase common stock",
  "Notes convertible into Common Stock", "Shares of Beneficial Interest", "Class A shares", "American Depositary Shares",
  "4.250% Notes due 2026 and 5.000% Notes due 2031", "4.250% Notes due 2026 & 5.000% Notes due 2031",
  "5.00% Notes due 2027, Series A Certificates", "Series A Preferred Stock, Series B", "Preferred Stock, Options",
  "Series A Preferred Stock; Series B Preferred Stock", "Rights", "Capital Stock", "Limited Partnership Units",
  "Depositary Shares", "Shares", "Stock", "Exchangeable shares", "", " ", "x".repeat(301),
])("withholds %j", description => {
  expect(removedClass(description)).toBeNull();
});

it("parses namespaced XML, decodes references, and refuses what it cannot read", () => {
  const root = readXml('<?xml version="1.0"?><a:r xmlns:a="urn:x"><a:c >Comm&#111;n &amp; <![CDATA[Stock]]></a:c ></a:r>');
  expect(root && [root.uri, root.local, root.children[0].local, root.children[0].text]).toEqual(["urn:x", "r", "c", "Common & Stock"]);
  for (const body of ["<r><c></r>", "<r/><s/>", "text", '<!DOCTYPE r [<!ENTITY e "x">]><r>&e;</r>', "<r>&undefined;</r>", "<r>" + "x".repeat(1_000_001) + "</r>"])
    expect(readXml(body), body.slice(0, 40)).toBeNull();
});
