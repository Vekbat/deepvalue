import Link from "next/link";
import { savedReport } from "@/ai/saved";
import { percent } from "@/workspace/format";
import { Flag } from "./Mark";
import { Wall } from "./Wall";
import { homeCountries, localCurrencies, wallCompanies } from "./featuredData";

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const onDate = (iso: string): string => dateFormat.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

/** The featured companies, and where all of the universe reports from. */
export async function FeaturedWall({ remaining }: { remaining: number }) {
  const companies = await wallCompanies();
  const countries = homeCountries();
  // One date where every saved price shares it; where a refresh kept an older quote for some, the span of them.
  const dates = [...new Set(companies.map((company) => company.asOf.slice(0, 10)))].sort();
  const pricedOn = dates.length === 0 ? "" : dates.length === 1 ? ` of ${onDate(dates[0]!)}` : ` of ${onDate(dates[0]!)} to ${onDate(dates.at(-1)!)}`;
  return (
    <section aria-labelledby="wall-title" className="landing-band">
      <div className="landing-inner">
        <h2 id="wall-title" className="landing-h2">
          {companies.length} companies with hand-picked peers, ready to open
        </h2>
        <p className="landing-sub">
          Each opens on its own filings, with five or six peers saved beside it; {remaining} more open from the directory below.
          The gauges use the saved prices{pricedOn} and each DCF on its starting
          assumptions; a company&apos;s page has the latest.
        </p>
        <div className="mt-6">
          <p className="text-note text-ink-3">Where the 500 report from, by the business address on their SEC filings</p>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
            {countries.map((entry) => (
              <li key={entry.code} className="flex items-center gap-1.5">
                <Flag code={entry.code} />
                <span className="font-semibold tabular-nums">{entry.count}</span>
                <span className="text-ink-2">{entry.country}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-6">
          <Wall companies={companies} />
        </div>
      </div>
    </section>
  );
}

/** Any annual report, read by Claude and discounted at its own government's rate: the saved John Lewis reading. */
export function UploadBand() {
  const example = savedReport();
  const currencies = localCurrencies();
  return (
    <section aria-labelledby="upload-title" className="landing-band">
      <div className="landing-inner grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-12 max-[56rem]:grid-cols-1 max-[56rem]:gap-8">
        <div>
          <h2 id="upload-title" className="landing-h2">
            Value any annual report, in its own currency
          </h2>
          <p className="landing-sub">
            Upload a 10-K, an annual report or a set of accounts, listed or private. Claude reads the statements, the app checks each figure
            against the page it came from, and the company&apos;s cost of capital starts from its own government&apos;s bond yield.
          </p>
          {example && (
            <Link href="/upload/example" className="landing-example mt-6">
              <span className="flex items-center gap-2 font-semibold">
                <Flag code="gb" />
                {example.checked.companyName}
              </span>
              <span className="mt-1 block text-note text-ink-3">
                Annual report, {example.report.format}, {example.report.parts} pages · read on {onDate(example.savedOn)}
              </span>
              <span className="mt-4 block text-[clamp(2rem,1.5rem+2vw,3rem)] leading-none font-semibold tracking-[-0.035em] tabular-nums">
                {example.checked.verified} of {example.checked.figures}
              </span>
              <span className="mt-1.5 block text-ink-2">figures found on the page they were read from</span>
              <span className="mt-4 block font-semibold text-claret">Open the reading →</span>
            </Link>
          )}
        </div>
        <table className="w-full self-start border-t border-ink text-left">
          <caption className="pb-2 text-left text-note text-ink-3 [text-wrap:pretty]">
            The ten-year government yield each reporting currency starts from, on its saved date. A company&apos;s risk-free rate is that yield
            less its country&apos;s default spread where it has one (Damodaran); a currency not listed starts from the US Treasury. With live data,
            a US company&apos;s page uses the Treasury&apos;s latest.
          </caption>
          <thead>
            <tr className="border-b border-rule text-note text-ink-3">
              <th scope="col" className="py-1.5 font-normal">Currency</th>
              <th scope="col" className="py-1.5 font-normal">Bond</th>
              <th scope="col" className="py-1.5 text-right font-normal">Yield</th>
              <th scope="col" className="py-1.5 text-right font-normal">As of</th>
            </tr>
          </thead>
          <tbody className="[&>tr]:border-b [&>tr]:border-rule">
            {currencies.map((entry) => (
              <tr key={entry.currency}>
                <th scope="row" className="py-2 pr-3 font-semibold">
                  <span className="flex items-center gap-2">
                    <Flag code={entry.flag} />
                    {entry.currency}
                  </span>
                </th>
                <td className="py-2 pr-3 text-ink-2">{((bond) => bond.charAt(0).toUpperCase() + bond.slice(1))(entry.bond.replace(/^ten-year /, ""))}</td>
                <td className="py-2 text-right text-sourced tabular-nums">{percent(entry.value, 2)}</td>
                <td className="py-2 text-right text-ink-2 tabular-nums">{onDate(entry.asOf)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
