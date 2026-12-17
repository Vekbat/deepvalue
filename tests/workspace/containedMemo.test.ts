// The memo API refuses an issuer contained by a failed weekly check (plan P4) as it refuses one held for a filing, and
// says which review it waits on. Register: a fixture holding Progressive for a failed check only and Illinois Tool Works
// for a filing and a method change (every value and accession a fixture).
import { describe, expect, it, vi } from "vitest";
import { POST as write } from "@/app/api/ai/memo/route";
import { STALE_TEXT, staleReasons } from "@/workspace/datedMemo";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: {
  schema: 1, asOf: "2026-12-18", releases: [],
  issuers: [
    { ticker: "ITW", held: { asOf: "2026-12-11", price: 260.12, value: 275.5, method: "DCF", gap: 275.5 / 260.12 - 1 },
      events: [{ symbol: "ITW", event: { cik: "0000049826", accession: "0000049826-26-900001", filed: "2026-12-15",
        accepted: "2026-12-15T20:00:00.000Z", form: "8-K", period: "2026-12-15", items: ["8.01"], classification: "other" } }],
      checks: [{ kind: "method", subject: "method", from: "DCF", to: "Peer EV / EBITDA", since: "2026-12-18" }] },
    { ticker: "PGR", held: { asOf: "2026-12-11", price: 220, value: 118.4, method: "Excess return", gap: 118.4 / 220 - 1 },
      events: [], checks: [{ kind: "check", subject: "specialist:combinedRatio", since: "2026-12-18" }] },
  ],
} }));
const writeMemo = vi.hoisted(() => vi.fn(async () => ({ ok: true, value: { fromCache: true, memo: { headline: "Example" } } })));
vi.mock("@/ai/writeMemo", () => ({ writeMemo }));

const post = (ticker: string) => write(new Request("https://example.com", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ company: "Example", ticker, asOf: "2026-12-18", facts: ["2024", "2025", "2026"].map(year => ({ label: "Margin " + year, value: "20%" })) }),
}));

describe("a memo for a contained issuer", () => {
  it("is refused with the review it waits on, and never reaches the writer", async () => {
    for (const [ticker, review] of [["PGR", "model review"], ["ITW", "SEC and model review"]]) {
      const response = await post(ticker);
      expect(response.status, ticker).toBe(409);
      expect(await response.json(), ticker).toEqual({ kind: "withheld",
        error: "This company's valuation is withheld pending " + review + ", so no memo is written for it." });
    }
    expect(writeMemo).not.toHaveBeenCalled();
    expect((await post("MSFT")).status).toBe(200);
  });

  it("withdraws a dated memo in words that fit either hold", () => {
    const basis = { method: "DCF", multiple: null, report: null, transaction: null } as never;
    // Anchors are stored in cents.
    const anchor = { asOf: "2026-12-11", price: 22000, headline: 11840, range: null };
    const now = { asOf: "2026-12-18", price: 221, headline: null, range: null, method: "DCF", multiple: null, report: null, transaction: null, held: true };
    expect(staleReasons(basis, anchor, now)).toEqual([{ code: "filing-hold", detail: "Withheld pending review" }]);
    expect(STALE_TEXT["filing-hold"]).toBe("the valuation was withheld pending review");
  });
});
