import { completions } from "./completions";
import type { LibraryDeal } from "@/data/precedents/types";
import { dealMultiples, MINIMUM_DEALS } from "@/engines/precedents/engine";
import { statistics } from "@/engines/shared/statistics";
export type Outcome = {
  date: string;
  status: "Completed" | "Terminated" | "Pending";
  source: string;
  /** The source establishes completion by this date, without the exact effective date. */
  reported?: boolean;
  note?: string;
  office?: string;
  financing?: string;
  buyer?: "Strategic" | "Sponsor" | "Sponsor-backed";
};
const sec = "https://www.sec.gov/Archives/edgar/data/";
export const outcomes: Record<string, Outcome | undefined> = {
  ...completions,
  "lib-0001644440-2021-12-06": {
    date: "2022-09-27",
    office: "Georgia, US",
    buyer: "Strategic",
    status: "Completed",
    source: sec + "1644440/000119312522251962/d380867d8k.htm",
  },
  "lib-0000084748-2021-11-02": {
    date: "2022-11-01",
    status: "Terminated",
    source: sec + "84748/000008474822000037/rog-20221101.htm",
    buyer: "Strategic",
    note: "Rogers received the termination notice on November 1, 2022.",
  },
  "lib-0001321646-2021-09-27": {
    date: "2022-03-15",
    buyer: "Strategic",
    status: "Completed",
    source: "https://kraton.com/newsroom/kraton-corporation-completes-merger-with-dl-chemical/",
  },
  "lib-0000035214-2021-05-11": {
    date: "2022-04-21",
    office: "Ohio, US",
    buyer: "Sponsor-backed",
    financing: "American Securities equity commitment, credit agreement and indenture (Item 2.01).",
    status: "Completed",
    source: sec + "35214/000119312522113039/d708456d8k.htm",
  },
  "lib-0000087565-2018-02-15": {
    date: "2018-08-21",
    buyer: "Strategic",
    status: "Completed",
    source: sec + "1489393/000119312518254058/d598622d8k.htm",
  },
  "lib-0000102741-2016-03-20": {
    date: "2017-06-01",
    buyer: "Strategic",
    status: "Completed",
    source: sec + "89800/000008980018000004/R10.htm",
  },
  "lib-0001315695-2014-07-15": {
    date: "2015-01-12",
    buyer: "Strategic",
    status: "Completed",
    source: sec + "915913/000091591316000041/R9.htm",
  },
  "lib-0000039899-2025-08-19": {
    date: "2026-03-19",
    status: "Completed",
    buyer: "Strategic",
    source: sec + "1142417/000114241726000004/nxst-20260319.htm",
    financing:
      "Term loans A and B plus bridge borrowing supported cash consideration, debt repayment and expenses (Item 1.01).",
    note: "Nexstar reported closing. The event records the close only, without a view on subsequent litigation.",
  },
  "lib-0001530721-2023-08-10": {
    date: "2024-11-13",
    status: "Terminated",
    buyer: "Strategic",
    source: sec + "1530721/000153072126000012/cpri-20251227.htm",
    note: "Effective date of the mutual termination agreement.",
  },
  "lib-0001646972-2022-10-14": {
    date: "2024-12-11",
    status: "Terminated",
    buyer: "Strategic",
    source: sec + "56873/000155837024016233/R19.htm",
    note: "Kroger’s notice date. Albertsons sent notice a day earlier and Kroger disputed its effectiveness.",
  },
  "lib-0000039899-2022-02-22": {
    date: "2023-05-22",
    status: "Terminated",
    buyer: "Sponsor",
    source: sec + "39899/000119312523154226/d498365d8k.htm",
    note: "TEGNA terminated the Standard General agreement.",
  },
  "lib-0000003116-2017-04-24": {
    date: "2018-04-22",
    status: "Terminated",
    buyer: "Strategic",
    source: sec + "3116/000162828019002359/akorn10k12312018.htm",
    note: "Notice date. The Delaware Court of Chancery subsequently upheld the termination.",
  },
};
export function dealStats(deals: LibraryDeal[]) {
  function stat(values: (number | null)[], percent = false) {
    const s = statistics(values);
    return s && s.count >= MINIMUM_DEALS
      ? (percent ? (s.median * 100).toFixed(2) + "%" : s.median.toFixed(2) + "x") + " (" + s.count + ")"
      : "Insufficient (" + (s?.count ?? 0) + ")";
  }
  return {
    ev: stat(deals.map((d) => dealMultiples(d).evEbitda)),
    premium: stat(
      deals.map((d) => d.premium),
      true,
    ),
  };
}
