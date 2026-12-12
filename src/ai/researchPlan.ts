import { z } from "zod";

export const STEPS = ["history", "peers", "filings", "transactions"] as const;
export const STEP_LABEL = {
  history: "Review fiscal results",
  peers: "Challenge peer selection",
  filings: "Find filing evidence",
  transactions: "Check transaction terms",
};

export const PlanSchema = z.strictObject({
  symbols: z.array(z.string()),
  steps: z.array(z.enum(STEPS)),
  frequency: z.enum(["annual", "quarterly"]),
  industry: z.enum(["Chemicals", "Hardware and semiconductors", "Utilities", "Oil and gas"]).nullable(),
});
export type ResearchPlan = z.infer<typeof PlanSchema>;

export function validatePlan(raw: unknown, universe: ReadonlySet<string>): ResearchPlan | null {
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { symbols, steps, industry } = parsed.data;
  if (symbols.length < 1 || symbols.length > 4 || symbols.some((s) => !universe.has(s))) return null;
  if (new Set(symbols).size !== symbols.length || !steps.length || new Set(steps).size !== steps.length) return null;
  if (steps.includes("transactions") !== !!industry) return null;
  return parsed.data;
}

export const baskets = [
  { name: "Industrial gases", symbols: ["APD", "LIN"], industry: "Chemicals" },
  { name: "Electronic materials", symbols: ["Q", "DD", "AMAT", "KLAC"], industry: "Hardware and semiconductors" },
  { name: "Power generation", symbols: ["CEG", "VST", "NEE"], industry: "Utilities" },
] as const;
