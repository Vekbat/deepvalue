"use client";

import type { CSSProperties } from "react";
import saved from "@/data/reference/logos.json";

/**
 * Company logos are saved in public/logos from Logo.dev (`npm run logos:fetch`) and served by the site itself, so a
 * visit makes no request to Logo.dev and meets none of its rate limits. A company with no saved logo shows its initial.
 */
const SAVED = new Set<string>(saved.tickers);

/** One address per company whatever the size it is drawn at: a 64px WebP, which covers the largest tile (28px) on a dense screen. */
export function logoUrl(ticker: string): string | null {
  const key = ticker.toUpperCase();
  return SAVED.has(key) ? `/logos/${encodeURIComponent(key)}.webp` : null;
}

const failed = (image: HTMLImageElement): void => {
  image.parentElement?.setAttribute("data-failed", "");
};

/**
 * A company's logo on a small square tile, beside its name. Decorative: the name is always in words next to it, so
 * the image carries no text of its own. The tile is white in both themes, as logos are drawn for a white ground.
 */
export function CompanyLogo({ ticker, name, className = "size-5", style }: { ticker: string; name: string; className?: string; style?: CSSProperties }) {
  const src = logoUrl(ticker);
  return (
    <span aria-hidden className={`logo ${className}`} style={style} {...(src ? {} : { "data-failed": "" })}>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- a 64px file served as it is; Next's image optimiser would add a round trip
        <img
          key={src}
          src={src}
          alt=""
          width={64}
          height={64}
          loading="lazy"
          decoding="async"
          onError={(event) => failed(event.currentTarget)}
          // An image that failed before the page woke up fires no error event: it is caught here.
          ref={(image) => {
            if (image && image.complete && image.naturalWidth === 0) failed(image);
          }}
        />
      )}
      <span>{name.trim().charAt(0).toUpperCase()}</span>
    </span>
  );
}
