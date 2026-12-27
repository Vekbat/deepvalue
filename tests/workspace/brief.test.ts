import { describe, expect, it } from "vitest";
import { digestOf, evidenceKey, memoByline, publicBrief, resolveBrief, specialistBrief, type SavedBrief } from "@/workspace/brief";
import { checkMemo, MemoRequestSchema, memoSegments, type Memo } from "@/ai/memo";
import archive from "@/data/briefs.json";
import analyst from "@/ai/saved/analyst.json";
import { createHash } from "node:crypto";
import { readMemoSet } from "@/workspace/memoSet";
import { slotMemoProblem } from "@/workspace/slotMemo";
import { EDITED_SHAPE } from "../../scripts/memos/slots";

// The reviewed memos served with the published index: the fixed Dec 11 set with any memo the lane rewrote in place
// (src/workspace/memoSet.ts). The Dec 8 drafts stay with the historical research.
const current: Record<string, SavedBrief & { evidence: string }> = readMemoSet().memos;

const example = {
  company: "Example", ticker: "EX", asOf: "2026-12-08",
  facts: [
    { label: "EBITDA margin, LTM", value: "20.0%" },
    { label: "Projected EBITDA margin, first year, base case", value: "20.0%" },
    { label: "Projected EBITDA margin, final year, base case", value: "24.0%" },
  ],
};

describe("default memo publication", () => {
  it("verifies each published note and distinguishes specialist and operating analysis from local fallback", async () => {
    for (const [ticker, entry] of Object.entries(archive)) {
      const note = await resolveBrief(ticker, entry, current[ticker]);
      expect(note, ticker).toBeDefined();
      if (note?.model) {
        expect(note.model.trim(), ticker).not.toBe("");
        expect(note.reviewedBy?.trim(), ticker).toBeTruthy();
        expect(note.model, ticker).toBe(current[ticker]!.model);
        expect(note.reviewedBy, ticker).toBe(current[ticker]!.reviewedBy);
        // The memo binds the exact evidence it was written from.
        expect(createHash("sha256").update(current[ticker]!.evidence).digest("hex"), ticker).toBe(note.digest);
        const key: string = JSON.parse(current[ticker]!.evidence)[0];
        expect(key === ticker || JSON.parse(key)[0] === ticker, ticker).toBe(true);
        expect(memoByline(note)).toBe("Saved AI memo · Reviewed by AI");
        const { slots } = note;
        expect(publicBrief(note)).toEqual({
          digest: note.digest, savedOn: note.savedOn, memo: note.memo, model: "AI", reviewedBy: "AI",
          ...(slots ? { slots: { text: slots.text, figures: slots.figures } } : {}),
        });
        expect(note.memo.sections, ticker).toHaveLength(4);
        // A reviewer can cut a slot memo to 240 words, still in two paragraphs a section (EDITED_SHAPE), and never has to.
        for (const section of note.memo.sections) {
          if (slots) expect([1, 2], ticker).toContain(section.paragraphs.length);
          else expect(section.paragraphs, ticker).toHaveLength(2);
        }
        const body = note.memo.sections.flatMap(s => s.paragraphs).join(" ");
        expect(body.trim().split(/\s+/).length, ticker).toBeGreaterThanOrEqual(slots ? EDITED_SHAPE.words : 300);
        if (slots) expect(slotMemoProblem(note.memo, slots), ticker).toBeNull();
      } else {
        expect(memoByline(note)).toBe("Saved model brief");
      }
    }
  });
  it("refuses to apply a review to changed text, issuer, author or evidence", async () => {
    const draft = analyst.APD;
    const record = {digest: draft.digest, reviewDigest: draft.reviewDigest};
    expect(await resolveBrief("APD", record, draft)).toEqual(draft);
    expect(await resolveBrief("LIN", record, draft)).toBeUndefined();
    expect(await resolveBrief("APD", record, {...draft, model:"other"})).toBeUndefined();
    expect(await resolveBrief("APD", record, {...draft, reviewedBy:"other"})).toBeUndefined();
    expect(await resolveBrief("APD", record, {...draft, memo:{...draft.memo,summary:"Revised"}})).toBeUndefined();
    expect(await resolveBrief("APD", {...record,digest:"stale"}, draft)).toBeUndefined();
    expect(await resolveBrief("APD", record, undefined)).toBeUndefined();
  });
  it("invalidates a saved draft on changed issuer, figure or caveat", async () => {
    const key = (ticker: string, v: string) => digestOf(evidenceKey(ticker, [...example.facts, {label:"Note", value:v}]));
    expect(await key("EX","a")).not.toBe(await key("EX","b"));
    expect(await key("EX","a")).not.toBe(await key("Y","a"));
    expect(evidenceKey("EX", example.facts)).not.toBe(evidenceKey("EX",example.facts.slice(1)));
  });
  it("links a forecast to its own year even if the historical margin is identical", () => {
    const prose = "The first-year EBITDA margin is 20.0%. The final-year EBITDA margin is 24.0%.";
    expect(memoSegments(prose,example).filter(s => s.kind === "figure").map(s => s.fact)).toEqual([1,2]);
    const range = "EBITDA margin rises from 20.0% in the opening year to 24.0% in the final year.";
    expect(memoSegments(range,example).filter(s => s.kind === "figure").map(s => s.fact)).toEqual([1,2]);
    const memo: Memo = {headline:"", summary:"The final-year EBITDA margin is 20.0%.", sections:[],caveats:[]};
    expect(checkMemo(memo,example).unsupported).toEqual(["20.0%"]);
  });
  it("accepts a long disclosure while retaining a hard aggregate cap", () => {
    const note = {label:"Data note",value:"a".repeat(1125)};
    expect(MemoRequestSchema.safeParse({...example,facts:[...example.facts,note]}).success).toBe(true);
    expect(MemoRequestSchema.safeParse({...example,facts:Array(80).fill(note)}).success).toBe(false);
  });
  it("distinguishes price inside the range from missing quotes", () => {
    const value = { method: "NAV", perShare: 10, low: 8, high: 12 };
    expect(specialistBrief("reit",value,11,[]).summary).toContain("inside");
    expect(specialistBrief("reit",value,null,[]).summary).toContain("unavailable");
  });
});
