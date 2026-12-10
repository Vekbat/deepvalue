/**
 * Where each company in the universe reports its business from, read from the SEC's submissions data (the business
 * address on its filings, or the mailing one where that is blank), for the landing page's flags. Saved submissions are reused for a week.
 *
 *   npx tsx --env-file=.env.local scripts/universe/countries.ts
 */
import { readFile, writeFile } from "node:fs/promises";
import { EdgarClient } from "../../src/data/providers/edgar/client";

const MANIFEST = "src/data/universe/manifest.json";
const OUT = "src/data/reference/countries.json";
const WEEK = 7 * 24 * 60 * 60 * 1000;

interface Address {
  city?: string | null;
  stateOrCountry?: string | null;
  stateOrCountryDescription?: string | null;
  country?: string | null;
  countryCode?: string | null;
}

/** EDGAR's country codes for the countries the universe reports from, to ISO 3166 codes (for the flags). */
const EDGAR_COUNTRIES: Record<string, string> = {
  L2: "IE", X0: "GB", V8: "CH", U0: "SG", D0: "BM", E9: "KY", A6: "CA", A1: "CA", A8: "CA", B0: "CA", K3: "HK", L3: "IL",
  P7: "NL", "2M": "DE", I0: "FR", N4: "LU", C3: "AU", W8: "JE", Y9: "GG", F4: "CN", M5: "JP", K8: "BS",
};

const COUNTRY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

const titleCase = (text: string): string => text.toLowerCase().replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("SEC_CONTACT_EMAIL is not set: the SEC asks every request to name a contact.");
  const client = new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });
  const manifest = JSON.parse(await readFile(MANIFEST, "utf8")) as { entries: { ticker: string; cik: string }[] };
  const companies: Record<string, { city: string | null; region: string | null; country: string; countryCode: string }> = {};
  const failed: string[] = [];
  for (const { ticker, cik } of manifest.entries) {
    try {
      const data = await client.getJson<{ addresses?: { business?: Address; mailing?: Address } }>(
        `https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`,
        WEEK,
      );
      // The business address, or the mailing one where the business address is left blank (NXP).
      const filled = (address: Address | undefined): address is Address => Boolean(address && (address.stateOrCountry || address.countryCode));
      const business = [data.addresses?.business, data.addresses?.mailing].find(filled);
      if (!business) throw new Error("no address");
      // EDGAR codes a US state or territory with two letters, and a country with a letter and a digit (L2 Ireland).
      const code = business.stateOrCountry || business.countryCode || "";
      const abroad = !/^[A-Z]{2}$/.test(code);
      const iso = abroad ? EDGAR_COUNTRIES[code] : "US";
      if (!iso) throw new Error(`EDGAR country code ${code} (${business.stateOrCountryDescription ?? "?"}) is not mapped`);
      companies[ticker] = {
        city: business.city ? titleCase(business.city) : null,
        region: abroad ? null : code,
        country: COUNTRY_NAMES.of(iso) ?? iso,
        countryCode: iso,
      };
    } catch (error) {
      failed.push(`${ticker} (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  if (failed.length > 0) console.warn(`No address for: ${failed.join(", ")}`);
  await writeFile(
    OUT,
    `${JSON.stringify({ source: "SEC EDGAR submissions, business address", written: new Date().toISOString().slice(0, 10), companies }, null, 2)}\n`,
  );
  console.log(`${Object.keys(companies).length} companies written to ${OUT}`);
}

void main();
