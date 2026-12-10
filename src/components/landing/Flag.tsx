/** A flag, self-hosted from flag-icons (MIT). Decorative beside a country or currency named in text. */
export function Flag({ code, className = "h-3" }: { code: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a 4 × 3 SVG drawn at text size needs no optimisation
    <img src={`/flags/${code.toLowerCase()}.svg`} alt="" width={16} height={12} loading="lazy" className={`${className} aspect-[4/3] w-auto shrink-0 rounded-[1px] shadow-[0_0_0_0.5px_var(--color-rule-strong)]`} />
  );
}
