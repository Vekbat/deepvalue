import { expect, it, vi } from "vitest";
import { z } from "zod";
import { buildMinorities } from "../../scripts/refresh/minorities";
import { minorityFixture } from "../../scripts/refresh/minoritiesFixture";
import { parseReferenceCoverage, refreshFailure } from "../../scripts/refresh/run";
import betas from "../../src/data/reference/betas.json";
import listedMinorities from "../../src/data/reference/listedMinorities.json";
import yields from "../../src/data/reference/yields.json";

vi.mock("server-only", () => ({}));

const saved = { yields, listedMinorities, betas };

it("reads saved coverage including USD subsidiaries without an FX date", () => {
  expect(listedMinorities.parents.MPC.fxDate).toBeNull();
  expect(listedMinorities.parents.XOM.fxDate).toBeNull();
  const coverage = parseReferenceCoverage(saved);
  expect(coverage.subsidiaries).toBe(6);
  expect(Object.keys(coverage.currencies)).toHaveLength(7);
  expect(coverage.currencies.USD).toBe(yields.USD.asOf);
  expect(coverage.monthly).toBeGreaterThan(0);
});

it("accepts the minority writer's output", () => {
  const file = buildMinorities(minorityFixture(), "2026-12-18");
  expect(parseReferenceCoverage({ ...saved, listedMinorities: file }).subsidiaries).toBe(6);
});

const usd = { currency: "USD", priceDate: "2026-12-11" };

it("accepts an omitted FX date", () => {
  const file = { parents: { MPC: usd } };
  expect(parseReferenceCoverage({ ...saved, listedMinorities: file }).subsidiaries).toBe(1);
});

it.each(["not-a-date", 123])("rejects an invalid FX date (%s)", fxDate => {
  const file = { parents: { MPC: { ...usd, fxDate } } };
  expect(() => parseReferenceCoverage({ ...saved, listedMinorities: file })).toThrow(z.ZodError);
});

it("reports validation paths without raw record keys, messages or input values", () => {
  const file = { parents: { MPC: { ...usd, fxDate: 123 }, "private-key": { ...usd, fxDate: "private-value" } } };
  try {
    parseReferenceCoverage({ ...saved, listedMinorities: file });
    expect.fail("Expected invalid dates");
  } catch (error) {
    expect(refreshFailure(error)).toBe("ZodError at listedMinorities.parents.MPC.fxDate, listedMinorities.parents.*.fxDate");
  }
  expect(refreshFailure(new Error("private-message"))).toBe("Error");
});
