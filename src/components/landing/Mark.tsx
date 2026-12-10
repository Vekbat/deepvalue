import { MARK_BOX, MARKS } from "./marks";

/**
 * A company's mark in the page's ink, where Simple Icons carries one, or its name set in type where it does not, so
 * every cell reads the same way. Marks identify the companies only.
 */
export function CompanyMark({ ticker, name, className = "h-6" }: { ticker: string; name: string; className?: string }) {
  const path = MARKS[ticker];
  if (path) {
    return (
      <svg viewBox={MARK_BOX[ticker] ?? "0 0 24 24"} role="img" aria-label={name} className={`${className} w-auto max-w-[5.5rem] shrink-0 fill-current`}>
        <path d={path} />
      </svg>
    );
  }
  return <span className="landing-wordmark truncate">{name}</span>;
}

/** A flag, self-hosted from flag-icons (MIT). Decorative beside a country or currency named in text. */
export function Flag({ code, className = "h-3" }: { code: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a 4 × 3 SVG drawn at text size needs no optimisation
    <img src={`/flags/${code.toLowerCase()}.svg`} alt="" width={16} height={12} loading="lazy" className={`${className} aspect-[4/3] w-auto shrink-0 rounded-[1px] shadow-[0_0_0_0.5px_var(--color-rule-strong)]`} />
  );
}
