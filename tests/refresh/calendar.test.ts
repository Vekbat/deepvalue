import { expect, it } from "vitest";
import { freshness, isSession, scheduledTarget, sessions, target } from "@/data/reference/exchangeCalendar";

it("uses the Friday cutoff, even on a half-day or a Saturday retry", () => {
  const xmas = target("2026-12-25");
  expect(xmas).toMatchObject({session:"2026-12-24",close:"2026-12-24T18:00:00.000Z",cutoff:"2026-12-25T23:00:00.000Z"});
  expect(scheduledTarget(new Date("2026-12-26T14:17Z"))).toEqual(xmas);
  expect(scheduledTarget(new Date("2026-12-26T01:17Z"))).toEqual(xmas);
  expect(target("2027-01-01").session).toBe("2026-12-31");
  expect(target("2026-12-18").session).toBe("2026-12-18");
  expect(target("2026-07-03").cutoff).toBe("2026-07-03T22:00:00.000Z");
  expect(isSession("2025-01-09")).toBe(false);
  expect(sessions("2026-04-02","2026-04-06")).toEqual(["2026-04-02","2026-04-06"]);
  for (const invalid of ["2029-01-05","2026-02-30","2026-12-24"]) expect(() => target(invalid)).toThrow();
  expect(() => scheduledTarget(new Date("2026-12-18T22:59Z"))).toThrow();
});
it("becomes overdue at Saturday noon without redeployment", () => {
  expect(freshness("2026-12-11",new Date("2026-12-19T16:59Z")).status).toBe("current");
  expect(freshness("2026-12-11",new Date("2026-12-19T17:00Z")).status).toBe("overdue");
  expect(freshness("2026-12-24",new Date("2026-12-26T17:00Z")).status).toBe("current");
  expect(freshness("2026-12-24",new Date("2031-12-26T17:00Z")).status).toBe("unknown");
});

it("does not report the future rehearsal session as published before its close", () => {
  expect(freshness("2026-12-18",new Date("2026-12-18T20:59:59.999Z"))).toEqual({expected:"2026-12-11",status:"unknown"});
  expect(freshness("2026-12-18",new Date("2026-12-18T21:00:00Z"))).toEqual({expected:"2026-12-11",status:"current"});
});
