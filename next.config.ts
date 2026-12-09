import type { NextConfig } from "next";

/** Sent with every page: no sniffing, no framing by other sites, and no referrer beyond the origin. */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // The saved company snapshots are read from disk at request time (src/data/providers/demo.ts), so every server
  // function carries the folder; they are not imported, which would compile them into the bundle as well.
  outputFileTracingIncludes: {
    "/*": ["src/data/demo/*.json"],
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
