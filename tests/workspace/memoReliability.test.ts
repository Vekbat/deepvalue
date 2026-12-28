// =============================================================================
// The reliability statement says what the model's warning says, part by part, and never less. It used to be chosen from
// the DCF's distance from the price, so a doubted peer value read as a doubted DCF (EchoStar, Dec 28, 2026). The
// warnings are those of the Dec 24, 2026 release, put on one company's frozen inputs, whose own DCF is far from its price.
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { doubtsIn, extremeReason } from "@/workspace/headlineBand";
import { DCF_DOUBTED, memoAtoms, memoInputFor, UNDER_REVIEW, type MemoWorkspace } from "@/workspace/memoAtoms";
import { memoRelations } from "@/workspace/memoRelations";
import { knifeEdgeReason } from "../../scripts/universe/stability";

const AMAT = (JSON.parse(readFileSync(join(__dirname, "../fixtures/memoRelations/dec18.json"), "utf8")) as { companies: Record<string, { workspace: MemoWorkspace }> }).companies.AMAT!.workspace;
function evidence(review: string, keepsLead: boolean) {
  const atoms = memoAtoms("operating", memoInputFor({ ...AMAT, lens: { ...AMAT.lens!, review, reviewKeepsLead: keepsLead || undefined } }));
  if (!atoms.ok) throw new Error(atoms.refused.reason);
  return memoRelations(atoms);
}
const statement = (review: string, keepsLead = true) => evidence(review, keepsLead).statements.filter((s) => s.kind === "reliability").map((s) => s.text);

const OPENS = "The model flags valuation reliability.";
const PEERS = "The value per share on the peers' median EV / EBITDA is far from the share price and should be treated as tentative.";
const CLOSE = "The valuation depends on a close-call assumption and should be treated as tentative.";
const DCF = "The base DCF is far from the share price and should be treated as a sensitivity check.";
const ECHO = "The headline ($38.85 a share) is 0.38x the share price on the comparables: the peers' median EV / EBITDA of 7.6x against the 28.1x the market pays for the company's own EBITDA over the last twelve months.";
const NCLH = "The default DCF is 0.27x the share price: unlevered free cash flow is 5% of EBITDA over the forecast, capex taking 92%. The headline ($52.75 a share) is 2.86x the share price on the comparables: the peers' median EV / EBITDA of 14.6x against the 8.7x the market pays for the company's own EBITDA over the last twelve months.";
const NEM = "Knife-edge: a one-off year's margin gap (ONE_OFF_MARGIN_GAP, engines/shared/defaults.ts) at 0.9 times moves the headline from $60.72 to $110.82 a share (+83%), so the classification it rests on is a close call.";
const SKYD = "Knife-edge: the charges added back to EBITDA at 105% moves the headline from $3.05 to $6.92 a share (+127%), so the classification it rests on is a close call. The headline ($3.05 a share) is 0.35x the share price, outside 0.5x to 2x: net debt and other claims of 14.6bn take 81% of the DCF's enterprise value of 18.1bn.";
const HUM = "The headline ($170.43 a share) is 0.39x the share price on the comparables: the peers' median P/E of 16.4x against the 41.9x the market pays for the company's own earnings over the last twelve months.";
const PLTR = "Market value is 155x EBITDA over the last twelve months, outside the 2x to 100x a correct EBITDA, debt and share count give. One more check failed too. The default DCF is 0.08x the share price: market value is 155x EBITDA against the DCF's 9.6x: the price holds growth beyond a five-year forecast fading to 2.5%.";

describe("the reliability statement", () => {
  it.each([
    ["ECHO: only the peer value is doubted", ECHO, true, `${OPENS} ${PEERS}`],
    ["NCLH: the DCF and the peer value", NCLH, true, `${OPENS} ${PEERS} ${DCF}`],
    ["NEM: a close-call assumption alone", NEM, true, `${OPENS} ${CLOSE}`],
    ["SKYD: a close-call assumption and the DCF", SKYD, true, `${OPENS} ${CLOSE} ${DCF}`],
    ["HUM: a P / E value, in a company on its own lens", HUM, false, `${OPENS} The value per share on the peers' median P / E is far from the share price and should be treated as tentative.`],
    ["AMAT: a DCF far from the price alone", AMAT.lens!.review!, true, DCF_DOUBTED],
    ["PLTR: trailing EBITDA, and the DCF as the further check", PLTR, true, `${OPENS} The share price implies an unusual multiple of trailing EBITDA, so any value based on that EBITDA should be treated as tentative. ${DCF}`],
    ["an unknown warning", "The latest quarter's cash flow disagrees with the balance sheet.", true, UNDER_REVIEW],
    ["an unknown warning beside a known one", `${ECHO} The latest quarter's cash flow disagrees with the balance sheet.`, true, `${UNDER_REVIEW} ${PEERS}`],
    ["a failed check left unnamed, where it is not one of the price's distance", "The default DCF is 0.13x the share price: the discount rate is 14.0%. One more check failed too.", false, `${UNDER_REVIEW} ${DCF}`],
    ["several failed checks left unnamed, counted in figures", "The default DCF is 0.13x the share price: the discount rate is 14.0%. 2 more checks failed too.", false, `${UNDER_REVIEW} ${DCF}`],
    ["an unknown sentence that opens with a figure", `${ECHO} 2026 revenue may be wrong.`, true, `${UNDER_REVIEW} ${PEERS}`],
    ["an edited model's checks, joined in one line", "The DCF on the assumptions in use is 0.2x the share price: the discount rate is 14.0%; Capex is above EBITDA in every projected year.", false, `${UNDER_REVIEW} ${DCF}`],
  ])("%s", (_, review, keepsLead, expected) => {
    expect(statement(review, keepsLead)).toEqual([expected]);
  });

  it("goes with every comparison on a multiple when it doubts more than the DCF", () => {
    const needs = (review: string) => evidence(review, true).relations.filter((r) => [r.subject, ...r.reference].some((k) => k.startsWith("peers.")) && ![r.subject, ...r.reference].some((k) => k.startsWith("dcf."))).map((r) => r.requiredCaveats.includes("statement.reliability"));
    expect(new Set(needs(ECHO))).toEqual(new Set([true]));
    expect(new Set(needs(AMAT.lens!.review!))).toEqual(new Set([false]));
  });

  it("knows the sentences the headline band and the stability check write", () => {
    const none = { dcf: false, peers: null, ebitda: false, closeCall: false, assumptions: false };
    const band = (lead: "dcf" | "comps", multiple: "evEbitda" | "priceEarnings", value: number) => extremeReason({ lead, multiple, value, dcf: value, comps: lead === "comps" ? { multiple: 9.1, own: 20.2, measure: 1e9 } : null }, 100, null, "market value is 22x EBITDA")!;
    expect(doubtsIn(band("dcf", "evEbitda", 40), true)).toEqual({ ...none, dcf: true });
    expect(doubtsIn(band("dcf", "evEbitda", -4), true)).toEqual({ ...none, dcf: true });
    expect(doubtsIn(band("comps", "evEbitda", 40), true)).toEqual({ ...none, peers: "EV / EBITDA" });
    expect(doubtsIn(band("comps", "priceEarnings", 240), true)).toEqual({ ...none, peers: "P / E" });
    expect(doubtsIn(knifeEdgeReason({ rule: "addBacks", scale: 0.5, from: 90, to: 120, swing: 0.33 } as Parameters<typeof knifeEdgeReason>[0]), true)).toEqual({ ...none, closeCall: true });
  });
});
