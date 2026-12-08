import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { limitsFor, resetAllowances, takeAllowance, visitorOf } = await import("@/ai/allowance");

const HOSTED = { VERCEL: "1" };
const NOON = new Date("2026-12-08T12:00:00Z");

describe("the daily allowance for Claude on a public copy", () => {
  afterEach(() => resetAllowances());

  it("is off on a local copy and on on a deployment, unless set otherwise", () => {
    expect(limitsFor("report", {})).toBeNull();
    expect(limitsFor("report", HOSTED)).toEqual({ perVisitor: 3, perDay: 30 });
    expect(limitsFor("report", { ...HOSTED, AI_LIMITS: "off" })).toBeNull();
    expect(limitsFor("other", { AI_LIMITS: "on", AI_CALLS_PER_VISITOR: "5" })).toEqual({ perVisitor: 5, perDay: 200 });
    expect(limitsFor("report", { ...HOSTED, AI_REPORTS_PER_DAY: "not a number" })?.perDay).toBe(30);
  });

  it("lets each visitor have their share, then says why not", () => {
    for (let i = 0; i < 3; i++) expect(takeAllowance("report", "a", HOSTED, NOON).ok).toBe(true);
    const refused = takeAllowance("report", "a", HOSTED, NOON);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.message).toContain("3 reports read a day");
    expect(takeAllowance("report", "b", HOSTED, NOON).ok).toBe(true);
    // Memos are counted apart from reports.
    expect(takeAllowance("other", "a", HOSTED, NOON).ok).toBe(true);
  });

  it("stops the whole copy at its daily total, and starts again the next day", () => {
    const env = { ...HOSTED, AI_REPORTS_PER_DAY: "2" };
    expect(takeAllowance("report", "a", env, NOON).ok).toBe(true);
    expect(takeAllowance("report", "b", env, NOON).ok).toBe(true);
    const refused = takeAllowance("report", "c", env, NOON);
    expect(!refused.ok && refused.message).toContain("today's allowance of 2");
    expect(takeAllowance("report", "c", env, new Date("2026-12-09T00:00:01Z")).ok).toBe(true);
  });

  it("does not count anything on a copy with no limits", () => {
    for (let i = 0; i < 50; i++) expect(takeAllowance("report", "a", {}, NOON).ok).toBe(true);
  });

  it("knows a visitor by the address the host saw", () => {
    expect(visitorOf(new Request("http://x", { headers: { "x-real-ip": "203.0.113.5" } }))).toBe("203.0.113.5");
    expect(visitorOf(new Request("http://x", { headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.1" } }))).toBe("198.51.100.7");
    expect(visitorOf(new Request("http://x"))).toBe("unknown");
  });
});
