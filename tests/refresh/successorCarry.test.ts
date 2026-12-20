// The reviewed pin and membership change together in this fixture only.
import { expect, it, vi } from "vitest";
import { nextRegister, PendingFilings } from "../../scripts/refresh/pendingFilings";
import { inspectActivity, resumedWindows, windowComplete } from "../../scripts/refresh/secActivity";

vi.mock("../../scripts/refresh/issuer-baseline.json", async original => {
  const { default: rows } = await original<{ default: typeof import("../../scripts/refresh/issuer-baseline.json") }>();
  return { default: rows.map(r => r.ticker === "SYY" ? { ...r, cik_str: 2134688 } : r) };
});
vi.mock("@/data/universe/manifest.json", async original => {
  const { default: file } = await original<{ default: typeof import("@/data/universe/manifest.json") }>();
  return { default: { ...file, entries: file.entries.map(r => r.ticker === "SYY" ? { ...r, cik: "0002134688" } : r) } };
});

const reason = { kind: "identity", symbol: "SYY", cik: "0000096021", listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }], filing: null };
const prior = { schema: 1, asOf: "2026-12-18", releases: [], issuers: [{ ticker: "SYY", events: [],
  held: { asOf: "2026-12-11", price: 78.15, value: null, method: null, gap: null },
  carry: { observed: "2026-12-11", since: "2026-12-18", reasons: [reason],
    from: { asOf: "2026-12-11", snapshot: "a".repeat(64), row: "b".repeat(64) } } }] };

it("reads the prior register after the reviewed change and ends the resolved carry", () => {
  const parsed = PendingFilings.parse(prior);
  expect(nextRegister("2026-12-24", { pending: [], releases: [], statements: {} }, parsed,
    { date: prior.asOf, rows: [] }).issuers).toEqual([]);
  const forged = structuredClone(prior);
  forged.issuers[0].carry.reasons[0].listed[0].cik = "0000320193";
  expect(() => PendingFilings.parse(forged)).toThrow(/another issuer/);
});

it("resumes the reviewed successor's window from the last observation, unless still skipped", async () => {
  expect(resumedWindows(prior)).toEqual([{ cik: "0002134688", symbol: "SYY", previous: "2026-12-11" }]);
  expect(resumedWindows(prior, new Set(["0002134688"]))).toEqual([]);
  const { default: pins } = await import("../../scripts/refresh/issuer-baseline.json");
  const periods = new Map(pins.map(row => [String(row.cik_str).padStart(10, "0"), "2026-06-28"]));
  const page = async (cik: string) => {
    const successor = cik === "0002134688";
    const day = successor ? "2026-12-16" : "2026-12-01";
    return Buffer.from(JSON.stringify({ cik, name: "fixture", filings: { files: [], recent: {
      form: [successor ? "8-K" : "4", "4"], filingDate: [day, "2026-11-01"],
      acceptanceDateTime: [day + "T20:00:00.000Z", "2026-11-01T20:00:00.000Z"], reportDate: [day, "2026-10-31"],
      accessionNumber: [cik + "-26-000002", cik + "-26-000001"], items: [successor ? "2.01" : "", ""],
    } } }));
  };
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") });
  try {
    const activity = await inspectActivity(prior.asOf, "2026-12-24", page, undefined, periods, new Set(), new Set(), resumedWindows(prior));
    expect(windowComplete(activity)).toBe(true);
    expect(activity.changes.find(c => c.symbol === "SYY")?.queue[0]).toMatchObject({ cik: "0002134688", filed: "2026-12-16" });
  } finally {
    vi.useRealTimers();
  }
}, 60_000);
