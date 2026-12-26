import { z } from "zod";

export const MarketManifest = z.strictObject({
  schema: z.literal(1),
  id: z.string().regex(/^[a-f0-9]{64}$/),
  key: z.string().regex(/^[a-f0-9]{16}$/),
  date: z.iso.date(),
  treasury: z.iso.date(),
  membership: z.iso.date(),
  betaWeek: z.iso.date(),
  companies: z.number().int().positive(),
  outsidePeers: z.number().int().nonnegative(),
  reviewed: z.number().int().nonnegative(),
  local: z.number().int().nonnegative(),
  pointInTime: z.literal(false),
}).refine(m => m.local + m.reviewed === m.companies && m.treasury <= m.date && m.betaWeek <= m.date);
/** The status names at most this many carried issuers; CARRIED_LIST serves every one, with its reasons. */
export const CARRIED_LISTED = 10;
export const CARRIED_LIST = "/api/carried";
/** Every carried issuer (/api/carried): its date, first run, flag and reasons, in the words its page gives. */
export const CarriedList = z.strictObject({
  asOf: z.iso.date(),
  count: z.number().int().nonnegative(),
  issuers: z.array(z.strictObject({
    ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/), asOf: z.iso.date().nullable(), since: z.iso.date(),
    flag: z.string().min(1), reasons: z.array(z.string().min(1)).min(1),
  })),
}).refine(c => c.issuers.length === c.count);
export const MarketStatus = MarketManifest.safeExtend({
  expected: z.iso.date().nullable(),
  status: z.enum(["current", "overdue", "unknown"]),
  revision: z.string().regex(/^[a-f0-9]{40}$/).nullable(),
  /**
   * Members this release did not update (scripts/refresh/carried.ts): each shows its last good release's values, dated
   * `asOf`, or is withheld where it had none (`asOf` null). `since`: the run that first carried it. The release is
   * current; these companies are not. The status stays small (scripts/check/public.mjs holds it to 2 KB), so it names
   * the first CARRIED_LISTED; `count` gives them all and `list` (/api/carried) every one of them with its reasons.
   */
  carried: z.strictObject({
    count: z.number().int().nonnegative(),
    issuers: z.array(z.strictObject({
      ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/), asOf: z.iso.date().nullable(), since: z.iso.date(),
    })).max(CARRIED_LISTED),
    list: z.literal(CARRIED_LIST),
  }).refine(c => c.issuers.length === Math.min(c.count, CARRIED_LISTED)).optional(),
});

// Next inlines this public manifest at build time. A tab must keep its own
// version across deployments, even when the freshness endpoint has advanced.
export function builtManifest() {
  const json = process.env.NEXT_PUBLIC_MARKET_MANIFEST;
  return json ? MarketManifest.parse(JSON.parse(json)) : null;
}

/** What this build says about an index change its saved list does not reflect, or null (next.config.ts). */
export const builtIndexNote = () => process.env.NEXT_PUBLIC_INDEX_NOTE || null;

const mismatch = "The market snapshot has changed. Save your work and reload the page.";
export function guardSnapshot(request: Request) {
  const requested = new URL(request.url).searchParams.get("snapshot");
  if (requested !== null && requested !== builtManifest()?.id)
    return Response.json({ error: mismatch }, { status: 409, headers: { "Cache-Control": "no-store" } });
}
export function peerReply(peer: unknown) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  const manifest = builtManifest();
  if (manifest) headers.set("X-Market-Snapshot", manifest.id);
  return Response.json({ peer }, { headers });
}

/** Older releases do not know about the query parameter. Check both ends. */
export async function fetchPeer(path: string, id?: string, signal?: AbortSignal) {
  const query = id ? (path.includes("?") ? "&" : "?") + "snapshot=" + encodeURIComponent(id) : "";
  const response = await fetch(path + query, { signal });
  if (id && response.ok && response.headers.get("X-Market-Snapshot") !== id)
    return Response.json({ error: mismatch }, { status: 409 });
  return response;
}
