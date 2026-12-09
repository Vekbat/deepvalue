import Link from "next/link";
import type { ReactNode } from "react";
import { CompanySearch, LegalLinks, ThemeToggle, UploadLink } from "@/components/shell/Rail";
import { Wordmark } from "@/components/shell/Wordmark";

/**
 * A page outside the workspace (not found, privacy, terms): the rail as it is everywhere else,
 * with the name, the search, and at its foot the theme, the disclaimer and the legal links.
 */
export function PlainPage({ children, searchFirst = false, uploadCurrent = false }: { children: ReactNode; searchFirst?: boolean; uploadCurrent?: boolean }) {
  return (
    <div className="grid min-h-dvh grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1 max-[47.5rem]:content-start">
      <nav aria-label="DeepValue" className="on-shell flex flex-col bg-shell text-shell-ink border-r border-shell-rule max-[47.5rem]:border-r-0 max-[47.5rem]:border-b">
        <div className="flex h-16 shrink-0 items-center px-4 max-[47.5rem]:h-12">
          <Link href="/" aria-label="DeepValue, the first page">
            <Wordmark />
          </Link>
        </div>
        <div className="px-3 pb-4 max-[47.5rem]:pb-3">
          <CompanySearch autoFocus={searchFirst} />
          <UploadLink current={uploadCurrent} />
        </div>
        <div className="mt-auto space-y-3 border-t border-shell-rule px-3 py-3 max-[47.5rem]:hidden">
          <ThemeToggle />
          <p className="px-2 text-note leading-snug text-shell-ink-2">Educational tool. Not investment advice.</p>
          <LegalLinks />
        </div>
      </nav>
      <div className="min-w-0">
        <main className="px-6 pt-6 pb-12 max-[47.5rem]:px-4 max-[47.5rem]:pt-4">{children}</main>
        {/* On a phone the rail's foot moves to the page foot, so the disclaimer is never out of sight. */}
        <footer className="on-shell hidden bg-shell px-3 py-4 text-shell-ink max-[47.5rem]:block">
          <ThemeToggle />
          <p className="mt-2 px-2 text-note leading-snug text-shell-ink-2">Educational tool. Not investment advice.</p>
          <LegalLinks className="mt-2 px-2 text-shell-ink-2" />
        </footer>
      </div>
    </div>
  );
}

/** A heading and paragraphs for the legal pages, set for reading rather than for the dense workspace scale. */
export function LegalSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="mt-8 max-w-[68ch] border-t border-ink pt-3">
      <h2 className="mb-2 font-semibold">{heading}</h2>
      <div className="space-y-3 text-lead leading-relaxed text-ink-2">{children}</div>
    </section>
  );
}

export function DraftNotice({ updated }: { updated: string }) {
  return (
    <p className="mt-3 max-w-[68ch] border border-rule bg-panel px-3 py-2 text-ui text-ink-2">
      <strong className="font-semibold text-ink">Draft.</strong> Written by the project, not reviewed by a lawyer, and not legal
      advice. Last changed {updated}.
    </p>
  );
}
