import type { LibraryDeal } from "@/data/precedents/types";
import { dealMultiples, MINIMUM_DEALS } from "@/engines/precedents/engine";
import { statistics } from "@/engines/shared/statistics";
type Outcome = { date: string; status: "Completed" | "Terminated"; source: string };
const sec = "https://www.sec.gov/Archives/edgar/data/";
export const outcomes: Record<string, Outcome | undefined> = {
  "lib-0001644440-2021-12-06": {
    date: "2022-09-27",
    status: "Completed",
    source: sec + "1644440/000119312522251962/d380867d8k.htm",
  },
  "lib-0000084748-2021-11-02": {
    date: "2022-11-01",
    status: "Terminated",
    source:
      "https://www.investors.dupont.com/news-and-media/press-release-details/2022/DuPont-Announces-Termination-of-Intended-Rogers-Acquisition/default.aspx",
  },
  "lib-0001321646-2021-09-27": {
    date: "2022-03-15",
    status: "Completed",
    source: "https://kraton.com/newsroom/kraton-corporation-completes-merger-with-dl-chemical/",
  },
  "lib-0000035214-2021-05-11": {
    date: "2022-04-21",
    status: "Completed",
    source: sec + "35214/000119312522113039/d708456d8k.htm",
  },
  "lib-0000087565-2018-02-15": {
    date: "2018-08-21",
    status: "Completed",
    source: sec + "1489393/000119312518254058/d598622d8k.htm",
  },
  "lib-0000102741-2016-03-20": {
    date: "2017-06-01",
    status: "Completed",
    source: sec + "89800/000008980018000004/R10.htm",
  },
  "lib-0001315695-2014-07-15": {
    date: "2015-01-12",
    status: "Completed",
    source: sec + "915913/000091591316000041/R9.htm",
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
