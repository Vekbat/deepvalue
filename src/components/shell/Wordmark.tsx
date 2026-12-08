/**
 * DeepValue's mark: a plumb line dropped through the lines of a statement to the weight beneath,
 * the value sounded under the price. The rules fade with depth; the weight is the one accent.
 */
export function Mark({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <rect x="3.6" y="5.6" width="16.8" height="1.6" fill="currentColor" />
      <rect x="3.6" y="9.3" width="16.8" height="1.6" fill="currentColor" opacity="0.7" />
      <rect x="3.6" y="13" width="16.8" height="1.6" fill="currentColor" opacity="0.42" />
      <rect x="11.2" y="3" width="1.6" height="12.6" fill="currentColor" />
      <path d="M12 21.8 8.9 17.3 12 14.6 15.1 17.3Z" className="fill-shell-mark" />
    </svg>
  );
}

/** The name as the rail sets it: the mark, then DeepValue. */
export function Wordmark() {
  return (
    <span className="-ml-0.5 flex items-center gap-2 text-lead font-semibold tracking-tight">
      <Mark />
      DeepValue
    </span>
  );
}
