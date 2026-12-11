// K5 round 4 views: what the shared components now do, the REIT views no longer do on their own.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const VIEWS = join(process.cwd(), "src", "components", "tabs", "reit");

describe("long words in the REIT views", () => {
  it("are wrapped by Exhibit and Notice alone: no view wraps its notes or notices itself", () => {
    const files = readdirSync(VIEWS).filter((name) => name.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(5);
    for (const name of files) {
      const text = readFileSync(join(VIEWS, name), "utf8");
      expect(text.includes("[overflow-wrap:anywhere]"), name).toBe(false);
      expect(/\bbreakable\b/.test(text), name).toBe(false);
    }
  });
});

describe("the Overview's chart draws a reference band hatched", () => {
  it("passes a football row's illustrative flag to the chart as a sample bar, and says what hatched bars are", () => {
    const source = readFileSync(join(process.cwd(), "src/components/tabs/reit/ReitOverview.tsx"), "utf8");
    expect(source).toContain("sample: range.illustrative,");
    expect(source).toContain("Hatched bars are reference bands");
  });
});
