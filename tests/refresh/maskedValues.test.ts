// Audit N3, review of 7290d3c3 (P2 receipt leak, G3): what an operator reads names no value this run computed for an
// issuer the register holds or this run contains. That covers the release's hold reasons, which reach the step summary,
// the rehearsal receipt and the stage's own error, and the proposal review, written to ready.json. The evidence's
// comparison keeps the values, for the proposal verifier.
import { describe, expect, it } from "vitest";
import manifest from "@/data/universe/manifest.json";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { contain, issueWords } from "../../scripts/refresh/containment";
import { reviewChanges } from "../../scripts/refresh/liveStage";
import { isMember, PendingFilings, RECEIPT_ISSUERS, symbolFor } from "../../scripts/refresh/pendingFilings";
import { proposalReview } from "../../scripts/refresh/proposalReview";
import type { Move } from "../../scripts/refresh/moves";

const session = "2026-12-18", asOf = "2026-12-11";
const levels = { gates: {}, statements: () => null };
// The values the review of 7290d3c3 found in the receipt, and their kind: a headline and its beta step.
const BEFORE = 240.5, AFTER = 264.66964622611107, BETAS = 25.3891113066;
const values = [String(AFTER), String(BETAS), String(BEFORE)];
/** A headline the beta inputs alone moved past their limit: contained, with the values in the comparison's text. */
const betaStep = (ticker: string): Move => ({ ticker, before: BEFORE, after: AFTER, change: AFTER / BEFORE - 1, quote: 0, priorPrice: null,
  reasons: [], contributions: { "quotes, actions and filings": AFTER - BEFORE - BETAS, rates: 0, betas: BETAS, "minority claims": 0, residual: 0 } });
const leaks = (output: unknown) => values.filter((v) => JSON.stringify(output).includes(v));
const containable = manifest.entries.map((e) => e.ticker).filter((t) => isMember(t) && !RECEIPT_ISSUERS.includes(t)).sort();
const empty: PendingFilings = { schema: 1, asOf, issuers: [], releases: [] };

describe("the release's hold reasons", () => {
  it("name each newly contained issuer's failure in words when the limit holds the release", () => {
    const eleven = containable.slice(0, 11);
    const issues = reviewChanges({ moves: eleven.map(betaStep), coverageChanges: [] }, []);
    // The comparison's own text carries the values; the verifier's evidence keeps it.
    expect(issues[0].text).toBe(eleven[0] + " beta contribution over 10% (" + BEFORE + " -> " + AFTER + ") betas " + BETAS);
    const decision = contain(session, issues, empty, levels, 503);
    expect(decision.release).toEqual([
      "11 issuers newly contained in one run, more than 10 or 3% of 503 members: " + eleven.join(", "),
      ...eleven.map((t) => t + " beta contribution over 10%"),
    ]);
    // The stage's error and the rehearsal receipt print these reasons, and the entered list, as they are.
    expect(leaks(["Unresolved moves: " + decision.release.join(", "), decision])).toEqual([]);
  });

  it("name a carried check raised again in words", () => {
    const [ticker] = containable;
    const first = contain(asOf, reviewChanges({ moves: [betaStep(ticker)], coverageChanges: [] }, []), empty, levels, 503);
    const prior = { ...empty, issuers: [{ ticker, held: { asOf: "2026-12-04", price: 230, value: BEFORE, method: "DCF", gap: BEFORE / 230 - 1 },
      events: [], checks: first.checks[ticker] }] };
    const again = contain(session, reviewChanges({ moves: [betaStep(ticker)], coverageChanges: [] }, []), PendingFilings.parse(prior), levels, 503);
    expect(again.kept.map((k) => k.reason)).toEqual(["raised again: " + ticker + " beta contribution over 10%"]);
    expect(leaks(again)).toEqual([]);
  });

  it("name a shared failure in words for an issuer the register holds, with its values for any other", () => {
    // Two outside peers: neither is contained, and each one's beta step holds the release. The register holds one of them
    // for a pending filing.
    const [held, other] = directory.map((r) => r.ticker).filter((t) => !isMember(t)).sort();
    const cik = String(directory.find((r) => r.ticker === held)!.cik_str).padStart(10, "0");
    const event = { cik, accession: cik + "-26-990201", filed: "2026-12-08", accepted: "2026-12-08T21:00:00.000Z", form: "8-K",
      period: "2026-12-08", classification: "transaction" as const, items: ["2.01"] };
    const prior = PendingFilings.parse({ ...empty, issuers: [{ ticker: held, held: null, events: [{ symbol: symbolFor(cik), event }] }] });
    const decision = contain(session, reviewChanges({ moves: [betaStep(held), betaStep(other)], coverageChanges: [] }, []), prior, levels, 503);
    const attributed = " (" + BEFORE + " -> " + AFTER + ") betas " + BETAS;
    expect(decision.release).toEqual([held + " beta contribution over 10%", held + " headline move over 10%",
      other + " beta contribution over 10%" + attributed, other + " headline move over 10%" + attributed]);
  });

  it("keep every other part of an issue's text", () => {
    expect(issueWords("ITW peerBetaMedian beta move over 10% (0.255 -> 0.281)")).toBe("ITW peerBetaMedian beta move over 10%");
    expect(issueWords("ITW 10-Q 0000049826-26-990001 not read into the statements (tie)")).toBe("ITW 10-Q 0000049826-26-990001 not read into the statements (tie)");
    expect(issueWords("ITW valued though a reviewed decision withholds it")).toBe("ITW valued though a reviewed decision withholds it");
  });
});

describe("the proposal review (G3)", () => {
  it("names no value this run computed for an issuer a filing holds, and keeps its findings' severity", () => {
    // Illinois Tool Works, held for an unresolved 8-K reporting a completed acquisition (Item 2.01): no failed check.
    const ticker = "ITW";
    const cik = manifest.entries.find((e) => e.ticker === ticker)!.cik;
    const event = { cik, accession: cik + "-26-990201", filed: "2026-12-15", accepted: "2026-12-15T21:00:00.000Z", form: "8-K",
      period: "2026-12-15", classification: "transaction" as const, items: ["2.01", "9.01"] };
    const register = { schema: 1, asOf: session, releases: [], issuers: [{ ticker, held: { asOf, price: 260, value: 170.25, method: "DCF", gap: 170.25 / 260 - 1 },
      events: [{ symbol: symbolFor(cik), event }] }] };
    const next = 192.62270106834998;
    const move = { ...betaStep(ticker), before: 170.25, after: next, change: next / 170.25 - 1, reasons: ["headline move over 10%"],
      contributions: { "quotes, actions and filings": next - 170.25 - 5, rates: 0, betas: 5, "minority claims": 0, residual: 0 } };
    const risk = { ticker, field: "peerBetaMedian", before: 0.7515, after: 0.4035, reason: "beta move over 10%", blocking: true };
    const shown = { ...move, ticker: "MMM", after: 193.5, change: 193.5 / 170.25 - 1,
      contributions: { ...move.contributions, "quotes, actions and filings": 193.5 - 170.25 - 5 } };
    const review = proposalReview({ rows: [move, shown], coverageChanges: [risk], withheld: [], holds: [], register }, {}, "id", []);
    const own = review.findings.filter((f) => f.security === ticker);
    // The held value is the published one; nothing this run computed appears, for the move or the risk input.
    expect(JSON.stringify(review)).not.toContain(String(next));
    expect(JSON.stringify(own)).not.toMatch(/0\.4035|0\.7515/);
    expect(own.find((f) => f.reason === "headline move over 10%")).toMatchObject({ old: null, next: null, severity: "info" });
    expect(own.find((f) => f.reason === "peerBetaMedian beta move over 10%")).toMatchObject({ old: null, next: null, severity: "hold" });
    // The open reasons the review holds on are in words too.
    expect(review.review!.gaps).toEqual(expect.arrayContaining([ticker + " headline move over 10%", ticker + " peerBetaMedian beta move over 10%"]));
    expect(own.find((f) => f.step === "filings" && f.reason.startsWith("withheld"))).toMatchObject({ old: 170.25 });
    // An issuer the register does not hold keeps its values.
    expect(review.findings.find((f) => f.security === "MMM" && f.reason === "headline move over 10%")).toMatchObject({ old: 170.25, next: 193.5 });
  });
});
