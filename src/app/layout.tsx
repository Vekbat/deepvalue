import type { Metadata } from "next";
import "./globals.css";

// Vercel sets the production host; share images need an absolute address to resolve against.
const siteHost = process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://127.0.0.1:3100");

export const metadata: Metadata = {
  metadataBase: new URL(siteHost),
  title: "Valuation Toolkit",
  description:
    "DCF, trading comparables, precedent transactions and LBO on one set of financials, with every number traced to its source. Educational tool, not investment advice.",
};

/**
 * Sets the theme before the first paint, so the page never flashes the wrong
 * one. A saved choice wins; otherwise the system setting is followed.
 */
const themeScript = `(function(){try{var q=new URLSearchParams(location.search).get("theme"),t=q==="light"||q==="dark"?q:localStorage.getItem("theme");if(t!=="light"&&t!=="dark"){t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="light"}})()`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
