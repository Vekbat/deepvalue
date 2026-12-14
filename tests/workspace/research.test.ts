import { createHash } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import analyst from "@/ai/saved/analyst.json";
import { memoCitations, memoSegments, memoText } from "@/ai/memoText";
import { readArchive, researchFor, verifyResearch } from "@/workspace/research";
import { reviewedAsOf } from "@/workspace/researchIndex";
import { digestOf, evidenceKey, unsupportedDates, validBriefQuote, type SavedBrief } from "@/workspace/brief";
import ResearchPage from "@/app/research/[ticker]/page";

vi.mock("server-only", () => ({}));
vi.mock("@/components/shell/PlainPage", () => ({ PlainPage: ({ children }: { children: React.ReactNode }) => children }));

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const rows = readArchive();

describe("Dec 8 research independent of the active universe", () => {
  it("reproduces every evidence and review digest without the current models or the production key helpers", async () => {
    let citations = 0, facts = 0;
    expect(rows.size).toBe(500);
    for (const row of rows.values()) {
      const { ticker, kind, asOf } = row;
      const draft = (analyst as Record<string, SavedBrief>)[ticker];
      const pairs = row.facts.map(f => [f.label, f.value]);
      let subject = ticker;
      if (kind !== "operating") {
        const [label, close] = pairs.pop()!;
        expect(label).toBe("Share price");
        subject = JSON.stringify([ticker, Number(close.slice(1)), asOf]);
      }
      expect(hash([subject, pairs]), ticker).toBe(draft.digest);
      expect(hash([ticker, draft.digest, draft.savedOn, draft.model, draft.reviewedBy, draft.memo]), ticker).toBe(row.reviewDigest);
      expect(await verifyResearch(row)).toBe(draft);
      // The page renders a paragraph at a time. Keep all those links in the
      // same order as the reviewed citation index, including the headline.
      const inline = memoText(draft.memo).split("\n").flatMap(line => memoSegments(line, row));
      expect(memoCitations(inline), ticker).toEqual(row.citations);
      citations += row.citations.length;
      facts += row.facts.length;
    }
    expect({ citations, facts }).toEqual({ citations: 5780, facts: 27782 });
  }, 20_000);

  it.each(["APD", "JPM", "HIG", "PLD", "APO"])("renders dated %s research with original citation anchors and generic attribution", async ticker => {
    const row = rows.get(ticker)!;
    const html = renderToStaticMarkup(await ResearchPage({ params: Promise.resolve({ ticker }) }));
    expect(html).toContain("Price on Dec 8, 2026");
    expect(html).toContain("Saved Dec 12, 2026");
    expect(html).not.toMatch(/GPT-|Claude|Gemini|OpenAI/i);
    const links = [...html.split("<ol")[0].matchAll(/href="#fact-(\d+)"/g)].map(m => Number(m[1]));
    expect(links).toEqual(row.citations.map(c => c.fact));
    for (const i of links) expect(html).toContain('id="fact-' + i + '"');
    expect(reviewedAsOf(ticker, "different-cik")).toBeUndefined();
  });

  it("invalidates both current key formats on a quote date change alone", async () => {
    const operating = rows.get("APD")!;
    const facts = operating.facts.map(fact => fact.label === "Share price, Dec 8, 2026"
      ? { ...fact, label: "Share price, Dec 11, 2026" } : fact);
    expect(await digestOf(evidenceKey("APD", facts))).not.toBe(operating.digest);
    const bank = rows.get("JPM")!;
    const price = Number(bank.facts.at(-1)!.value.slice(1));
    const key = JSON.stringify([bank.ticker, price, "2026-12-11"]);
    expect(await digestOf(evidenceKey(key, bank.facts.slice(0, -1)))).not.toBe(bank.digest);
    expect((await researchFor("APD"))?.row.asOf).toBe("2026-12-08");
    expect((await researchFor("JPM"))?.row.asOf).toBe("2026-12-08");
  });

  it("rejects changed dates, missing facts, altered links or unapproved text", async () => {
    for (const ticker of ["APD", "JPM"]) {
      const row = rows.get(ticker)!;
      await expect(verifyResearch({ ...row, asOf: "2026-12-11" })).rejects.toThrow();
      await expect(verifyResearch({ ...row, facts: row.facts.slice(1) })).rejects.toThrow();
      await expect(verifyResearch({ ...row, citations: row.citations.slice(1) })).rejects.toThrow();
      const draft = (analyst as Record<string, SavedBrief>)[ticker];
      await expect(verifyResearch(row, { ...draft, reviewedBy: "changed" })).rejects.toThrow();
      await expect(verifyResearch(row, { ...draft, memo: { ...draft.memo, headline: "Close $999999." } })).rejects.toThrow();
      expect((await researchFor(ticker))?.row.asOf).toBe("2026-12-08");
    }
  });

  it("refuses missing sources, non-finite prices, invalid dates and mismatched issuers", () => {
    const quote = { ticker: "JPM", source: "Fixture", asOf: "2026-12-08", price: 10, marketCap: null, yearHigh: null, yearLow: null };
    expect(validBriefQuote("JPM", quote)).toBe(true);
    for (const part of [{ source: "" }, { price: Infinity }, { asOf: "2026-02-30" }, { ticker: "APD" }]) {
      expect(validBriefQuote("JPM", { ...quote, ...part })).toBe(false);
    }
  });

  it("withholds unknown research and catches unsupported dates even when the numbers match", async () => {
    expect(await researchFor("UNLISTED")).toBeNull();
    const html = renderToStaticMarkup(await ResearchPage({ params: Promise.resolve({ ticker: "UNLISTED" }) }));
    expect(html).toContain("Reviewed research unavailable");
    expect(html).not.toContain("<article");
    expect(unsupportedDates("Dec 8, 2026 or 2026-12-11", rows.get("JPM")!)).toEqual(["2026-12-11"]);
  });
});
