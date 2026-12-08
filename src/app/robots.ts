import type { MetadataRoute } from "next";

/** Every page may be indexed; the API routes are for the app itself. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" } };
}
