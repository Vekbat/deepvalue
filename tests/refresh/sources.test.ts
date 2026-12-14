import { expect, it, vi } from "vitest";
import { target } from "@/data/reference/exchangeCalendar";
import { bounded, fetchTreasury, selectRate, SERIES, treasury, Transient } from "../../scripts/refresh/sources";

const friday = target("2027-01-01");
const rows = treasury("Date,10 Yr\n01/04/2027,5.12\n12/31/2026,5.02","2027-01-01T21:00:00Z");
it("uses the correct prior-year rate, percent units and vintage", () => {
  expect(selectRate(rows,"USD",friday,"2026-12-31").rate.value).toBeCloseTo(0.0502,14);
  for (const currency of Object.keys(SERIES) as (keyof typeof SERIES)[]) {
    const sample = {...rows[1],currency,series:SERIES[currency],unit:"decimal",value:0.02};
    expect(selectRate([sample],currency,friday,friday.session).rate.value).toBe(0.02);
    for (const invalid of [{series:"wrong"},{unit:"decimal",value:5.02},{retrieved:"2027-01-02T00:00:00Z"}])
      expect(() => selectRate([{...sample,...invalid}],currency,friday,friday.session)).toThrow();
  }
  expect(() => selectRate(rows.slice(0,1),"USD",friday,"2026-12-31")).toThrow();
  expect(() => treasury("Date,10 Yr\n12/31/2026, ",friday.close)).toThrow();
});
it("caps transient retries, respects Retry-After and stops on bad input", async () => {
  const fail = vi.fn(async () => { throw new Transient("no close",2000); });
  const pause = vi.fn(async () => {});
  await expect(bounded(fail,9000,pause)).rejects.toThrow("no close");
  expect(fail).toHaveBeenCalledTimes(3);
  expect(pause.mock.calls).toEqual([[2000],[2000]]);
  const wait = vi.fn(async () => new Response(null,{ status:429, headers:{"Retry-After":"3600"} }));
  await expect(fetchTreasury(2026,wait)).rejects.toThrow("429");
  expect(wait).toHaveBeenCalledTimes(1);
  const malformed = vi.fn(async () => new Response("html"));
  await expect(fetchTreasury(2026,malformed)).rejects.toThrow("columns");
  expect(malformed).toHaveBeenCalledTimes(1);
});
