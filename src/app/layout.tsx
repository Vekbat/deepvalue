import type { Metadata } from "next";
import "./globals.css";
import "./markets.css";

// Vercel sets the production host; share images need an absolute address to resolve against.
const siteHost = process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://127.0.0.1:3100");

export const metadata: Metadata = {
  metadataBase: new URL(siteHost),
  title: "DeepValue",
  description:
    "DCF, trading comparables, precedent transactions and LBO on one set of financials, with every number traced to its source. Educational tool, not investment advice.",
};

// The shell colour of each theme as hex (globals.css `--shell`), for the browser's own bar on a phone.
const SHELL_HEX = { light: "#f9efe1", dark: "#101315" };

/**
 * Sets the theme before the first paint, so the page never flashes the wrong
 * one. A saved choice wins; otherwise the map opens dark and the model opens light. It also
 * keeps the browser's bar (theme-color) in the shell's colour as the theme changes.
 */
const themeScript = `(function(){try{var q=new URLSearchParams(location.search).get("theme"),t=q==="light"||q==="dark"?q:localStorage.getItem("theme");if(t!=="light"&&t!=="dark"){document.documentElement.dataset.autoTheme="";t=location.pathname==="/"?"dark":"light"}document.documentElement.dataset.theme=t;var m=document.createElement("meta");m.name="theme-color";document.head.appendChild(m);var s=function(){m.content=document.documentElement.dataset.theme==="dark"?"${SHELL_HEX.dark}":"${SHELL_HEX.light}"};s();new MutationObserver(s).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]})}catch(e){document.documentElement.dataset.theme="light"}})()`;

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
