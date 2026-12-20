// Review round 2, finding 8: the identity evidence was not replayed. A probe report naming SYY "missing", beside the real
// digest of a directory that lists SYY under its pinned CIK, passed every check on a81ec276, and would have carried SYY.
// The SEC step now keeps the bytes it compared (the directory, whose SHA-256 the report records, and each successor's
// submissions page), and the stage and the proposal verifier recompute the classification from them.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import baseline from "../../scripts/refresh/issuer-baseline.json";
import {
  classifyDirectory, IdentityEvidence, probeSec, probeSuccessors, replayIdentities, SecProbeReport, successorFiling,
} from "../../scripts/refresh/secProbe";

const rows = baseline.map(r => ({ ...r, title: "Example issuer" }));
const directory = (list = rows) => Buffer.from(JSON.stringify({ ...list }));
const response = (bytes: Uint8Array) => new Response(Buffer.from(bytes).toString("utf8"), { headers: { "content-type": "application/json" } });
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** The directory as the SEC listed it on Dec 18 2026: SYY under Sysco Holdings Corp (CIK 2134688). */
const moved = directory(rows.map(r => r.ticker === "SYY" ? { ...r, cik_str: 2134688, title: "Sysco Holdings Corp" } : r));
const successor = Buffer.from(JSON.stringify({ name: "Sysco Holdings Corp", filings: { recent: {
  form: ["8-K", "8-K12B"], accessionNumber: ["0001104659-26-137700", "0001104659-26-137625"], filingDate: ["2026-12-17", "2026-12-16"] } } }));
const SYY = { ticker: "SYY", cik: "0000096021", listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }],
  filing: { form: "8-K12B", accession: "0001104659-26-137625", filed: "2026-12-16" } };
const report = (bytes: Uint8Array, identities: unknown[]) => SecProbeReport.parse({
  schema: 1, success: true, invalid: false, retryable: false, retrieved: "2026-12-18T22:00:00.000Z", digest: sha(bytes),
  expected: baseline.length, matched: baseline.length - identities.length, blockers: identities.map(i => (i as { ticker: string }).ticker),
  ...(identities.length ? { identities } : {}), error: null,
});

beforeEach(() => {
  for (const name of ["CI", "GITHUB_ACTIONS", "GITHUB_REF", "GITHUB_REPOSITORY", "GITHUB_EVENT_NAME"]) vi.stubEnv(name, undefined);
  vi.stubEnv("MODE", "dry-run");
  vi.stubEnv("SEC_CONTACT_EMAIL", "fixture@example.invalid");
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("the identity classification, replayed from the bytes it read", () => {
  it("rejects a report that names SYY missing beside a directory that lists it under its pinned CIK (it passed on a81ec276)", () => {
    const confirmed = directory();
    expect(classifyDirectory(confirmed).blockers).toEqual([]);
    const forged = report(confirmed, [{ ticker: "SYY", cik: "0000096021", listed: [], filing: null }]);
    expect(() => replayIdentities(forged, { directory: b64(confirmed), successors: {} })).toThrow("SEC identity classification differs from the directory");
    // The same claim against another directory's bytes fails the digest instead.
    expect(() => replayIdentities(forged, { directory: b64(moved), successors: {} })).toThrow("SEC directory differs from the report's digest");
  });

  it("accepts what the probe found on Dec 18, filing included, and rejects any change to it", async () => {
    let kept: Uint8Array | undefined;
    const probed = await probeSec(vi.fn(async () => response(moved)), undefined, bytes => { kept = bytes; });
    const pages: Record<string, string> = {};
    const identities = await probeSuccessors(probed.identities!, vi.fn(async () => response(successor)), (cik, bytes) => { pages[cik] = b64(bytes); });
    expect(identities).toEqual([SYY]);
    expect(Buffer.from(kept!).equals(moved)).toBe(true);
    const evidence = IdentityEvidence.parse({ directory: b64(kept!), successors: pages });
    const sec = SecProbeReport.parse({ ...probed, identities });
    expect(() => replayIdentities(sec, evidence)).not.toThrow();
    expect(successorFiling(successor)).toEqual(SYY.filing);

    const claims = (identity: object) => SecProbeReport.parse({ ...sec, identities: [{ ...SYY, ...identity }] });
    expect(() => replayIdentities(claims({ filing: { ...SYY.filing, filed: "2026-12-01" } }), evidence)).toThrow(/classification differs/);
    expect(() => replayIdentities(claims({ listed: [{ cik: "0002134688", title: null }] }), evidence)).toThrow(/classification differs/);
    expect(() => replayIdentities(sec, { ...evidence, successors: {} })).toThrow(/classification differs/);
    expect(() => replayIdentities(sec, { ...evidence, successors: { ...pages, "0000000001": pages["0002134688"] } })).toThrow(/keeps a page no identity names/);
    // A directory that confirms every symbol replays to no identity at all.
    const quiet = directory();
    expect(() => replayIdentities(report(quiet, []), { directory: b64(quiet), successors: {} })).not.toThrow();
  });
});
