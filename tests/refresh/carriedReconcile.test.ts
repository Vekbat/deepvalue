// The reconciliation (scripts/refresh/reconcile.ts) runs in every stage and in CI. With SYY carried it must still pass:
// SYY's published row is the one its Dec 8 release published, and its own unpublished model, which the reconciliation
// audits, reads its own figures at this week's close. The peer file keeps those apart from the figures other companies
// see it at as a peer (peer-multiples.json `carried`). Review round 2: a tree carrying SYY failed CI and the stage, because
// the peer file held only the carried figures and SYY's own model read Dec 8 diluted shares beside this week's close.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { CarriedStore } from "@/data/universe/carried";
import type { FilingHold, FilingRegister } from "@/data/universe/filingHolds";
import { peerMultiples, savedMultiples, seededPeers } from "@/data/reference/peerMultiples";
import { buildSnapshot } from "@/terminal/data";
import { reconcile } from "../../scripts/refresh/reconcile";
import { operatingPeer, peerSnapshots } from "../../scripts/universe/peer-multiples";
import { carriedSyy, DEC8, RELEASE } from "../helpers/carriedFixture";

vi.mock("server-only", () => ({}));
// The saved register, store and peer file stand in for the committed ones; filled below, before anything reads them.
const FIXTURE = vi.hoisted(() => ({
  register: { schema: 1, asOf: "", issuers: [] as unknown[], releases: [] as unknown[] },
  store: { schema: 1, asOf: "", issuers: {} } as unknown as CarriedStore,
  peers: {} as { companies: Record<string, unknown>; carried?: Record<string, unknown> },
}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: FIXTURE.register }));
// The committed file, read before the module that dates the saved multiples evaluates; SYY's carried entry is added below.
vi.mock("@/data/reference/peer-multiples.json", async () => {
  const { readFileSync } = await import("node:fs");
  Object.assign(FIXTURE.peers, JSON.parse(readFileSync("src/data/reference/peer-multiples.json", "utf8")));
  return { default: FIXTURE.peers };
});
vi.mock("@/data/universe/carried", async (original) => {
  const actual = await original<typeof import("@/data/universe/carried")>();
  return {
    ...actual, loadCarried: async () => FIXTURE.store,
    carriedRow: (hold: FilingHold | null | undefined, store?: CarriedStore) => actual.carriedRow(hold, store ?? FIXTURE.store),
    carriedCompany: (hold: FilingHold | null | undefined, from?: CarriedStore) => actual.carriedCompany(hold, from ?? FIXTURE.store),
    carriedRiskFree: (hold: FilingHold | null | undefined, from?: CarriedStore) => actual.carriedRiskFree(hold, from ?? FIXTURE.store),
    carriedIssuer: (ticker: string, register?: FilingRegister, store?: CarriedStore) => actual.carriedIssuer(ticker, register, store ?? FIXTURE.store),
  };
});

const fixture = carriedSyy();
Object.assign(FIXTURE.register, fixture.register);
Object.assign(FIXTURE.store, fixture.store);
const committed = JSON.parse(readFileSync("src/data/reference/peer-multiples.json", "utf8"));
let carriedPeer: Record<string, unknown>;

beforeAll(async () => {
  // SYY as a peer, exactly as peer-multiples.ts writes it from the stored Dec 8 company file.
  const read = await peerSnapshots(fixture.register, fixture.store)("SYY.json");
  carriedPeer = operatingPeer(read.snapshot, read.carried) as unknown as Record<string, unknown>;
  Object.assign(FIXTURE.peers, carriedFile());
});
/** The committed peer file with SYY carried beside whatever the committed release carries itself. */
const carriedFile = () => ({ ...committed, carried: { ...committed.carried, SYY: carriedPeer } });

describe("the reconciliation with SYY carried from Dec 8", () => {
  it("passes: SYY publishes its Dec 8 row, its own model is audited at this week's close, and its peers see it at Dec 8", { timeout: 300_000 }, async () => {
    expect([savedMultiples("SYY")?.priceAsOf, savedMultiples("SYY")?.carriedAsOf]).toEqual([RELEASE, undefined]);
    expect([peerMultiples("SYY")?.price, peerMultiples("SYY")?.priceAsOf, peerMultiples("SYY")?.carriedAsOf]).toEqual([82.57, DEC8, DEC8]);
    expect(seededPeers(["SYY"]).SYY).toMatchObject({ price: 82.57, priceAsOf: DEC8, carriedAsOf: DEC8 });
    const screen = await buildSnapshot();
    expect(screen.rows.find(r => r.ticker === "SYY")).toMatchObject({ price: 82.57, carriedAsOf: DEC8, state: "review" });
    const report = await reconcile(screen);
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it("rejects a peer file whose own SYY figures are the carried ones (the round-2 layout)", { timeout: 300_000 }, async () => {
    // SYY's carried figures in its own place, and no carried entry for it (the committed release's other carries stay).
    const { carried: _carried, ...rest } = committed;
    const { SYY: _syy, ...others } = (_carried ?? {}) as Record<string, unknown>;
    void _syy;
    for (const key of Object.keys(FIXTURE.peers)) delete (FIXTURE.peers as Record<string, unknown>)[key];
    Object.assign(FIXTURE.peers, { ...rest, companies: { ...committed.companies, SYY: carriedPeer }, ...(Object.keys(others).length ? { carried: others } : {}) });
    try {
      const report = await reconcile(await buildSnapshot());
      expect(report.ok).toBe(false);
      expect(report.issues.filter(i => i.ticker === "SYY").map(i => i.gate)).toEqual(expect.arrayContaining(["shares", "enterprise"]));
    } finally {
      for (const key of Object.keys(FIXTURE.peers)) delete (FIXTURE.peers as Record<string, unknown>)[key];
      Object.assign(FIXTURE.peers, carriedFile());
    }
  });
});
