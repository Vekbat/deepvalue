// Review item 6: a hold with three filings and eight failed checks has a reason longer than one memo fact may be (1,600
// characters, src/ai/memo.ts), which stopped the memo step for the issuer ("GOOGL Invalid evidence"). The memo and the
// saved brief state the reason in bounded parts instead (holdParts), each a separate fact, with every reason kept.
// Register: a fixture on the committed release (every value and accession a fixture).
import { describe, expect, it, vi } from "vitest";
import { MemoRequestSchema } from "@/ai/memo";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { containmentText, filingLabel, holdExpiry, holdParts, holdReason, type FilingRegister } from "@/data/universe/filingHolds";
import { adjustedFinancials } from "@/workspace/adjustments";
import { heldFacts } from "@/workspace/brief";
import { loadCompany } from "@/workspace/load";
import { memoFacts } from "@/workspace/memoFacts";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import { published } from "../helpers/containmentWeek";

vi.mock("server-only", () => ({}));

const LIMIT = 1600;
const cik = "0001652044";
const asOf = published.asOf;
const prior = new Date(Date.parse(asOf + "T00:00:00Z") - 7 * 864e5).toISOString().slice(0, 10);
const filed = new Date(Date.parse(asOf + "T00:00:00Z") - 2 * 864e5).toISOString().slice(0, 10);
const accession = (n: number) => cik + "-" + asOf.slice(2, 4) + "-" + String(990100 + n);
const event = (n: number) => ({ symbol: "GOOG", event: { cik, accession: accession(n), filed, accepted: filed + "T21:0" + n + ":00.000Z",
  form: "8-K", period: filed, items: ["1.01", "2.01", "2.03", "3.02", "5.02", "7.01", "8.01", "9.01"], classification: "transaction" as const } });
const report = (n: number, period: string) => ({ cik, accession: accession(n), form: "10-Q", filed, accepted: filed + "T22:0" + n + ":00.000Z", period });
const register = PendingFilings.parse({ schema: 1, asOf, releases: [], issuers: [{
  ticker: "GOOGL", held: { asOf: prior, price: 300.12, value: 264.67, method: "DCF", gap: 264.67 / 300.12 - 1 },
  events: [event(1), event(2), event(3)],
  checks: [
    { kind: "availability", subject: "value", from: "available", to: "unavailable", since: asOf },
    { kind: "beta", subject: "headline", since: asOf },
    { kind: "beta", subject: "peerBetaMedian", since: asOf },
    { kind: "beta", subject: "valuation", since: asOf },
    { kind: "check", subject: "output:terminalShare", since: asOf },
    { kind: "method", subject: "method", from: "DCF", to: "Peer EV / EBITDA", since: asOf },
    { kind: "report", subject: "multiple", report: report(4, "2026-09-30"), since: asOf },
    { kind: "report", subject: "tie", report: report(5, "2026-10-31"), since: asOf },
  ],
}] }) as FilingRegister;
const hold = register.issuers[0];

describe("a hold with three filings and eight checks", () => {
  it("has a reason longer than a memo fact", () => {
    expect(hold.events).toHaveLength(3);
    expect(hold.checks).toHaveLength(8);
    expect(holdReason(hold).length).toBeGreaterThan(LIMIT);
    // In parts, each is within the limit, and together they are the whole reason.
    const parts = holdParts(hold);
    expect(parts.map((p) => p.label)).toEqual(["Valuation withheld", "Filings awaiting review", ...Array(8).fill("Model review"), "When it ends"]);
    for (const part of parts) expect(part.text.length, part.label).toBeLessThanOrEqual(LIMIT);
    expect(parts.map((p) => p.text).join(" ")).toBe(holdReason(hold));
  });

  it("writes an operating memo request every fact of which fits, with every reason", async () => {
    const loaded = await loadCompany("GOOGL", resolveDataSources({ DATA_MODE: "demo" }), { register });
    if (!loaded.ok || loaded.kind !== "operating") throw new Error("GOOGL did not open as an operating company");
    const { company, quote, defaults: inputs, notes, lens, peerSeed } = loaded.data;
    expect(lens?.filingHold).toEqual(hold);
    const f = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
    const price = quote!.price;
    const subject = { ...peerFigures(f, company.identity.name, "LTM", price), ticker: "GOOGL" };
    const facts = memoFacts({ company, quote: quote!, inputs, notes, lens, subject, results: evaluate(f, quote, inputs),
      comps: compsFor(subject, inputs, peerSeed ?? {}), precedents: precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash) });
    // The request the memo step and the saved brief check (scripts/briefs.ts): it failed with one caveat of the whole reason.
    const request = MemoRequestSchema.safeParse({ company: company.identity.name, ticker: "GOOGL", asOf: quote!.asOf, facts });
    expect((request.error?.issues ?? []).map((i) => i.path.join("/") + " " + i.message)).toEqual([]);
    for (const fact of facts) expect(fact.value.length, fact.label).toBeLessThanOrEqual(LIMIT);
    const values = facts.map((fact) => fact.value);
    for (const part of holdParts(hold)) expect(values, part.label).toContain(part.text);
    for (const check of hold.checks!) expect(values.join("\n")).toContain(containmentText(check));
    for (const { event: e } of hold.events) expect(values.join("\n")).toContain(filingLabel(e));
    expect(values).toContain(holdExpiry(hold));
    // The page's note that repeats the whole reason is not repeated in the memo; the caveats state it.
    expect(notes[0]).toBe("Valuation withheld. " + lens!.withheld);
    expect(values).not.toContain(notes[0]);
    expect(facts.filter((fact) => fact.label.startsWith("Caveat: model review")).map((fact) => fact.label))
      .toEqual(Array.from({ length: 8 }, (_, i) => "Caveat: model review, " + (i + 1) + " of 8"));
  });

  it("writes a held brief's evidence every fact of which fits, with every reason", () => {
    const facts = heldFacts(hold);
    expect(MemoRequestSchema.safeParse({ company: "Alphabet Inc.", ticker: "GOOGL", asOf, facts }).success).toBe(true);
    for (const fact of facts) expect(fact.value.length, fact.label).toBeLessThanOrEqual(LIMIT);
    const values = facts.map((fact) => fact.value);
    for (const check of hold.checks!) expect(values).toContain(containmentText(check));
    for (const part of holdParts(hold).slice(1)) expect(values).toContain(part.text);
    expect(facts.filter((fact) => fact.label.startsWith("Why it is withheld")).map((fact) => fact.label))
      .toEqual(Array.from({ length: 8 }, (_, i) => "Why it is withheld, " + (i + 1) + " of 8"));
  });
});
