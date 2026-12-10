# Landing page marks and flags

- **Company marks** (`marks.ts`): path data from Simple Icons 16.40.0 (https://simpleicons.org), released under CC0 1.0.
  Only marks in the current release are used; a featured company Simple Icons does not carry is set in type. The marks
  identify the companies whose public filings the app reads. Simple Icons' own notice applies: the marks are trademarks
  of their owners, and their use implies no affiliation with, or endorsement of, DeepValue. The page's footer says so too.
- **Flags** (`public/flags/*.svg`): flag-icons 7.8.0, MIT; the licence is in `public/flags/SOURCES.md`.
- **Home countries** (`src/data/reference/countries.json`): each company's business address on its SEC EDGAR submissions,
  written by `scripts/universe/countries.ts`.
