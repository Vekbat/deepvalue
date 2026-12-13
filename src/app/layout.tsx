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

// Resolve the same preference on every route before first paint. A theme URL previews
// a palette without writing it to the browser. Otherwise follow the OS until a choice is made.
const themeScript = `(() => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  const valid = value => value === "light" || value === "dark";
  function apply(value) {
    if (valid(value)) delete root.dataset.autoTheme;
    else root.dataset.autoTheme = "";
    root.dataset.theme = valid(value) ? value : media.matches ? "dark" : "light";
  }
  function restore() {
    const preview = new URLSearchParams(location.search).get("theme");
    if (valid(preview)) return apply(preview);
    try { apply(localStorage.getItem("theme")); }
    catch { if (!root.dataset.theme) apply(null); }
  }
  restore();
  media.addEventListener("change", () => {
    if (root.hasAttribute("data-auto-theme")) apply(null);
  });
  window.addEventListener("storage", event => {
    if (event.key === "theme" || event.key === null) restore();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) restore();
  });

  // Match the phone browser bar to the shell even when a toggle changes the page in place.
  const bar = document.createElement("meta");
  bar.name = "theme-color";
  const sync = () => { bar.content = root.dataset.theme === "dark" ? "#101315" : "#f9efe1"; };
  sync();
  document.head.appendChild(bar);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
})();`;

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
