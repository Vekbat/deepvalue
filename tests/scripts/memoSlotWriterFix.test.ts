// =============================================================================
// What the December 2026 pilot changed in the slot memo's checks: 25 memos were written, none could publish. A figure
// that misleads without a statement carries it, a citation names the relation its figures are in, and a size word goes
// too far no more easily after "With the other assumptions held". On frozen evidence, with no key and no spend.
// =============================================================================

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MemoEvidence } from "@/workspace/memoRelations";
import { draftJob, SLOT_MEMO_FORM, SLOT_REVIEW_SYSTEM, SLOT_WRITER_SYSTEM } from "../../scripts/memos/slotPrompt";
import { checkSlotDraft, limitations, narrowSizes, slotIds, slotView, type SlotDraft } from "../../scripts/memos/slots";
import { AMAT, BAX, host, says, withParagraph } from "./fixtures/memoSlots";

const ids = slotIds(AMAT), F = (key: string) => `{${ids.name(key)}}`;
const relation = (a: string, b: string) => `[${ids.name(AMAT.relations.find((r) => r.kind === "compare" && r.atoms.length === 2 && r.atoms.includes(a) && r.atoms.includes(b))!.key)}]`;

/** AMAT with a statement its trailing revenue misleads without. */
const qualified = (statedWith = ["company.revenue"], e: MemoEvidence = AMAT): MemoEvidence => slotView({ ...e, statements: [...e.statements,
  { key: "statement.trailingAcquisition", kind: "trailing-acquisition", text: "Trailing revenue includes an acquisition's.", atoms: [], from: { label: "Acquisition", value: "Test" }, statedWith }] });

describe("a figure that misleads without a statement", () => {
  const e = qualified(), name = slotIds(e).name("statement.trailingAcquisition");
  const growth = `Trailing revenue is {${slotIds(e).name("company.revenue")}}.`, stated = `[${name}].`;
  /** The host with these paragraphs in section 3 and 4, and no trailing revenue anywhere else. */
  const check = (evidence: MemoEvidence, third: string, fourth?: string) => checkSlotDraft(withParagraph(third, 2, 1, fourth ? withParagraph(fourth, 3, 1) : host), evidence).problems.filter((p) => p.rule === "missing-statement");

  it("has it in the first paragraph that uses one, and the writer is told which statement, which figure and where", () => {
    expect(check(e, `${growth} The forecast describes one scenario.`)).toEqual([expect.objectContaining({ where: "section 3 paragraph 2", detail: expect.stringContaining(`{${slotIds(e).name("company.revenue")}}, which misleads without [${name}]`) })]);
    expect(check(e, `${growth} The forecast describes one scenario. ${stated}`)).toEqual([]);
    // Said once is enough; said only later is not.
    expect(check(e, `${growth} ${stated}`, growth)).toEqual([]);
    expect(check(e, growth, `${growth} ${stated}`)).toHaveLength(1);
  });

  it("is not asked of a memo that uses no such figure, or of evidence with no such statement", () => {
    expect(check(e, "The forecast describes one scenario for the business.")).toEqual([]);
    expect(check(AMAT, growth)).toEqual([]);
  });

  it("counts the figures code prints: a watch item sets trailing growth beside the forecast", () => {
    const watch = BAX.watchItems[0]!, quiet = "The forecast describes one scenario for the business.";
    const evidence = qualified([...watch.text.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!), BAX), names = slotIds(evidence);
    const draft = (last: string): SlotDraft => ({ ...host, sections: host.sections.map((section, i) => ({ ...section, paragraphs: [quiet, i === 3 ? last : quiet] })) });
    const missing = (last: string) => checkSlotDraft(draft(last), evidence).problems.filter((p) => p.rule === "missing-statement");
    expect(missing(`${quiet} [${names.name(watch.key)}].`)).toHaveLength(1);
    expect(missing(`${quiet} [${names.name("statement.trailingAcquisition")}]. [${names.name(watch.key)}].`)).toEqual([]);
    expect(missing(quiet)).toEqual([]);
  });

  it("is asked for in the writer's request by the same names, and is not offered as a caveat", () => {
    const said = (evidence: MemoEvidence) => draftJob("x", { company: "Applied Materials", ticker: "AMAT", evidence }).user;
    expect(said(e)).toContain(`${name} changes what some figures mean. In the first paragraph that uses any of ${slotIds(e).name("company.revenue")}, make [${name}]. the last sentence`);
    expect(said(AMAT)).not.toContain("changes what some figures mean");
    expect(limitations(e)).not.toContain(name);
  });
});

describe("a citation beside two figures", () => {
  it("blocks when the evidence has the relation they are in and the sentence cites another", () => {
    const text = (cite: string) => `The share price of ${F("market.price")} is above the base-case DCF value per share of ${F("dcf.value.base")} ${cite}.`;
    expect(says(text(relation("market.price", "dcf.value.base")))).toEqual([]);
    expect(says(text(relation("dcf.margin.final", "company.ebitdaMargin")))).toContain("block citation");
  });
  it("is still only a flag where words name one of the figures", () => {
    expect(says(`The share price is above the base-case DCF value per share of ${F("dcf.value.base")} ${relation("dcf.margin.final", "company.ebitdaMargin")}.`)).not.toContain("block citation");
  });
});

describe("a size word after the condition every implied rate carries", () => {
  // A relation that says "above" or "below" and no more, between two margins.
  const plain = AMAT.relations.find((r) => r.kind === "compare" && r.size === "clear" && r.atoms.length === 2 && r.atoms.every((key) => /margin/i.test(key)) && r.atoms.some((key) => key.startsWith("dcf.implied")))
    ?? AMAT.relations.find((r) => r.kind === "compare" && r.size === "clear" && r.atoms.length === 2)!;
  const [a, b] = plain.atoms as [string, string], phrase = (key: string) => AMAT.atoms.find((x) => x.key === key)!.phrase;
  const sentence = (opening: string, size: string) => `${opening}${opening ? phrase(a) : phrase(a).replace(/^t/, "T")}, ${F(a)}, is ${size}${plain.direction} ${phrase(b)}, ${F(b)} [${ids.name(plain.key)}].`;
  const narrowed = (text: string) => (narrowSizes(withParagraph(text), AMAT).draft as SlotDraft).sections[2]!.paragraphs[1];

  it("is taken out as it is without that opening", () => {
    expect(narrowed(sentence("", "well "))).toBe(sentence("", ""));
    expect(narrowed(sentence("With the other assumptions held, ", "well "))).toBe(sentence("With the other assumptions held, ", ""));
  });
  it("is left where the sentence doubts or supposes", () => {
    const doubt = sentence("If the other assumptions held, ", "well ");
    expect(narrowed(doubt)).toBe(doubt);
  });
});

describe("the writer's instructions, the answer's form and the reviewer's rules", () => {
  const form = JSON.stringify(SLOT_MEMO_FORM);
  it("ask for nothing the reviewer strikes: no view that turns on something, no rate the price needs", () => {
    for (const text of [SLOT_WRITER_SYSTEM.replace(/Avoid stock phrases:[^\n]*/, ""), form]) expect(text).not.toMatch(/turns on|needs? to be true|what the share price needs/);
    expect(SLOT_WRITER_SYSTEM).toContain("The price does not need, require, want, assume or set it");
    expect(SLOT_REVIEW_SYSTEM).toContain("the price does not need or require it");
  });
  it("let the memo take the side the writer is told to take, for reasons held to the other rules", () => {
    expect(SLOT_WRITER_SYSTEM).toContain("The summary's first sentence names the side");
    expect(SLOT_REVIEW_SYSTEM).toMatch(/A view is expected, and is not advice[^\n]*held to rules 1 to 4/);
  });
  it("give the same limits in the prompt as in the form", () => {
    expect(form).toMatch(/One sentence, under 16 words/);
    expect(form).toMatch(/One phrase, under 8 words/);
  });
});

describe("a title's length", () => {
  it("counts a multiple's name as one word", () => {
    const titled = (heading: string) => { const d: SlotDraft = structuredClone(host); d.sections[0]!.heading = heading; return checkSlotDraft(d, AMAT).problems.filter((p) => p.rule === "shape").length; };
    expect(titled("Peer EV / EBITDA values all exceed the price")).toBe(0);
    expect(titled("Peer EV / EBITDA values all exceed the current share price")).toBe(1);
  });
});
