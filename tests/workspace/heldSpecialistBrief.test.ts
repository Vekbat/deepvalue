// A held specialist's page writes the brief scripts/briefs.ts saves for it: the same evidence (the hold), so the same
// underwriting paragraph. Register: tests/fixtures/registers/eleven.json (JPM and PGR among those held; fixtures).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { resolveDataSources } from "@/data/sources";
import { filingHold, savedRegisterDate } from "@/data/universe/filingHolds";
import { heldFacts, specialistBrief, specialistEvidence } from "@/workspace/brief";
import { specFor } from "@/workspace/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { loadCompany } from "@/workspace/load";
import { savedMemoFor } from "@/workspace/savedMemos";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("../fixtures/registers/eleven.json")).default }));

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");
const underwriting = (memo: ReturnType<typeof specialistBrief>) => memo.sections[0].paragraphs.join(" ");

describe("a held specialist's brief", () => {
  it("verifies the week count against the hold at week 13", async () => {
    const loaded = await loadCompany("JPM", resolveDataSources({ DATA_MODE: "demo" }));
    if (!loaded.ok || loaded.kind === "operating") throw Error("Expected JPM");
    const data = loaded.data as KindWorkspaceData;
    const hold = data.filingHold!;
    const since = new Date(Date.parse(savedRegisterDate()) - 84 * 86_400_000).toISOString().slice(0, 10);
    data.filingHold = { ...hold, carry: { since, from: { asOf: "2026-08-28", snapshot: "a".repeat(64), row: "b".repeat(64) },
      reasons: [{ kind: "identity", symbol: "JPM", cik: "0000019617", listed: [], filing: null }], observed: "2026-08-28" } };
    const page = renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: "memo" }));
    expect(page).not.toContain("Current model brief unavailable");
    expect(page).toContain("The underwriting test");
    expect(page).toContain("13 weeks");
  });

  it.each([["JPM", "bank"], ["PGR", "insurer"]])("is the same on %s's page as in its saved brief", async (ticker, expected) => {
    const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }));
    if (!loaded.ok || loaded.kind === "operating") throw new Error(ticker + " did not open as a specialist");
    const data = loaded.data as KindWorkspaceData;
    expect(data.kind).toBe(expected);
    const hold = filingHold(ticker)!;
    expect(data.filingHold).toEqual(hold);
    data.savedMemo = await savedMemoFor(ticker).catch(() => undefined);
    const spec = specFor(data.kind);
    const result = spec.evaluate(data.company, data.quote, data.defaults.settings, data.context);
    const facts = spec.memoFacts(result, data.company, data.quote);
    const head = spec.headline(result);
    // scripts/briefs.ts: the saved brief's evidence and paragraph.
    const evidence = specialistEvidence(facts, data.filingHold);
    expect(evidence).toEqual(heldFacts(hold));
    const saved = underwriting(specialistBrief(data.kind, head, data.quote!.price, evidence, hold));
    // Regression: the page chose its paragraph from this week's model facts, so it differed from the saved brief.
    const model = underwriting(specialistBrief(data.kind, head, data.quote!.price, facts, hold));
    expect(model).not.toBe(saved);
    const page = renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: "memo" }));
    expect(page).toContain("The underwriting test");
    expect(page).toContain(escape(saved));
    expect(page).not.toContain(escape(model));
  }, 120_000);
});
