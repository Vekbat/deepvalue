import { describe, expect, it } from "vitest";
import { multipleOnLine } from "@/engines/equity/relative";

describe("a multiple read off the peers' line", () => {
  const rising = [{ x: 0.1, y: 1 }, { x: 0.15, y: 1.5 }, { x: 0.2, y: 2 }, { x: 0.25, y: 2.6 }].map((p, i) => ({ ticker: `P${i}`, ...p }));
  it("gives the line's multiple at the company's driver", () => {
    expect(multipleOnLine(rising, 0.18, 1.7)!.fitted).toBeCloseTo(1.81, 1);
  });
  it("gives nothing where the line falls as the driver rises, or reaches no positive multiple", () => {
    const falling = rising.map((p) => ({ ...p, y: 3 - p.y }));
    expect(multipleOnLine(falling, 0.18, 1.7)).toBeNull();
    expect(multipleOnLine(rising, -0.2, 1.7)).toBeNull();
  });
});
