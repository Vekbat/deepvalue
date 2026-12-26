import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { MarketManifest } from "./src/data/marketStatus";
import { indexNote } from "./src/data/universe/indexChange";

// Only the strict public subset may enter a browser bundle. The generated
// manifest is optional during development before the first production build.
const marketPath = ".generated/market.json";
const market = existsSync(marketPath)
  ? JSON.stringify(MarketManifest.parse(JSON.parse(readFileSync(marketPath, "utf8"))))
  : "";

/** The index changed since the saved list was last it (src/data/universe/indexChange.ts), in words, or "". */
const indexChanged = indexNote(JSON.parse(readFileSync("src/data/universe/companies.json", "utf8"))) ?? "";

/** Sent with every page: no sniffing, no framing by other sites, and no referrer beyond the origin. */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // HTTPS only, for two years, once a browser has seen the site over it.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

/** The pages and routes that read any saved company snapshot: only these carry the folder. */
const READS_SNAPSHOTS = ["/api/terminal", "/api/terminal/attribution", "/company/[ticker]", "/api/company/[ticker]", "/api/peer/[ticker]", "/api/peers", "/api/search"];

/*
 * The first page is drawn once at build time from every saved snapshot, so it needs none of them when it is served
 * and has no key here. Next matches these keys as substrings of each route's name, so a key of "/" would load every
 * route, the AI and upload ones too, with the files listed under it.
 */

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_MARKET_MANIFEST: market, NEXT_PUBLIC_INDEX_NOTE: indexChanged },
  // The saved company snapshots are read from disk at request time (src/data/providers/demo.ts), so the functions
  // that read them carry the folder; they are not imported, which would compile them into the bundle as well.
  // The AI, upload and text routes do not read them and do not carry its 60 MB.
  outputFileTracingIncludes: {
    "/research/[ticker]": ["src/ai/saved/research-2026-12-08.jsonl"],
    "/api/market-status": [".generated/market.json"],
    ...Object.fromEntries(READS_SNAPSHOTS.map((route) => [
      route,
      route.startsWith("/api/terminal")
        ? [".generated/terminal.json", "src/data/demo/*.json", "src/data/reference/*.json", "src/data/universe/*.json",
           "src/data/sector/text/*.json", "src/data/precedents/*.json", "src/data/precedents/kinds/*.json"]
        // A carried issuer opens on its last good release's company file (src/data/universe/carried.ts), read at request time.
        : route === "/company/[ticker]" ? ["src/data/demo/*.json", "src/data/universe/carried.json", "src/ai/saved/memos-2026-12-11.json", "src/ai/saved/memos-rewritten.json", "src/data/memo-basis-2026-12-11.json"]
        : ["src/data/demo/*.json", "src/data/universe/carried.json"],
    ])),
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Saved company logos change only when `npm run logos:fetch` is run again, so browsers keep them a week.
      { source: "/logos/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }] },
    ];
  },
};

export default nextConfig;
