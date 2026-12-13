// =============================================================================
// WHAT A RUN COST
// Adds up the tokens the scripts used and prices them, so a run of the
// evaluation or of the saved examples reports what it spent. Prices are the
// list prices per million tokens; a model not listed is reported in tokens only.
// =============================================================================

import { AI_LABEL } from "./modelName";

/** Cache writes (five-minute) are billed at 1.25 times the input price. */
const PRICE_PER_MILLION: Record<string, { input: number; output: number; cachedInput: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cachedInput: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cachedInput: 0.2, cacheWrite: 5 },
};

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
}

export class Spend {
  private readonly totals = new Map<string, Usage>();

  add(model: string, usage: Usage): void {
    const total = this.totals.get(model) ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
    total.inputTokens += usage.inputTokens;
    total.outputTokens += usage.outputTokens;
    total.cachedInputTokens += usage.cachedInputTokens;
    total.cacheWriteTokens += usage.cacheWriteTokens;
    this.totals.set(model, total);
  }

  /** The cost at list prices, in dollars, or null when a model's price is not known. */
  dollars(): number | null {
    let sum = 0;
    for (const [model, total] of this.totals) {
      const price = PRICE_PER_MILLION[model];
      if (!price) return null;
      sum += (total.inputTokens * price.input + total.outputTokens * price.output + total.cachedInputTokens * price.cachedInput + total.cacheWriteTokens * price.cacheWrite) / 1_000_000;
    }
    return sum;
  }

  /** One line per model: tokens in and out, then the cost at list prices when every model's price is known. */
  report(): string {
    if (this.totals.size === 0) return "no calls were made.";
    const lines = [...this.totals.values()].map(
      (total, index) =>
        `${AI_LABEL}${this.totals.size > 1 ? " " + (index + 1) : ""}: ${total.inputTokens.toLocaleString("en-US")} input tokens, ${total.outputTokens.toLocaleString("en-US")} output tokens` +
        (total.cacheWriteTokens ? `, ${total.cacheWriteTokens.toLocaleString("en-US")} written to the cache` : "") +
        (total.cachedInputTokens ? `, ${total.cachedInputTokens.toLocaleString("en-US")} read from cache` : ""),
    );
    const cost = this.dollars();
    if (cost !== null) lines.push(`about $${cost.toFixed(2)} at list prices`);
    return lines.join("; ");
  }
}
