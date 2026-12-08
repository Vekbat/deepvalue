import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Valuation Toolkit",
  description:
    "DCF, trading comparables, precedent transactions and LBO on one set of financials. Educational tool, not investment advice.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
