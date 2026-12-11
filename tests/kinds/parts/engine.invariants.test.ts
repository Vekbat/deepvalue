// The parts engine's invariants on made-up inputs: the parts add to the bridge's first line and the bridge to the value
// per share; each part moves the right way with its multiple, haircut, tax rate, cost and claims; a part left out or
// not filed is shown and not counted; the sensitivity grid moves the right way on every axis; the fee business LBO's
// identities hold; and no engine file reads the clock, chance or the network.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { feeBusinessLbo, gridSteps, partsGrid, valuePart, valueParts, withAxis, type FeeLboInput, type PartInput, type PartsAxis, type PartsInput } from "@/engines/parts";

const fig = (value: number, source = "made up") => ({ value, source });
const as = (value: number) => ({ value, basis: "test" });

const fee: PartInput<string> = { id: "fee", label: "Fee business", method: "multiple", metric: { label: "FRE", figure: fig(1_000) }, multiple: as(20), multipleLabel: "EV/EBITDA" };
const carry: PartInput<string> = { id: "carry", label: "Carry", method: "faceValue", metric: { label: "Net accrued", figure: fig(500) }, haircut: as(0.3) };
const book: PartInput<string> = { id: "book", label: "Investments", method: "bookMultiple", metric: { label: "Book", figure: fig(2_000) }, multiple: as(1) };
const insurer: PartInput<string> = { id: "ins", label: "Insurer", method: "insurer", metric: { label: "Book ex-AOCI", figure: fig(3_000) }, multiple: as(1.2) };
const listed: PartInput<string> = { id: "listed", label: "Listed", method: "marketValue", metric: { label: "Market", figure: fig(10_000) }, tax: { rate: as(0.21), cost: fig(4_000) } };
const rail: PartInput<string> = { id: "rail", label: "Rail", method: "multiple", metric: { label: "EBITDA", figure: fig(800) }, multiple: as(15), claims: [{ label: "Rail debt", figure: fig(3_000) }] };

const input: PartsInput<string> = {
  parts: [fee, carry, book, insurer, listed, rail],
  bridge: { corporateDebt: fig(4_000), preferred: fig(500), noncontrollingInterests: fig(250), corporateCash: fig(1_000), shares: [{ label: "Common", figure: fig(900) }, { label: "Units", figure: fig(100) }] },
};

describe("the parts and the bridge", () => {
  const result = valueParts(input);
  const value = (id: string) => result.parts.find((p) => p.id === id)!.value!;

  it("values each part by its method", () => {
    expect(value("fee")).toBe(20_000);
    expect(value("carry")).toBeCloseTo(350, 9);
    expect(value("book")).toBe(2_000);
    expect(value("ins")).toBeCloseTo(3_600, 9);
    // Tax at 21% on the 6,000 gain.
    expect(result.parts.find((p) => p.id === "listed")!.tax).toBeCloseTo(1_260, 9);
    expect(value("listed")).toBeCloseTo(8_740, 9);
    // Gross 12,000 less its own debt.
    expect(result.parts.find((p) => p.id === "rail")!.gross).toBe(12_000);
    expect(value("rail")).toBe(9_000);
  });

  it("adds the parts to the bridge's first line, and the bridge to the value per share", () => {
    const sum = result.parts.reduce((s, p) => s + p.value!, 0);
    expect(result.bridge.sumOfParts).toBeCloseTo(sum, 6);
    expect(result.bridge.steps[0]!.value).toBe(result.bridge.sumOfParts);
    expect(result.bridge.equityValue).toBeCloseTo(sum - 4_000 - 500 - 250 + 1_000, 6);
    expect(result.bridge.shares).toBe(1_000);
    expect(result.bridge.perShare).toBeCloseTo(result.bridge.equityValue / 1_000, 9);
    // Every bridge step but the totals adds up to the equity value.
    const moves = result.bridge.steps.slice(0, 5).reduce((s, step) => s + step.value, 0);
    expect(moves).toBeCloseTo(result.bridge.equityValue, 6);
    expect(result.bridge.steps.at(-1)!.value).toBe(result.bridge.perShare);
  });

  it("gives each part's share of the total and per share, the shares adding to one", () => {
    expect(result.parts.reduce((s, p) => s + p.shareOfTotal!, 0)).toBeCloseTo(1, 12);
    expect(result.parts.find((p) => p.id === "fee")!.perShare).toBeCloseTo(20, 12);
    expect(result.complete).toBe(true);
  });

  it("names the source of every figure a step reads", () => {
    const rows = result.parts.flatMap((p) => p.steps.flatMap((s) => s.inputs));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.source === "made up")).toBe(true);
    expect(result.bridge.steps.find((s) => s.label === "Less corporate debt")!.inputs[0]!.source).toBe("made up");
  });

  it("shows a part left out without counting it", () => {
    const out = valueParts({ ...input, parts: input.parts.map((p) => (p.id === "book" ? { ...p, included: false } : p)) });
    const left = out.parts.find((p) => p.id === "book")!;
    expect(left.value).toBe(2_000);
    expect(left.shareOfTotal).toBeNull();
    expect(out.bridge.sumOfParts).toBeCloseTo(result.bridge.sumOfParts - 2_000, 6);
    expect(out.complete).toBe(true);
  });

  it("leaves a part with no metric or multiple out of the sum and says so", () => {
    const out = valueParts({ ...input, parts: [{ ...fee, metric: { label: "FRE", figure: null } }, { ...book, multiple: null }, carry] });
    expect(out.complete).toBe(false);
    expect(out.unvalued).toEqual(["Fee business", "Investments"]);
    expect(out.parts[0]!.missing).toMatch(/not filed/);
    expect(out.parts[1]!.missing).toMatch(/No .* is set/);
    expect(out.bridge.sumOfParts).toBeCloseTo(350, 9);
  });

  it("has no value per share without shares", () => {
    const out = valueParts({ ...input, bridge: { ...input.bridge, shares: [] } });
    expect(out.bridge.shares).toBeNull();
    expect(out.bridge.perShare).toBeNull();
  });
});

describe("each part moves the right way", () => {
  const v = (part: PartInput<string>) => valuePart(part).value!;
  it("rises with its multiple", () => {
    for (const part of [fee, book, insurer, rail]) expect(v({ ...part, multiple: as(part.multiple!.value * 1.1) })).toBeGreaterThan(v(part));
  });
  it("falls with its haircut", () => {
    expect(v({ ...carry, haircut: as(0.5) })).toBeLessThan(v(carry));
    expect(v({ ...carry, haircut: as(0) })).toBe(500);
    expect(v({ ...listed, haircut: as(0.1) })).toBeLessThan(v(listed));
  });
  it("falls with the tax rate and rises with the cost; no tax on a loss", () => {
    expect(v({ ...listed, tax: { rate: as(0.3), cost: fig(4_000) } })).toBeLessThan(v(listed));
    expect(v({ ...listed, tax: { rate: as(0.21), cost: fig(6_000) } })).toBeGreaterThan(v(listed));
    expect(v({ ...listed, tax: { rate: as(0.21), cost: fig(12_000) } })).toBe(10_000);
    expect(v({ ...listed, tax: null })).toBe(10_000);
  });
  it("falls one for one with the claims it carries", () => {
    expect(v({ ...rail, claims: [{ label: "Rail debt", figure: fig(4_000) }] })).toBe(v(rail) - 1_000);
  });
});

describe("the sensitivity grid", () => {
  const multiple: PartsAxis = { label: "FRE multiple", partIds: ["fee"], field: "multiple", values: gridSteps(20, 1, 2, 0) };
  const haircut: PartsAxis = { label: "Haircut", partIds: ["carry"], field: "haircut", values: gridSteps(0.3, 0.1, 2, 0) };
  const scale: PartsAxis = { label: "Scale", partIds: ["fee", "rail"], field: "multipleScale", values: [0.8, 0.9, 1, 1.1, 1.2] };
  const tax: PartsAxis = { label: "Tax", partIds: ["listed"], field: "taxRate", values: gridSteps(0.21, 0.05, 2, 0) };
  const increasing = (xs: (number | null)[]) => xs.every((x, i) => i === 0 || x! > xs[i - 1]!);
  const decreasing = (xs: (number | null)[]) => xs.every((x, i) => i === 0 || x! < xs[i - 1]!);

  it("steps evenly around its centre, floored", () => {
    expect(gridSteps(17, 1, 2)).toEqual([15, 16, 17, 18, 19]);
    expect(gridSteps(0.3, 0.1, 2, 0)).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]);
    expect(gridSteps(0.1, 0.1, 2, 0)).toEqual([0, 0, 0.1, 0.2, 0.3]);
  });

  it("rises with the multiple down the rows and falls with the haircut across the columns", () => {
    const grid = partsGrid(input, multiple, haircut);
    for (const row of grid.perShare) expect(decreasing(row)).toBe(true);
    for (let j = 0; j < 5; j++) expect(increasing(grid.perShare.map((row) => row[j]!))).toBe(true);
    expect(grid.perShare[2]![2]).toBeCloseTo(valueParts(input).bridge.perShare!, 12);
  });

  it("rises with the scaled multiples and falls with the tax rate", () => {
    const grid = partsGrid(input, scale, tax);
    for (const row of grid.perShare) expect(decreasing(row)).toBe(true);
    for (let j = 0; j < 5; j++) expect(increasing(grid.perShare.map((row) => row[j]!))).toBe(true);
    expect(grid.perShare[2]![2]).toBeCloseTo(valueParts(input).bridge.perShare!, 12);
  });

  it("touches only the parts an axis names", () => {
    const moved = withAxis(input, multiple, 30);
    expect(moved.parts.find((p) => p.id === "fee")!.multiple!.value).toBe(30);
    expect(moved.parts.find((p) => p.id === "rail")).toBe(input.parts.find((p) => p.id === "rail"));
  });
});

describe("the fee business LBO", () => {
  const lbo: FeeLboInput = { feeEarnings: 1_000, growth: 0.08, entryMultiple: 18, exitMultiple: 18, leverage: 4, interestRate: 0.075, taxRate: 0.21, years: 5, targetIrr: 0.2 };
  const ok = (i: FeeLboInput) => {
    const r = feeBusinessLbo(i);
    if (!r.ok) throw new Error(r.reason);
    return r;
  };

  it("pays down debt from cash after interest and tax, and builds cash once it is repaid", () => {
    const r = ok(lbo);
    let debt = 4_000;
    let cash = 0;
    let earnings = 1_000;
    for (const y of r.years) {
      earnings *= 1.08;
      const interest = debt * 0.075;
      const free = earnings - interest - Math.max(earnings - interest, 0) * 0.21;
      expect(y.interest).toBeCloseTo(interest, 9);
      expect(y.cashAfterDebtService).toBeCloseTo(free, 9);
      const repay = Math.min(free, debt);
      debt -= repay;
      cash += free - repay;
      expect(y.debtEnd).toBeCloseTo(debt, 9);
      expect(y.cashEnd).toBeCloseTo(cash, 9);
      expect(y.debtEnd).toBeGreaterThanOrEqual(0);
    }
    expect(r.exit.equity).toBeCloseTo(earnings * 18 - debt + cash, 6);
    expect(r.moic).toBeCloseTo(r.exit.equity / (18_000 - 4_000), 12);
    expect((1 + r.irr) ** 5).toBeCloseTo(r.moic, 12);
  });

  it("returns exactly the target when bought at the multiple it allows", () => {
    const r = ok(lbo);
    const again = ok({ ...lbo, entryMultiple: r.affordableMultiple });
    expect(again.irr).toBeCloseTo(0.2, 10);
    expect(r.affordableMultiple).toBeLessThan(18);
  });

  it("returns more with growth and less at a higher price; allows more at a lower target", () => {
    expect(ok({ ...lbo, growth: 0.12 }).irr).toBeGreaterThan(ok(lbo).irr);
    expect(ok({ ...lbo, entryMultiple: 20, exitMultiple: 18 }).irr).toBeLessThan(ok(lbo).irr);
    expect(ok({ ...lbo, targetIrr: 0.15 }).affordableMultiple).toBeGreaterThan(ok(lbo).affordableMultiple);
  });

  it("refuses inputs that cannot be bought", () => {
    expect(feeBusinessLbo({ ...lbo, feeEarnings: 0 }).ok).toBe(false);
    expect(feeBusinessLbo({ ...lbo, leverage: 18 }).ok).toBe(false);
    expect(feeBusinessLbo({ ...lbo, years: 2.5 }).ok).toBe(false);
    expect(feeBusinessLbo({ ...lbo, growth: Number.NaN }).ok).toBe(false);
  });
});

describe("purity", () => {
  it("reads no clock, chance or network in engines/parts", () => {
    const dir = join(__dirname, "../../../src/engines/parts");
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(text, file).not.toMatch(/\bDate\b|Math\.random|performance\.now|\bfetch\(|XMLHttpRequest|from "node:|from "@\/data(?!\/sector)/);
    }
  });
});
