// Reproductions against 0edbfe79. Every decision is bound to the actual request, including second reads.
import { describe, expect, it } from "vitest";
import { decide, enterpriseValue, firstExhibit, followUpFor, prepare, scanAmounts, scanForeign, screen, type ValidRead } from "../../scripts/refresh/filingReader";
import { boilerplateRegions, DONE_STRONG, PENDING_PASSAGE, readerText, total } from "../../scripts/refresh/filingReaderText";
import { answer, COMPARABLES, event, ok, packet, reads, SESSION } from "../helpers/filingReader";

const ev = enterpriseValue("ADBE", COMPARABLES); // $100 billion
const effect = (usd: number, quote: string) => ({ usd, quote, role: "effect" as const, description: "Transaction amount" });
function result(text: string, read: ValidRead, again = read, basis = ev) {
  const p = packet(text, null);
  const [first, second] = reads(p, basis, ok(read), ok(again));
  return decide({ packet: p, ev: basis, asOf: SESSION, reads: { first, second }, skipped: {} });
}

describe("Each tranche has its own position and contributes to the total", () => {
  it.each([[6, "withhold"], [1.5, "note"]] as const)("counts two equal $%s billion tranches", (size, outcome) => {
    const text = `The issuer issued $${size} billion of 4.50% notes due 2031 and $${size} billion of 5.00% notes due 2036.`;
    const amount = effect(size * 1e9, text);
    expect(result(text, answer(text, { amounts: [amount, amount] }))).toMatchObject({ outcome, ratio: size * 2 / 100 });
    const partial = result(text, answer(text, { amounts: [amount] }));
    expect(partial).toMatchObject({ outcome: "withhold", rule: "unlisted-amount", reads: [{ pass: "first" }, { pass: "second" }] });
    expect(followUpFor(screen(prepare(packet(text, null)), ev))).toHaveLength(2);
    const same = effect(size * 1e9, text.split(" and ")[0]!);
    expect(result(text, answer(text, { amounts: [same, same] })).rule).toBe("quote-unsupported");
  });

  it("does not infer an aggregate from equal sums or rounding", () => {
    const text = "The company issued $6 billion of senior notes, $3.5 billion of secured bonds and $2.5 billion of junior notes.";
    expect(result(text, answer(text, { amounts: [6e9, 3.5e9, 2.5e9].map(v => effect(v, text)) })))
      .toMatchObject({ outcome: "withhold", ratio: 0.12 });
    expect(total([6e9, 6e9, 20e6])).toBe(12.02e9);
  });

  it("adding any tranche never decreases the sum, including exact and near partitions", () => {
    const amounts = [1, 20e6, 1.5e9, 2.5e9, 3.5e9, 6e9, 12e9];
    for (const a of amounts) for (const b of amounts) for (const c of amounts) {
      expect(total([a, b, c])).toBeGreaterThanOrEqual(total([a, b]));
      expect(total([a, b, c, a + b + c])).toBeGreaterThanOrEqual(total([a, b, c]));
    }
  });

  it("combines four widely separated tranches even when all are omitted", () => {
    const lines = [2031, 2033, 2036, 2041].map(year =>
      `The issuer issued $1.5 billion in senior unsecured notes due ${year}. Interest on these securities is payable twice each year, on the dates specified in the applicable supplemental indenture governing the offering.`);
    const text = lines.join(" ");
    expect(result(text, answer(lines[0]!))).toMatchObject({ outcome: "withhold", scan: { material: 4 } });
    expect(result(text, answer(lines[0]!, { amounts: lines.map(q => effect(1.5e9, q)) }))).toMatchObject({ outcome: "note", ratio: 0.06 });
  });
});

describe("Units, boundaries and currencies", () => {
  it.each(["(in millions, except share data in thousands and per share data) $15,000", "(in millions) $(15,000)", "15 billion USD"])("reads %s as $15B", figure => {
    const text = "The cash consideration paid at closing was " + figure + ".";
    expect(scanAmounts(text).map(a => a.usd)).toEqual([15e9]);
    expect(result(text, answer(text, { amounts: [effect(15e9, text)] }))).toMatchObject({ outcome: "withhold", ratio: 0.15 });
  });
  it("uses the larger ambiguous scale, ignoring share-only exceptions", () => {
    expect(scanAmounts("(in thousands or millions) $15,000")[0]?.usd).toBe(15e9);
    expect(scanAmounts("(in thousands, except share data in millions) $15,000")[0]?.usd).toBe(15e6);
  });
  it.each(["$15 billion</td><td>Per Note 4", "$15 billion</td><td>Each share", "$15 billion per share",
    "$85.00</td><td>Each share", "$85.00</p><p>Per Note 4", "$85.00. Each share"])("keeps %s", text => {
    expect(scanAmounts(readerText(text))[0]?.perShare).toBe(false);
  });
  it("cannot measure a completed acquisition by its per-share price", () => {
    const text = "The company completed the acquisition at $85.00 per share.";
    expect(result(text, answer(text, { amounts: [effect(85, text)] })).outcome).toBe("withhold");
    expect(result(text, answer(text, { effect: { status: "none", quote: text } })).rule).toBe("no-amount");
    const priced = text + " The company paid $6 billion in cash.";
    expect(result(priced, answer(priced, { amounts: [effect(6e9, priced)] })).outcome).toBe("note");
  });
  it.each(["2 trillion Japanese yen", "5 billion British pounds", "500 million pounds", "15B EUR"])("recognises %s as foreign", figure => {
    expect(scanForeign(figure)).toHaveLength(1);
    expect(screen(prepare(packet(figure, null)), ev).withhold?.rule).toBe("foreign-currency");
  });
  it("withholds an unrecognised scaled figure", () => {
    const text = "The company reported revenues of 15 billion florins.";
    expect(result(text, answer(text, { effect: { status: "none", quote: text } })).outcome).toBe("withhold");
  });
  it("does not mistake the form name or a date followed by ticker T for a scaled amount", () => {
    expect(screen(prepare(packet("The board announced a change in governance.", null, { ticker: "T" })), ev).withhold).toBeNull();
  });
  it("requires uppercase currency codes", () => {
    expect(scanForeign("try 12, pen 13, cop 14 and ars 15")).toEqual([]);
    expect(scanForeign("TRY 12, PEN 13, COP 14 and ARS 15")).toHaveLength(4);
  });
});

describe("Completion must hold at every amount", () => {
  it.each(["issued", "borrowed", "paid", "repaid", "acquired", "settled", "funded", "drew", "entered"])("treats %s as completion despite a Rule 144A legend", verb => {
    const text = `The company ${verb} $15 billion in senior notes. The Notes have not been registered under the Securities Act.`;
    expect(DONE_STRONG.test(text)).toBe(true);
    expect(PENDING_PASSAGE.test(text)).toBe(false);
    expect(result(text, answer(text, { completed: { status: "no", quote: text }, amounts: [effect(15e9, text)] })).outcome).toBe("withhold");
    expect(result(text, answer(text, { amounts: [effect(15e9, text)] })).rule).toBe("over-10pct");
  });
  it("distinguishes covenants, conflicting evidence and actual negation", () => {
    const quote = "The company issued $4 billion in notes subject to customary restrictive covenants.";
    expect(result(quote, answer(quote, { amounts: [effect(4e9, quote)] })).outcome).toBe("note");
    expect(result(quote + " Closing is still pending.", answer(quote, { amounts: [effect(4e9, quote)] })).outcome).toBe("withhold");
    const pending = "The acquisition for $5 billion has not yet been completed.";
    expect(DONE_STRONG.test(pending)).toBe(false);
    expect(result(pending, answer(pending, { completed: { status: "no", quote: pending }, amounts: [effect(5e9, pending)] })).rule).toBe("not-completed");
  });
  it("requires a nearby completion quote for each pending amount", () => {
    const q = "The proposed purchase for $3 billion is expected to close next year.";
    for (const next of ["The company issued $15 billion in notes. The Notes have not been registered.",
      "The proposed purchase of additional assets for $15 billion is pending."]) {
      expect(result(q + " Other information.".repeat(60) + " " + next, answer(q, { completed: { status: "no", quote: q },
        amounts: [effect(3e9, q), effect(15e9, next)] })).outcome).toBe("withhold");
    }
  });
  it("does not treat an omission followed by 'other' as agreement", () => {
    const q = "The company reported annual revenues of $15 billion for the fiscal year.";
    const first = answer(q, { effect: { status: "none", quote: q } });
    const second = { ...first, amounts: [{ ...effect(15e9, q), role: "other" as const }] };
    expect(result(q, first, second).outcome).toBe("withhold");
    expect(result(q, second).outcome).toBe("clear");
  });
});

it("limits root-relative exhibits to the filing folder", () => {
  const e = event();
  const folder = "/Archives/edgar/data/" + Number(e.cik) + "/" + e.accession.replaceAll("-", "") + "/";
  expect(firstExhibit(`<a href="${folder}other/ex98.htm"></a><a href="${folder}ex991.htm#x"></a>`, e, "main.htm")).toBe("ex991.htm");
});
it("recognises title-case Signatures", () => {
  const t = "Item 8.01 Other Events. Signatures Signed by the Chief Executive Officer";
  expect(boilerplateRegions(t)).toContainEqual([t.indexOf("Signatures"), t.length]);
});
it("formats trillion-dollar enterprise values in the note", () => {
  const text = "The company issued $60 billion of senior unsecured notes.";
  expect(result(text, answer(text, { amounts: [effect(60e9, text)] }), undefined, { ...ev, value: 1710033356642 }).note).toContain("$1.71 trillion");
});
