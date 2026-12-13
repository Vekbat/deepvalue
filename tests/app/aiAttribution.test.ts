import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { askStructured } from "@/ai/client";
import { GET as status } from "@/app/api/ai/status/route";
import { POST as write } from "@/app/api/ai/memo/route";
import { POST as extract } from "@/app/api/ai/extract-deal/route";
import examples from "@/ai/saved/examples.json";
import report from "@/ai/saved/report.json";

vi.mock("server-only", () => ({}));
vi.mock("@/ai/writeMemo", () => ({
  writeMemo: async () => ({ ok: true, value: { model: "private-writer", fromCache: true, memo: { headline: "Example" } } }),
}));
vi.mock("@/ai/extractDeal", () => ({
  extractDeal: async () => ({ ok: true, value: { model: "private-reader", fromCache: false, checked: { figures: 2 } } }),
}));

const post = (body: unknown) => new Request("https://example.com", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("public AI attribution", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reports availability without exposing the configured ID", async () => {
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("ANTHROPIC_MODEL", "private-model");
    expect(await status().json()).toMatchObject({ configured: false, model: null });
    vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
    expect(await status().json()).toMatchObject({ configured: true, model: "AI" });
  });

  it("keeps the provider and credential names out of keyless error messages", async () => {
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const result = await askStructured({ system: "", user: "", schema: z.object({}), effort: "low" });
    expect(result).toMatchObject({ ok: false, kind: "not-configured" });
    expect(JSON.stringify(result)).not.toMatch(/claude|anthropic|api.key/i);
  });

  it("normalizes both cached memos and new deal extractions at the API boundary", async () => {
    const memo = await write(post({
      company: "Example", ticker: "EX", asOf: "2026-12-08",
      facts: ["2024", "2025", "2026"].map(year => ({ label: "Margin " + year, value: "20%" })),
    }));
    expect(await memo.json()).toEqual({ model: "AI", fromCache: true, memo: { headline: "Example" } });
    const deal = await extract(post({ text: "Example announcement" }));
    expect(await deal.json()).toEqual({ model: "AI", fromCache: false, checked: { figures: 2 } });
  });

  it("ships only generic attribution in the JSON imported by client components", () => {
    expect(examples.extraction.model).toBe("AI");
    for (const entry of Object.values(examples.memos)) expect(entry.model).toBe("AI");
    expect(report.reading.report.model).toBe("AI");
    expect(JSON.stringify([examples, report])).not.toMatch(/claude|anthropic|gpt-\d|openai/i);
  });
});
