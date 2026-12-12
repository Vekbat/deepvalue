import { z } from "zod";
import type { LibraryDeal } from "@/data/precedents/types";
import { dealMultiples, ebitdaNotMeaningful } from "@/engines/precedents/engine";
import { outcomes } from "./outcomes";

export const statuses = ["Announced", "Completed", "Terminated", "Pending", "Unverified"] as const;
export type Status = (typeof statuses)[number];

export const defaultDealFilter = {
  industry: "Chemicals",
  search: "",
  payment: "",
  buyer: "",
  office: "",
  since: "",
  until: "",
  minEV: "",
  maxEV: "",
  closedSince: "",
  closedUntil: "",
};

export const groupSchema = z.array(
  z.object({
    name: z.string().trim().min(1).max(60),
    ids: z.array(z.string().min(1)).min(1),
  }),
);
export type DealGroup = z.infer<typeof groupSchema>[number];
export function classify(d: LibraryDeal) {
  return outcomes[d.id]?.buyer ?? "Unclassified";
}

export function matchDeals(deals: LibraryDeal[], f: typeof defaultDealFilter, picks?: string[]) {
  const scope = picks && new Set(picks);
  const terms = f.search.trim().toLowerCase().split(/\s+/);
  return deals.filter((d) => {
    const event = outcomes[d.id];
    const closed = event?.status === "Completed" && !event.reported ? event.date : null;
    const haystack = [d.target, d.targetName, d.acquirer, d.ticker, d.cik].join(" ").toLowerCase();
    return (
      (!scope || scope.has(d.id)) &&
      (!f.industry || d.industryGroup === f.industry) &&
      (!f.payment || d.consideration === f.payment) &&
      (!f.since || d.announced >= f.since) &&
      (!f.until || d.announced <= f.until) &&
      (!f.closedSince || (closed && closed >= f.closedSince)) &&
      (!f.closedUntil || (closed && closed <= f.closedUntil)) &&
      (!f.buyer || classify(d) === f.buyer) &&
      (!f.office || event?.office === f.office) &&
      (!f.minEV || d.enterpriseValue >= Number(f.minEV)) &&
      (!f.maxEV || d.enterpriseValue <= Number(f.maxEV)) &&
      terms.every((t) => haystack.includes(t))
    );
  });
}

export function byStatus(deals: LibraryDeal[], status: Status) {
  return deals.filter((d) => status === "Announced" || (outcomes[d.id]?.status ?? "Unverified") === status);
}

export function dealRecords(deals: LibraryDeal[]) {
  return [
    [
      "Target",
      "Buyer",
      "Announced",
      "Status",
      "Event date",
      "Completed by (report)",
      "EV USD m",
      "EV / EBITDA",
      "Premium (fraction)",
      "EV / revenue",
      "Equity USD m",
      "Offer USD/share",
      "Consideration",
      "Diluted shares m",
      "Claims USD m",
      "Revenue USD m",
      "EBITDA USD m",
      "EBITDA basis",
      "EBITDA >35x excluded",
      "Debt assumed nil",
      "Period",
      "Industry",
      "Buyer type (analyst)",
      "Target office",
      "Financing",
      "Status note",
      "Terms filed",
      "Terms URL",
      "Outcome URL",
      "Premium source",
      "Proxy multiple source",
      "Target CIK",
      "Deal ID",
    ],
    ...deals.map((d) => {
      const outcome = outcomes[d.id],
        multiples = dealMultiples(d);
      return [
        d.target,
        d.acquirer,
        d.announced,
        outcome?.status ?? "Unverified",
        outcome?.reported ? null : (outcome?.date ?? null),
        outcome?.reported ? outcome.date : null,
        d.enterpriseValue,
        multiples.evEbitda,
        d.premium,
        multiples.evRevenue,
        d.equityValue,
        d.offerPrice,
        d.consideration,
        d.dilutedShares,
        d.netDebtAndOtherClaims,
        d.revenue,
        d.ebitda,
        d.ebitda == null ? null : d.ebitdaBasis,
        ebitdaNotMeaningful(d) ? "Yes" : "No",
        d.debtTakenAsNone ? "Yes" : "No",
        d.period,
        d.industryGroup,
        classify(d),
        outcome?.office ?? null,
        outcome?.financing ?? null,
        outcome?.note ?? null,
        d.filedOn,
        d.pressRelease,
        outcome?.source ?? null,
        d.premiumSource ?? (d.premium != null ? d.pressRelease : null),
        d.ebitdaSource ?? null,
        d.cik,
        d.id,
      ];
    }),
  ];
}
