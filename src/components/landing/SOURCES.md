# Landing page logos and flags

- **Company logos** (`src/components/ui/CompanyLogo.tsx`): loaded in the browser from Logo.dev's image CDN by ticker
  (https://www.logo.dev/docs/logo-images/ticker), with the publishable key in `NEXT_PUBLIC_LOGO_DEV_TOKEN`, restricted to
  this site's domains in Logo.dev's dashboard. The files are not stored in this repository. The footer of the first page
  links to Logo.dev, as its free plan asks. The logos identify the companies whose public filings the app reads; they are
  trademarks of their owners and imply no affiliation with, or endorsement of, DeepValue. With no key set, or where
  Logo.dev has no logo, each tile shows the company's initial.
- **Flags** (`public/flags/*.svg`): flag-icons 7.8.0, MIT; the licence is in `public/flags/SOURCES.md`.
- **Home countries** (`src/data/reference/countries.json`): each company's business address on its SEC EDGAR submissions,
  written by `scripts/universe/countries.ts`.
