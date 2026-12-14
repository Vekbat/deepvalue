import { expect, it, vi } from "vitest";
import { probeRates } from "../../scripts/refresh/rateProbe";
import { target } from "../../src/data/reference/exchangeCalendar";
import { SERIES, Transient } from "../../scripts/refresh/sources";
import { controls } from "../../scripts/refresh/policy";

const week = target("2026-12-11");
const row = (currency: keyof typeof SERIES) => ({
  currency, date: week.session, series: SERIES[currency], retrieved: "2026-12-12T00:01:00Z",
  value: 4.312345, published: null, unit: "percent", digest: "f".repeat(64),
});

it("probes only permitted feeds, preserves cutoff uncertainty and returns no raw values", async () => {
  const get = vi.fn(async (currency: keyof typeof SERIES) =>
    [{ ...row(currency), published: currency === "GBP" ? week.cutoff : null }]);
  const report = await probeRates(week, get);
  expect(get.mock.calls.map(args => args[0])).toEqual(["GBP","EUR","JPY","AUD"]);
  expect(report[0]).toEqual({currency:"GBP", observed:week.session, status:"calendar unverified", retryable:false});
  expect(report.slice(1).every(r => r.status === "vintage unverified")).toBe(true);
  expect(JSON.stringify(report)).not.toMatch(/4\.312345|value|digest|retrieved|published/);
  const policy = controls({NODE_ENV:"test",REFRESH_COLLECT:"true",REFRESH_PUBLISH:"true",REFRESH_KILL:"false"});
  expect(policy.publish).toBe(false);
  expect(policy.missing).toContain("CanDeal");
  expect(policy.missing).toContain("Trading Economics");
});

it("classifies each response separately and never prints upstream messages", async () => {
  const report = await probeRates(week, async currency => {
    if (currency === "JPY") throw new Transient("secret");
    if (currency === "GBP") return [row(currency), row(currency)];
    if (currency === "EUR") return [row("USD")];
    return [{...row(currency),date:"2026-12-14"}];
  });
  expect(report.map(x => x.retryable)).toEqual([false,false,true,false]);
  expect(report.every(r => r.observed === null)).toBe(true);
  expect(JSON.stringify(report)).not.toContain("secret");
});
