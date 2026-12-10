"use client";

/**
 * Company logos come from Logo.dev's image CDN, looked up by ticker (https://www.logo.dev/docs/logo-images/ticker).
 * The key is a publishable one, made to sit in a page: it reads no data and is restricted to this site's domains in
 * Logo.dev's dashboard. With no key set, or where Logo.dev has no logo, the tile shows the company's initial.
 */
const TOKEN = process.env.NEXT_PUBLIC_LOGO_DEV_TOKEN?.trim() || null;

/** Whether logos are fetched at all in this copy of the app. */
export const LOGOS_ON = TOKEN !== null;

/**
 * One address per company whatever the size it is drawn at, so a logo fetched for the table is the one the company's
 * own page shows. 64px covers the largest tile (28px) on a dense screen. `fallback=404` asks for an error where
 * Logo.dev has no logo, so the tile's own initial shows in place of Logo.dev's generated one.
 */
export function logoUrl(ticker: string): string | null {
  if (!TOKEN || !/^[A-Z0-9.-]{1,10}$/i.test(ticker)) return null;
  return `https://img.logo.dev/ticker/${encodeURIComponent(ticker.toUpperCase())}?token=${encodeURIComponent(TOKEN)}&size=64&format=webp&fallback=404`;
}

const failed = (image: HTMLImageElement): void => {
  image.parentElement?.setAttribute("data-failed", "");
};

/**
 * A company's logo on a small square tile, beside its name. Decorative: the name is always in words next to it, so
 * the image carries no text of its own. The tile is white in both themes, as logos are drawn for a white ground.
 */
export function CompanyLogo({ ticker, name, className = "size-5" }: { ticker: string; name: string; className?: string }) {
  const src = logoUrl(ticker);
  return (
    <span aria-hidden className={`logo ${className}`} {...(src ? {} : { "data-failed": "" })}>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- a 64px image from Logo.dev's own CDN, which sizes and caches it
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
