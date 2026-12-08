/**
 * The exhibits further down a long view, as links: a way to jump to the
 * sensitivities or the debt schedule without scrolling past everything above.
 */
export function PageIndex({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" className="-mt-4 mb-6 flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <span className="text-ink-2">On this page:</span>
      {items.map((item) => (
        <a key={item.id} href={`#${item.id}`} className="text-claret underline decoration-claret/40 hover:decoration-claret">
          {item.label}
        </a>
      ))}
    </nav>
  );
}
