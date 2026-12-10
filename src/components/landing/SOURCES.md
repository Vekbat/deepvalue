# Landing page logos and flags

- **Company logos** (`public/logos/*.webp`, listed in `src/data/reference/logos.json`): 64px WebP files from Logo.dev's
  image CDN by ticker (https://www.logo.dev/docs/logo-images/ticker), saved by `npm run logos:fetch` with a publishable key
  in `LOGO_DEV_TOKEN` and served by the site itself, which Logo.dev's terms allow on every plan. A visit asks Logo.dev for
  nothing. The footer of the first page links to Logo.dev, as its free plan asks. The logos identify the companies whose
  public filings the app reads; they are trademarks of their owners and imply no affiliation with, or endorsement of,
  DeepValue. A company Logo.dev has no logo for shows its initial. Run `npm run logos:fetch -- --all` now and then to pick up
  rebrands.
- **Flags** (`public/flags/*.svg`): flag-icons 7.8.0, MIT; the licence is in `public/flags/SOURCES.md`.
- **Home countries** (`src/data/reference/countries.json`): each company's business address on its SEC EDGAR submissions,
  written by `scripts/universe/countries.ts`.
