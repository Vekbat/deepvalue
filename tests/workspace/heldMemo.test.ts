// No memo is written about an issuer held for an unresolved SEC filing: the server refuses the request (409) whatever
// the client sends, and the Memo tab offers no custom AI memo, even after an edit with AI configured. A company that is
// not held is unaffected. Register: tests/fixtures/populated-register.json (every value and accession a fixture).

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { POST as write } from "@/app/api/ai/memo/route";
import { MemoTab } from "@/components/tabs/MemoTab";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import { loadCompany } from "@/workspace/load";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("../fixtures/populated-register.json")).default }));
const writeMemo = vi.hoisted(() => vi.fn(async () => ({ ok: true, value: { fromCache: true, memo: { headline: "Example" } } })));
vi.mock("@/ai/writeMemo", () => ({ writeMemo }));
// As after an edit, with AI configured: the state in which the tab offers to write a custom memo.
vi.mock("@/components/ai/useAiStatus", () => ({ useAiStatus: () => ({ configured: true, reportsPerVisitor: null }) }));
vi.mock("@/components/workspace/WorkspaceProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/workspace/WorkspaceProvider")>();
  return { ...actual, useWorkspace: () => ({ ...actual.useWorkspace(), edited: true }) };
});

const post = (ticker: string) => write(new Request("https://example.com", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ company: "Example", ticker, asOf: "2026-12-11", facts: ["2024", "2025", "2026"].map(year => ({ label: "Margin " + year, value: "20%" })) }),
}));

describe("a memo for a held issuer", () => {
  it("is refused by the server, in either spelling of a class ticker, and never reaches the writer", async () => {
    for (const ticker of ["ITW", "JPM", "BRK-B", "BRK.B", "NWSA"]) {
      const response = await post(ticker);
      expect(response.status, ticker).toBe(409);
      expect(await response.json(), ticker).toMatchObject({ kind: "withheld" });
    }
    expect(writeMemo).not.toHaveBeenCalled();
    // An issuer that is not held, or only notes a release on its filed statements, is written as before.
    for (const ticker of ["MSFT", "AAPL"]) expect((await post(ticker)).status, ticker).toBe(200);
    expect(writeMemo).toHaveBeenCalledTimes(2);
  });

  it("is not offered on the Memo tab, while an issuer that is not held offers it", { timeout: 120_000 }, async () => {
    const source = resolveDataSources({ DATA_MODE: "demo" });
    const render = async (ticker: string) => {
      const loaded = await loadCompany(ticker, source);
      if (!loaded.ok || loaded.kind !== "operating") throw new Error(ticker);
      const props = { data: loaded.data as WorkspaceData, children: createElement(MemoTab) };
      return renderToStaticMarkup(createElement(WorkspaceProvider, props));
    };
    const held = await render("ITW");
    expect(held).not.toContain("Write with AI");
    expect(held).toContain("No custom memo is written while the valuation is withheld pending SEC review.");
    expect(await render("MSFT")).toContain("Write with AI");
  });
});
