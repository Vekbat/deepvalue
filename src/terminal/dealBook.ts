import { transactionSources } from "@/export/market";
import { z } from "zod";
import type { LibraryDeal } from "@/data/precedents/types";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { dealMultiples, ebitdaNotMeaningful, MINIMUM_DEALS, NM_EBITDA_MULTIPLE } from "@/engines/precedents/engine";
import { statistics } from "@/engines/shared/statistics";
import type { FrozenWorkbook } from "./download";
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

const groupKey = "deepvalue.deals.groups.v1";
export const groupSchema = z
  .array(
    z.strictObject({
      name: z.string().trim().min(1).max(60),
      ids: z.array(z.string().min(1)).min(1),
    }),
  )
  .refine((groups) => new Set(groups.map((g) => g.name.toLowerCase())).size === groups.length);
export type DealGroup = z.infer<typeof groupSchema>[number];

export function readDealGroups(storage: Pick<Storage, "getItem">) {
  return groupSchema.parse(JSON.parse(storage.getItem(groupKey) ?? "[]"));
}

/** Preserve other tabs' edits and only remove the exact membership the analyst confirmed. */
export function updateDealGroups(
  storage: Pick<Storage, "getItem" | "setItem">,
  change: { save: DealGroup } | { remove: DealGroup },
) {
  const current = readDealGroups(storage);
  let next: DealGroup[];
  if ("remove" in change) {
    const { name, ids } = change.remove;
    const saved = current.find((g) => g.name === name);
    if (!saved || saved.ids.length !== ids.length || saved.ids.some((id, i) => id !== ids[i])) return null;
    next = current.filter((g) => g !== saved);
  } else {
    const parsed = groupSchema.safeParse([...current, change.save]);
    if (!parsed.success) return null;
    next = parsed.data;
  }
  storage.setItem(groupKey, JSON.stringify(next));
  return next;
}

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

export function premiumReason(d: LibraryDeal) {
  return Number.isFinite(d.premium) ? null : "No one-day premium in saved evidence";
}

export function multipleReason(d: LibraryDeal) {
  if (!Number.isFinite(d.enterpriseValue)) return "EV unavailable";
  if (d.enterpriseValue <= 0) return "EV is not positive";
  if (d.ebitda == null || !Number.isFinite(d.ebitda)) return "EBITDA unavailable";
  if (d.ebitda <= 0) return "EBITDA is not positive";
  return ebitdaNotMeaningful(d) ? `EV / EBITDA above ${NM_EBITDA_MULTIPLE}x` : null;
}

function sample(values: (number | null)[]) {
  const summary = statistics(values);
  const usable = summary?.count ?? 0;
  return {
    usable,
    excluded: values.length - usable,
    median: summary && usable >= MINIMUM_DEALS ? summary.median : null,
  };
}

/** One cohort, two independent denominators. Missing premiums do not disqualify multiples. */
export function cohort(base: LibraryDeal[], status: Status) {
  const deals = byStatus(base, status);
  return {
    status,
    deals,
    outside: base.length - deals.length,
    premium: sample(deals.map((d) => d.premium)),
    multiple: sample(deals.map((d) => dealMultiples(d).evEbitda)),
  };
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
      `EV / EBITDA >${NM_EBITDA_MULTIPLE}x excluded`,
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
      "Premium exclusion",
      "EV / EBITDA exclusion",
      "One-day premium evidence",
      "Proxy multiple evidence",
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
        premiumReason(d) ? null : d.premium,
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
        premiumReason(d) ? null : (d.premiumSource ?? d.pressRelease),
        d.ebitdaSource ?? null,
        d.cik,
        d.id,
        premiumReason(d),
        multipleReason(d),
        d.premiumWords,
        d.ebitdaWords ?? null,
      ];
    }),
  ];
}

const formats = {
  "EV / EBITDA": '0.00"x"',
  "EV / revenue": '0.00"x"',
  "Premium (fraction)": "0.00%",
};

function criteria(f: typeof defaultDealFilter) {
  return [
    f.industry || "All industries",
    f.search.trim() && "Search · " + f.search.trim(),
    f.payment && "Payment · " + f.payment,
    f.buyer && "Buyer · " + f.buyer,
    f.office && "Target office · " + f.office,
    f.since && "Announced from " + f.since,
    f.until && "Announced through " + f.until,
    f.closedSince && "Closed from " + f.closedSince,
    f.closedUntil && "Closed through " + f.closedUntil,
    f.minEV && "Minimum EV USD m " + f.minEV,
    f.maxEV && "Maximum EV USD m " + f.maxEV,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function dealWorkbook(
  base: LibraryDeal[],
  status: Status,
  filter: typeof defaultDealFilter,
  group?: { count: number; missing: number },
): FrozenWorkbook {
  const selected = cohort(base, status);
  const ids = new Set(selected.deals.map((d) => d.id));
  const cohorts = [...new Set<Status>([status, "Announced", "Completed"])].map((s) => cohort(base, s));
  const excluded = base.filter((d) => !ids.has(d.id) || premiumReason(d) || multipleReason(d));
  return {
    name: "Transactions",
    records: dealRecords(selected.deals),
    formats,
    links: ["Terms URL", "Outcome URL", "Premium source", "Proxy multiple source"],
    supplements: [
      {
        name: "Cohorts",
        records: [
          [
            "Status filter",
            "Exported",
            "Transactions",
            "Outside status",
            "Premium (fraction)",
            "Usable premiums",
            "Excluded premiums",
            "EV / EBITDA",
            "Usable multiples",
            "Excluded multiples",
          ],
          ...cohorts.map((c) => [
            c.status,
            c.status === status ? "Yes" : "No",
            c.deals.length,
            c.outside,
            c.premium.median,
            c.premium.usable,
            c.premium.excluded,
            c.multiple.median,
            c.multiple.usable,
            c.multiple.excluded,
          ]),
        ],
        formats,
      },
      {
        name: "Exclusions",
        records: [
          [
            "Target",
            "Buyer",
            "Announced",
            "Status",
            "Outside status",
            "Premium exclusion",
            "EV / EBITDA exclusion",
            "Premium (fraction)",
            "EV / EBITDA",
            "Terms URL",
            "Outcome URL",
            "Premium source",
            "Deal ID",
          ],
          ...excluded.map((d) => [
            d.target,
            d.acquirer,
            d.announced,
            outcomes[d.id]?.status ?? "Unverified",
            ids.has(d.id) ? "No" : "Yes",
            premiumReason(d),
            multipleReason(d),
            premiumReason(d) ? null : d.premium,
            dealMultiples(d).evEbitda,
            d.pressRelease,
            outcomes[d.id]?.source ?? null,
            premiumReason(d) ? null : (d.premiumSource ?? d.pressRelease),
            d.id,
          ]),
        ],
        formats,
        links: ["Terms URL", "Outcome URL", "Premium source"],
      },
    ],
    notes: [
      `Frozen announcement terms · ${status} · ${selected.deals.length} of ${base.length} matching announcements · newest first`,
      `SEC announcement library · snapshot ${PRECEDENT_LIBRARY.builtOn} · ${PRECEDENT_LIBRARY.deals.length} records through ${PRECEDENT_LIBRARY.deals[0].announced}`,
      ...transactionSources(),
      criteria(filter),
      group
        ? `Saved group · ${group.count} saved IDs · ${group.missing} unavailable in this library. Group name omitted.`
        : "All groups",
      "Transactions contains the visible results. Checkbox picks do not change the export. The editable company model is separate.",
      "Cohorts shows the selected sample alongside announcements and verified completions. Terms remain as announced even after a closing or amendment.",
      "Exclusions lists other outcomes and transactions missing either metric. Outside status removes a whole transaction before individual metric exclusions.",
      `Cohort medians use unrounded observations and require ${MINIMUM_DEALS} usable values per metric. A blank median means insufficient observations.`,
      `Multiples require positive EV and denominator. EV / EBITDA above ${NM_EBITDA_MULTIPLE}x is excluded. Premiums are fractions formatted as percentages.`,
      "Amounts are USD millions except offers in USD/share. Shares are millions. Independently rounded inputs can differ from totals. Blank means unavailable, excluded or inapplicable.",
      "Date bounds are inclusive. Event date is the effective date or termination notice. Report-only completions count unless a closing-date filter is set.",
      "Buyer type is an analyst classification. Office is the target’s principal executive office. Financing and office are available only for selected deals.",
      "Debt assumed nil means no debt was tagged and interest was negligible. Outcome evidence is separate from announcement filings.",
      PRECEDENT_LIBRARY.method,
    ],
  };
}
