import Link from "next/link";
import { FeaturedCompanies } from "@/components/shell/FeaturedCompanies";
import { PlainPage } from "@/components/shell/PlainPage";

/** A link that leads nowhere lands here: the search, the featured companies and the way to the rest, in the app's own shell. */
export default function NotFound() {
  return (
    <PlainPage searchFirst>
      <h1 className="text-title leading-tight font-semibold text-balance">There is no page at this address</h1>
      <p className="mt-2 max-w-[60ch] text-lead text-ink-2">
        The link may be old, or a company&apos;s address may have a typo in its ticker. Search for the company, open one of the featured
        ones below, or go back to <Link href="/" className="text-claret underline hover:no-underline">the first page</Link>.
      </p>
      <FeaturedCompanies />
    </PlainPage>
  );
}
