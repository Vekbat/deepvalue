import { describe, expect, it, vi } from "vitest";
import { evaluateEvidence } from "../../evals/evidence";
import { memoSegments } from "@/ai/memoText";
import { citation, comparePassages, observations, yearGrowth } from "@/terminal/researchData";
import { research } from "@/terminal/data";
import { validatePlan } from "@/ai/researchPlan";
import { GET, POST } from "@/app/api/ai/research/route";

vi.mock("server-only", () => ({}));
vi.mock("@/ai/client", () => ({ aiConfigured: () => true, askStructured: vi.fn(), modelInUse: () => "fixture" }));

describe("financial claim evidence", () => {
  it("scores synthetic claims separately from replayed Claude citations", () => {
    const report = evaluateEvidence();
    expect(report.failures).toEqual([]);
    expect(report).toMatchObject({
      accuracy: 1,
      precision: 1,
      recall: 1,
      unsupportedAccepted: 0,
      citationReplay: { stated: 5, verified: 5 },
    });
  });
  it("rejects a stale fiscal period across a comma", () => {
    const segments = memoSegments("In FY2024, gross margin was 12%.", {
      company: "Example",
      asOf: "2026-12-08",
      facts: [{ label: "FY2025 gross margin", value: "12%" }],
    });
    expect(segments.find((s) => s.kind === "figure")?.fact).toBeNull();
  });
  it("disambiguates matching numbers on the same line", () => {
    const segments = memoSegments("WACC was 12% and gross margin was 12%.", {
      company: "Example",
      asOf: "2026-12-08",
      facts: [
        { label: "Gross margin", value: "12%" },
        { label: "WACC", value: "12%" },
      ],
    });
    expect(segments.filter((s) => s.kind === "figure").map((s) => s.fact)).toEqual([1, 0]);
  });
});

describe("reviewable research", () => {
  const plan = { symbols: ["APD", "LIN"], frequency: "annual", industry: null, steps: ["history", "peers"] };
  const universe = new Set(plan.symbols);
  it("rejects unknown tools, extra numerical claims, duplicate symbols and unsupported sectors", () => {
    expect(validatePlan(plan, universe)).toEqual(plan);
    for (const diff of [
      { symbols: ["APD", "APD"] },
      { symbols: ["MISSING"] },
      { steps: ["unsupported"] },
      { amount: 15 },
      { industry: "Chemicals" },
      { frequency: "weekly" },
    ])
      expect(validatePlan({ ...plan, ...diff }, universe)).toBeNull();
  });
  it("requires explicit opt-in and validates model output without calling a provider", async () => {
    const { askStructured } = await import("@/ai/client");
    const make = (confirmPaid: boolean) =>
      new Request("https://example.com/api/ai/research", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://example.com" },
        body: JSON.stringify({ question: "Review APD", confirmPaid }),
      });
    try {
      vi.stubEnv("DEEPVALUE_RESEARCH_AI", "off");
      expect(await GET().json()).toEqual({ enabled: false, model: null });
      expect((await POST(make(true))).status).toBe(503);
      vi.stubEnv("DEEPVALUE_RESEARCH_AI", "on");
      expect(await GET().json()).toEqual({ enabled: true, model: "AI" });
      expect((await POST(make(false))).status).toBe(400);
      expect(askStructured).not.toHaveBeenCalled();
      const stub = {
        ok: true as const,
        model: "fixture",
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 },
      };
      vi.mocked(askStructured).mockResolvedValueOnce({ ...stub, value: { ...plan, symbols: ["MISSING"] } });
      expect((await POST(make(true))).status).toBe(422);
      vi.mocked(askStructured).mockResolvedValueOnce({ ...stub, value: plan });
      expect(await (await POST(make(true))).json()).toEqual({ plan, model: "AI" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("ties APD fiscal actuals to the right filing and refuses stale or missing references", async () => {
    const apd = (await research("APD"))!;
    const data = observations(apd, apd.history);
    const latest = data.at(-1)!;
    expect(latest.cashFlow).toBeCloseTo(4680.7 - 4203.9, 6);
    expect(latest.margin).toBeCloseTo(1545.2 / 12990.9, 9);
    expect(yearGrowth(latest, data.at(-2))).toBeCloseTo(0.079, 3);
    expect(yearGrowth(latest, data.at(-3))).toBeNull();
    expect(citation(apd, apd.history.at(-1)!.capex, latest.date)?.url).toContain("000000296926000050");
    expect(citation(apd, apd.history.at(-1)!.capex, "2025-09-30")).toBeNull();
    expect(citation({ ...apd, docs: [] }, apd.history.at(-1)!.capex, latest.date)).toBeNull();
    const q = observations(apd, apd.quarters);
    expect(q.at(-1)!.revenue).toBeCloseTo(3555.6, 6);
    expect(yearGrowth(q.at(-1)!, q.at(-2))).toBeNull();
  });
  it("returns literal excerpts and distinguishes changes from unchanged disclosures", () => {
    const before = "Supply risk. We expect demand growth. Margins may decline.";
    const after = "Supply risk. We expect demand to slow. Litigation risk remains.";
    expect(comparePassages(before, after, "Guidance", "").map((p) => p.quote)).toEqual([
      "We expect demand to slow.",
      "We expect demand growth.",
    ]);
    expect(comparePassages(before, after, "Risk", "").map((p) => p.label)).toEqual(["Both", "Current only"]);
    expect(comparePassages("", "", "Risk", "")).toEqual([]);
  });
});
