import type { NextConfig } from "next";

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
const READS_SNAPSHOTS = ["/company/[ticker]", "/api/company/[ticker]", "/api/peer/[ticker]", "/api/peers", "/api/search"];

/**
 * The home page reads only its example companies' snapshots. Next matches these keys as substrings of each route, so a
 * key of "/" is every route's: it carries these five files and nothing more, rather than the folder.
 */
const HOME_SNAPSHOTS = ["HCA", "AAPL", "KO", "CAT", "COST"].map((ticker) => `src/data/demo/${ticker}.json`);

const nextConfig: NextConfig = {
  // The saved company snapshots are read from disk at request time (src/data/providers/demo.ts), so the functions
  // that read them carry the folder; they are not imported, which would compile them into the bundle as well.
  // The AI, upload and text pages do not read them and do not carry its 60 MB.
  outputFileTracingIncludes: {
    ...Object.fromEntries(READS_SNAPSHOTS.map((route) => [route, ["src/data/demo/*.json"]])),
    "/": HOME_SNAPSHOTS,
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
