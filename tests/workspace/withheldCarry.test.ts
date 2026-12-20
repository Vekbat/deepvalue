// Review round 2, blocker 6: "a carry without a prior good snapshot is withheld with no fresh quote mixed in". SYY carried
// for its SEC identity when the published release had already withheld it (its own failed check, at its Dec 8 values),
// so there are no good values to carry (`from: null`). On a81ec276 its Terminal row, company API, peer API, Excel API and
// company page all gave this week's close ($78.15) beside the withheld valuation. Now none gives a close, and the checks CI and
// the public receipt run reject one that does.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { PRICED, type FilingHold, type FilingRegister } from "@/data/universe/filingHolds";
import type { CarriedStore } from "@/data/universe/carried";
import { loadCompany } from "@/workspace/load";
import { buildSnapshot } from "@/terminal/data";
import { resolveRequests } from "@/terminal/requests";
import { GET as companyApi } from "@/app/api/company/[ticker]/route";
import { GET as peerApi } from "@/app/api/peer/[ticker]/route";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import { committedCarries, DEC8, DEC8_ROW, RELEASE, SYY_IDENTITY } from "../helpers/carriedFixture";

vi.mock("server-only", () => ({}));
const FIXTURE = vi.hoisted(() => ({
  register: { schema: 1, asOf: "", issuers: [] as unknown[], releases: [] as unknown[] },
  store: { schema: 1, asOf: "", issuers: {} } as unknown as CarriedStore,
}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: FIXTURE.register }));
vi.mock("@/data/universe/carried", async (original) => {
  const actual = await original<typeof import("@/data/universe/carried")>();
  return { ...actual, loadCarried: async () => FIXTURE.store };
});

const committed = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8"));
Object.assign(FIXTURE.register, committed, { issuers: [...committed.issuers.filter((i: { ticker: string }) => i.ticker !== "SYY"), {
  ticker: "SYY", held: { asOf: DEC8, price: DEC8_ROW.price, value: DEC8_ROW.value, method: DEC8_ROW.method, gap: DEC8_ROW.gap }, events: [],
  checks: [{ kind: "sign", subject: "value", since: RELEASE }],
  carry: { since: RELEASE, reasons: [SYY_IDENTITY], from: null, observed: DEC8 },
}].sort((a, b) => a.ticker.localeCompare(b.ticker)) });
// SYY has no values to keep; any other issuer the committed release carries keeps the ones the committed store holds.
Object.assign(FIXTURE.store, { schema: 1, asOf: RELEASE, issuers: committedCarries(["SYY"]) });
const register = FIXTURE.register as unknown as FilingRegister;
const saved = JSON.parse(readFileSync("src/data/demo/SYY.json", "utf8"));
const require = createRequire(import.meta.url);
const { checkHeld } = require("../../scripts/check/journeySubjects.cjs") as { checkHeld: (r: unknown, rows: unknown[], date: string, store?: unknown) => string[] };
const api = (path: string) => new Request("http://localhost/api/" + path);
const params = (ticker: string) => ({ params: Promise.resolve({ ticker }) });

describe("SYY carried with no good values to keep", async () => {
  const parsed = PendingFilings.safeParse(register);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
  // This week's close ($78.15 on Dec 11, when the review ran), which no surface may give.
  expect(saved.quote.asOf).toBe(RELEASE);
  expect(saved.quote.price).toBeGreaterThan(0);
  const rows = (await buildSnapshot()).rows;
  const row = rows.find(r => r.ticker === "SYY")! as unknown as Record<string, unknown>;

  it("is withheld in the Terminal with no close and no figure resting on one", () => {
    expect(row.state).toBe("review");
    expect(String(row.note)).toMatch(/^Valuation withheld\. Not updated this week\. /);
    for (const field of PRICED) if (field in row) expect(row[field], field).toBeNull();
    expect(row.revenue).not.toBeNull();
    expect(checkHeld(register, rows, RELEASE, FIXTURE.store)).toEqual([]);
    // The check CI and the receipt run rejects this week's close in the row, as a81ec276 published it.
    expect(checkHeld(register, rows.map(r => r.ticker === "SYY" ? { ...r, price: saved.quote.price } : r), RELEASE, FIXTURE.store))
      .toContain("SYY: price published without values to carry");
  });

  it("gives no close from the company, peer and Excel APIs or the company page", async () => {
    const company = await (await companyApi(api("company/SYY"), params("SYY"))).json();
    expect(company.quote).toBeNull();
    expect(company.carried.asOf).toBeNull();
    expect(company.carried.note).toBe(row.note);
    const { peer } = await (await peerApi(api("peer/SYY"), params("SYY"))).json();
    expect([peer.price, peer.priceAsOf]).toEqual([null, null]);
    const [price] = await resolveRequests(await buildSnapshot(), [{ ticker: "SYY", metric: "PRICE", period: "CLOSE" }]);
    expect(price).toEqual({ error: "Field unavailable for this issuer" });
    const loaded = await loadCompany("SYY", resolveDataSources({ DATA_MODE: "demo" }));
    if (!loaded.ok) throw new Error("SYY did not open");
    expect(loaded.data.quote).toBeNull();
    expect((loaded.data as { lens?: { filingHold?: FilingHold } }).lens?.filingHold?.carry?.from).toBeNull();
  }, 30_000); // Renders the company page and calls three APIs; CI runners exceeded the 5 s default.
});
