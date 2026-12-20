import { reviewBasis } from "@/components/landing/screen";
import { coverageManifest } from "@/export/market";
import { filingUrl } from "@/data/model";
import { coverageRows, METRIC_INFO, metrics, units, type Metric, type ScreenRow } from "./catalog";
import type { Snapshot } from "./data";
import { downloadWorkbook, type FrozenWorkbook } from "./download";
import { normalizeFilter, position, positionNames, type Filter, type Screen, type Sort } from "./filters";
import { shareable } from "./preferences";
import { reviewSummary } from "./reviewSummary";
import { filingLabel, filingLink, pendingReleases, rowHold, type FilingCitation, type FilingRegister } from "@/data/universe/filingHolds";

/** Each filing a row's figures wait on, cited with its link: what an operator checks before relying on the row. */
const cited = (events: readonly { event: FilingCitation }[]) =>
  events.length ? events.map(({ event }) => filingLabel(event) + " " + filingLink(event)).join("; ") : null;
const heldFilings = (r: ScreenRow, register?: FilingRegister) => cited(rowHold(r, register)?.events ?? []);
const releaseFilings = (r: ScreenRow, register?: FilingRegister) =>
  cited(pendingReleases(r.ticker, { covers: r.covers }, register));

type Coverage = {
  data: Snapshot;
  rows: ScreenRow[];
  columns: Metric[];
  filter: Filter;
  sort: Sort;
  desc: boolean;
  screen?: Screen;
  /** The register the rows were published with, when not the saved release's. */
  register?: FilingRegister;
};

function heading(h: string) {
  if (h === "Base DCF USD" || h === "Peer EV / EBITDA USD") return h + "/share";
  return h.replace(" $m ($m)", " ($m)");
}

const label = (k: Metric) => heading(METRIC_INFO[k].short + " (" + units(k) + ")");

function comparison(row: ScreenRow) {
  const side = position(row);
  return side == null ? "Ineligible" : positionNames[side];
}

function scopeNotes(f: Filter) {
  // Only describe public filters. Custom list names and membership outside the export stay local.
  const scope = shareable(f.scope) ? f.scope : "Browser list · name omitted";
  return [
    "Scope · " + scope + (f.hideReview ? " · hide reviews" : " · include reviews"),
    f.position && "Estimate comparison · " + positionNames[f.position],
    f.text.trim() && "Search · " + f.text.trim(),
    f.country && "Business address · " + f.country,
    f.sector && "Sector · " + f.sector,
    f.maxEV && "EV / EBITDA ≤ " + f.maxEV + "x",
    f.minGrowth && "FY revenue growth ≥ " + f.minGrowth + "%",
    ...(f.rules ?? []).map(
      ({ field, op, limit }) => label(field) + " " + op + " " + (limit ?? "missing threshold"),
    ),
  ].filter((s): s is string => !!s);
}

export function coverageWorkbook(
  { data, rows, columns, filter, sort, desc, screen, register }: Coverage,
  origin: string,
): FrozenWorkbook {
  const fields = Array.from(new Set<Metric>([...columns, "price", "value", "gap", "dispersion", "evEbitda"]));
  const [header, ...values] = coverageRows(rows, fields, origin);
  const eligible = screen?.eligible ?? rows.filter((r) => position(r) !== null).length;
  // Withheld issuers and filings noted on the filed statements, by accession, whenever any exported row has one.
  const sec = rows.some((r) => heldFilings(r, register) || releaseFilings(r, register));
  const crossings = screen?.groups.split ?? rows.filter((r) => position(r) === "split");
  const format: Record<string, string> = {
    "%": '0.00"%"',
    $m: "#,##0.0",
    "USD/share": '"$"#,##0.00',
    x: '0.00"x"',
  };
  const records = [
    [
      ...header.map((h) => heading(String(h))),
      "Close date",
      "Comparison",
      "Review summary",
      "Review basis",
      "Model family",
      "Sector",
      "Industry",
      "Business address country",
      "LTM end",
      "Fiscal year end",
      "Latest filing date",
      "Retrieved UTC",
      "Issuer CIK",
      "Accession",
      "Latest SEC filing",
      ...(fields.includes("priceToFfo") ? ["FFO annual filing"] : []),
      ...(sec ? ["Withheld pending SEC review", "SEC filing noted on filed statements"] : []),
      "Snapshot",
    ],
    ...rows.map((r, i) => [
      ...values[i],
      // A carried issuer's row is its last good release's: its close is that release's (src/data/universe/carried.ts).
      r.price == null ? null : r.carriedAsOf ?? data.date,
      comparison(r),
      reviewSummary(r, register) || null,
      reviewBasis(r),
      r.kind,
      r.sector,
      r.group,
      r.country,
      r.periodEnd,
      r.fiscalEnd,
      r.latestFiled,
      r.retrievedAt,
      r.cik || null,
      r.accession,
      r.cik && r.accession ? filingUrl(r.cik, r.accession) : null,
      ...(fields.includes("priceToFfo") ? [r.ffoFiling?.url ?? null] : []),
      ...(sec ? [heldFilings(r, register), releaseFilings(r, register)] : []),
      data.key,
    ]),
  ];
  return {
    name: "Coverage",
    records,
    links: ["Valuation link", "Latest SEC filing", "FFO annual filing"],
    formats: {
      ...Object.fromEntries(fields.map((k) => [label(k), format[units(k)]])),
      "Base DCF USD/share": format["USD/share"],
      "Peer EV / EBITDA USD/share": format["USD/share"],
    },
    notes: [
      `Frozen Monitor · ${data.key} · ${rows.length} visible companies out of ${data.rows.length} in saved coverage`,
      coverageManifest(data),
      ...scopeNotes(normalizeFilter(filter)),
      "Sort · " + (sort === "ticker" ? "Ticker" : label(sort)) + (desc ? " descending" : " ascending"),
      "Active metric columns · " + columns.map(label).join(" · "),
      `${screen ? "Before the comparison filter" : "Within exported rows"} · ${crossings.length} crossings of ${eligible} eligible · ${crossings.filter((r) => r.state === "review").length} crossings under review · ${(screen?.total ?? rows.length) - eligible} ineligible`,
      ...(screen
        ? [
            `Both below ${screen.groups.below.length} · both above ${screen.groups.above.length} · at close ${screen.groups.equal.length} · ${screen.flagged} visible companies under review · ${screen.excluded.length} excluded by other rules`,
          ]
        : []),
      "A crossing requires positive DCF, peer estimate and close, with one estimate strictly above and one strictly below. Equality does not qualify.",
      "Saved base estimates only. Peer omissions, stress tests, notes, positions and private imports are excluded. Open the valuation link for the separate editable company model.",
      `Saved close ${data.date ?? "date unavailable"} · Treasury ${data.treasury} · index membership ${data.membership}`,
      // Each carried issuer's row is exactly its last good release's, with that release's close, rates and model.
      ...rows.filter((r) => r.carriedAsOf).map((r) => `${r.ticker} · ${r.note} Its close, Treasury rate and model values are that release's.`),
      `Latest beta week starts ${data.beta} · beta retrieval ${data.betaRetrieved} · mixed dates prevent point-in-time use.`,
      "Saved quotes and SEC EDGAR filings. The latest filing is issuer context. Individual values may use other filings, adjustments or model assumptions.",
      "USD/share for the close, DCF, peer estimate and headline. USD millions ($m) for other dollar amounts. Percentages use percentage points and multiples use turns (x).",
      "Blank means unavailable, withheld or inapplicable. Review preserves the saved status. The summary and basis describe model warnings.",
      "Base DCF discounts forecast cash flows. Peer EV / EBITDA USD/share applies the peer median to adjusted EBITDA, deducts net claims and divides by diluted shares.",
      "EV / EBITDA (x) is the company’s own trading multiple. Method names the headline estimate. Model outputs retain screen precision before display rounding.",
      ...(fields.includes("priceToFfo")
        ? [
            "P / FFO uses fiscal-year FFO per share or the REIT model’s derived FFO per share and unit. See FFO period end separately from LTM earnings.",
          ]
        : []),
      ...metrics
        .filter((m) => fields.includes(m.field))
        .map((m) => label(m.field) + " · " + m.periods[0] + " · " + m.formula),
    ],
  };
}

export async function exportCoverage(input: Coverage) {
  await downloadWorkbook(coverageWorkbook(input, location.origin));
}
