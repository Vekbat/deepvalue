// A held issuer keeps its behaviour after a refresh: no reviewed memo, dated or not, no refresh notice and no value per
// share beyond the held one, even if a dated memo were handed to its page. Register: tests/fixtures/registers/eleven.json
// (ITW and JPM among those held; fixtures).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { MemoTab } from "@/components/tabs/MemoTab";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import { filingHold } from "@/data/universe/filingHolds";
import type { SavedBrief } from "@/workspace/brief";
import { storedEvidence, type DatedMemo } from "@/workspace/datedMemo";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { loadCompany } from "@/workspace/load";
import { readMemoBasis } from "@/workspace/memoBasis";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("../fixtures/registers/eleven.json")).default }));

const drafts: Record<string, SavedBrief & { evidence: string }> = JSON.parse(readFileSync("src/ai/saved/memos-2026-12-11.json", "utf8"));
const source = resolveDataSources({ DATA_MODE: "demo" });
/** The operating workspace around its Memo tab. */
const withTab = (data: WorkspaceData) => ({ data, children: createElement(MemoTab) });
const dated = (ticker: string): DatedMemo => ({ cik: readMemoBasis().issuers[ticker]!.cik, company: readMemoBasis().issuers[ticker]!.company, asOf: "2026-12-11", savedOn: "2026-12-15", model: "AI", reviewedBy: "AI",
  memo: drafts[ticker]!.memo, facts: storedEvidence(drafts[ticker]!.evidence)!.facts });
const refresh = { asOf: "2026-12-11", since: "2026-12-18", reasons: ["filing-hold" as const] };
const perShare = /\$\d[\d,]*\.\d{2}/g;

describe("a held issuer after a refresh", () => {
  it("shows no dated memo or refresh notice on an operating company's Memo tab", async () => {
    const loaded = await loadCompany("ITW", source);
    if (!loaded.ok || loaded.kind !== "operating") throw new Error("ITW");
    expect(filingHold("ITW")).toBeDefined();
    const data = { ...(loaded.data as WorkspaceData), datedMemo: dated("ITW"), memoRefresh: refresh };
    const html = renderToStaticMarkup(createElement(WorkspaceProvider, withTab(data)));
    expect(html).toContain("valuation is withheld pending SEC review");
    expect(html).not.toContain("reviewed-memo");
    expect(html).not.toContain("Reviewed memo ·");
    expect(html).not.toContain("has been withdrawn since");
    expect(html).not.toContain("Reviewed by AI");
    // The only amounts on the tab are the quote and the held ones the filing notice cites: no dated or current value per share.
    const held = filingHold("ITW")!.held!;
    const allowed = [held.price, held.value, data.quote!.price].map((v) => "$" + v!.toFixed(2));
    for (const amount of html.match(perShare) ?? []) expect(allowed).toContain(amount);
  });

  it("shows no dated memo or refresh notice on a specialist's Memo tab", async () => {
    const loaded = await loadCompany("JPM", source);
    if (!loaded.ok || loaded.kind === "operating") throw new Error("JPM");
    expect(filingHold("JPM")).toBeDefined();
    const data = { ...(loaded.data as KindWorkspaceData), datedMemo: dated("JPM"), memoRefresh: refresh };
    const html = renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: "memo" }));
    expect(html).toContain("The valuation is withheld pending SEC review");
    expect(html).not.toContain("reviewed-memo");
    expect(html).not.toContain("Reviewed memo ·");
    expect(html).not.toContain("has been withdrawn since");
    expect(html).not.toContain(drafts.JPM!.memo.headline.replace(/'/g, "&#x27;"));
  });
});
