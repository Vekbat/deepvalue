import { useId, useState } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import {
  CAP_BANDS, filterRows, marketCapChange, marketCapDollars, marketCapInput,
  METRIC_INFO, MODEL_OPTIONS, percentFraction, percentInput, slug,
  type CapBand, type Model, type ScreenFilters, type ScreenRow,
} from "./screen";

type Change = (change: Partial<ScreenFilters>, typing?: boolean) => void;
type Chip = { label: string; clear: Partial<ScreenFilters>; source: "drawer" | "toolbar" };
const ranges = ["gap", "evEbitda", "priceEarnings", "priceToBook"] as const;
const thresholds = [
  { key: "growthMin", label: "Revenue growth", unit: "%", minimum: true, signed: true },
  { key: "marginMin", label: "EBITDA margin", unit: "%", minimum: true, signed: true },
  { key: "roeMin", label: "ROE", unit: "%", minimum: true, signed: true },
  { key: "yieldMin", label: "Dividend yield", unit: "%", minimum: true, signed: false },
  { key: "netDebtToEbitdaMax", label: "Net Debt / EBITDA", unit: "x", minimum: false, signed: true },
  { key: "offHighMax", label: "From 52W high", unit: "%", minimum: false, signed: true },
] as const;

/** The sector picker and removable chips must handle a selected sub-industry the same way. */
export function sectorChange(query: ScreenFilters, sector: string, rows: readonly ScreenRow[]) {
  const sectors = query.sectors.includes(sector) ? query.sectors.filter((item) => item !== sector) : [...query.sectors, sector];
  const keep = !query.industry || !sectors.length || rows.some((row) =>
    slug(row.group ?? "") === query.industry && sectors.includes(slug(row.sector)),
  );
  return { sectors, industry: keep ? query.industry : null };
}

/** The last edit wins. A strict comparison excludes its boundary, while a typed limit includes it. */
export function modelValueChange({ gap }: ScreenFilters, value: ScreenFilters["value"]): Partial<ScreenFilters> {
  if (value === "above" && gap.max !== null && gap.max <= 0) return { value, gap: { ...gap, max: null } };
  if (value === "below" && gap.min !== null && gap.min >= 0) return { value, gap: { ...gap, min: null } };
  return { value };
}

export function bookChange({ priceToBook }: ScreenFilters, below: boolean): Partial<ScreenFilters> {
  if (below && priceToBook.min !== null && priceToBook.min >= 1) return { book: "below", priceToBook: { ...priceToBook, min: null } };
  return { book: below ? "below" : null };
}

export function rangeChange(query: ScreenFilters, key: (typeof ranges)[number], bound: "min" | "max", limit: number | null): Partial<ScreenFilters> {
  const change: Partial<ScreenFilters> = { [key]: { ...query[key], [bound]: limit } };
  if (limit === null) return change;
  if (key === "gap") {
    if (bound === "min" && limit >= 0 && query.value === "below") change.value = null;
    if (bound === "max" && limit <= 0 && query.value === "above") change.value = null;
  }
  if (key === "priceToBook" && bound === "min" && limit >= 1 && query.book === "below") change.book = null;
  return change;
}

/** The toolbar and preset descriptions use the same limits as the drawer. Clearing
 * one bound leaves the other bound in place, including on signed ranges. */
export function filterChips(query: ScreenFilters, rows: readonly ScreenRow[]): Chip[] {
  const chips: Chip[] = [];
  const add = (label: string, clear: Partial<ScreenFilters>, source: Chip["source"] = "drawer") => chips.push({ label, clear, source });
  for (const sector of query.sectors) {
    const name = rows.find((row) => slug(row.sector) === sector)?.sector ?? sector;
    add(name, sectorChange(query, sector, rows), "toolbar");
  }
  if (query.industry) add(rows.find((row) => slug(row.group ?? "") === query.industry)?.group ?? query.industry, { industry: null });
  if (query.kind) add(MODEL_OPTIONS.find(({ id }) => id === query.kind)!.label, { kind: null });
  if (query.cap) add(`Market Cap ${CAP_BANDS.find(({ id }) => id === query.cap)!.label}`, { cap: null });
  if (query.marketCapMax !== null) add(`Market Cap ≤ $${marketCapInput(query.marketCapMax)}bn`, { marketCapMax: null });
  if (query.value) add(`Model vs. Price ${query.value === "above" ? ">" : "<"} 0%`, { value: null });
  if (query.book) add("P / B < 1x", { book: null });
  for (const key of ranges) {
    for (const bound of ["min", "max"] as const) {
      const value = query[key][bound];
      if (value === null) continue;
      const amount = key === "gap" ? `${value > 0 ? "+" : ""}${percentInput(value)}%` : `${value}x`;
      add(`${METRIC_INFO[key].short} ${bound === "min" ? "≥" : "≤"} ${amount}`, { [key]: { ...query[key], [bound]: null } });
    }
  }
  for (const { key, label, unit, minimum } of thresholds) {
    const value = query[key];
    if (value !== null) add(`${label} ${minimum ? "≥" : "≤"} ${unit === "%" ? percentInput(value) : value}${unit}`, { [key]: null });
  }
  if (query.featured) add("Featured", { featured: false });
  if (!query.review) add("Verified only", { review: true }, "toolbar");
  if (query.closed && rows.some((row) => row.state === "closed")) add("Include unavailable", { closed: false });
  if (query.search) add(`Search “${query.search}”`, { search: "" }, "toolbar");
  return chips;
}

function Limit({
  name, value, unit, signed, onChange, errorId,
}: {
  name: string;
  value: number | null;
  unit: "%" | "x" | "$bn";
  signed: boolean;
  onChange: (next: number | null) => void;
  errorId?: string;
}) {
  const format = unit === "%" ? percentInput : unit === "$bn" ? marketCapInput : String;
  const formatted = value === null ? "" : format(value);
  const [draft, setDraft] = useState<string | null>(null);
  const [seen, setSeen] = useState(value);
  const id = useId();
  const read = (text: string) => {
    if (!text.trim()) return null;
    const suffix = unit === "%" ? /%$/ : unit === "$bn" ? /bn$/i : /x$/i;
    const raw = text.trim().replace(/^−/, "-").replace(suffix, "").trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n) || (!signed && n < 0)) return undefined;
    if (unit === "$bn") return marketCapDollars(n) ?? undefined;
    return unit === "%" ? percentFraction(n) : n;
  };
  // Let the user finish typing "2." while reflecting history and chip changes immediately.
  if (value !== seen) {
    setSeen(value);
    if (draft !== null && read(draft) !== value) setDraft(null);
  }
  const invalid = draft !== null && read(draft) === undefined;
  return (
    <div className="market-limit" data-unit={unit}>
      <input
        type="text"
        aria-label={`${name} ${unit}`}
        aria-invalid={invalid || !!errorId || undefined}
        aria-describedby={invalid ? id : errorId}
        inputMode={signed ? "text" : "decimal"}
        className="figures"
        autoComplete="off"
        placeholder="Any"
        value={draft ?? formatted}
        onChange={({ target: { value: text } }) => {
          setDraft(text);
          const result = read(text);
          if (result !== undefined) onChange(result);
        }}
        onBlur={() => setDraft(null)}
      />
      <span aria-hidden>{unit}</span>
      {invalid && <small id={id} role="alert">{unit === "$bn" ? "Use more than 0" : signed ? "Enter a number" : "Use 0 or more"}</small>}
    </div>
  );
}

export function FilterPanel({ rows, query, set }: { rows: ScreenRow[]; query: ScreenFilters; set: Change }) {
  const industries = new Map<string, number>();
  for (const row of filterRows(rows, { ...query, industry: null })) {
    if (row.group) industries.set(row.group, (industries.get(row.group) ?? 0) + 1);
  }
  // A selection remains removable when another rule takes its count down to zero.
  const selected = rows.find((row) => slug(row.group ?? "") === query.industry)?.group ?? query.industry;
  if (selected && !industries.has(selected)) industries.set(selected, 0);
  const count = (change: Partial<ScreenFilters>) => filterRows(rows, { ...query, ...change }).length;
  const closedCount = rows.filter((row) => row.state === "closed").length;
  const featuredCount = rows.filter((row) => row.featured).length;
  return (
    <div role="group" aria-label="Filters" className="market-filters">
      <fieldset>
        <legend>Universe &amp; model</legend>
        <label className="market-choice">
          Industry
          <select value={query.industry ?? ""} onChange={(event) => set({ industry: event.target.value || null })}>
            <option value="">All industries ({count({ industry: null })})</option>
            {[...industries].sort(([a], [b]) => a.localeCompare(b, "en")).map(([group, n]) => (
              <option key={group} value={slug(group)}>{group} ({n})</option>
            ))}
          </select>
        </label>
        <label className="market-choice">
          Market Cap
          <select
            value={query.marketCapMax !== null ? "custom" : query.cap ?? ""}
            onChange={(event) => set(marketCapChange((event.target.value || null) as CapBand | null))}
          >
            {query.marketCapMax !== null && <option disabled value="custom">Custom maximum</option>}
            <option value="">Any Market Cap ({count(marketCapChange(null))})</option>
            {CAP_BANDS.map(({ id, label }) => <option key={id} value={id}>{label} ({count(marketCapChange(id))})</option>)}
          </select>
        </label>
        <div className="market-threshold">
          <span>Market Cap</span>
          <span className="text-note text-ink-3">At most</span>
          <Limit name="Market Cap at most" unit="$bn" signed={false}
            value={query.marketCapMax} onChange={(value) => set(marketCapChange(value), true)} />
        </div>
        <label className="market-choice">
          Company type
          <select value={query.kind ?? ""} onChange={(event) => set({ kind: (event.target.value || null) as Model | null })}>
            <option value="">All models ({count({ kind: null })})</option>
            {MODEL_OPTIONS.map(({ id, label }) => <option key={id} value={id}>{label} ({count({ kind: id })})</option>)}
          </select>
        </label>
        <Checkbox checked={query.featured} onChange={(featured) => set({ featured })}>Featured ({featuredCount})</Checkbox>
        {closedCount > 0 && (
          <Checkbox checked={query.closed} onChange={(closed) => set({ closed })}>
            List the {closedCount} {closedCount === 1 ? "company that does" : "companies that do"} not open, and why
          </Checkbox>
        )}
      </fieldset>
      <fieldset>
        <legend>Valuation &amp; multiples</legend>
        <label className="market-choice market-direction">
          Model value
          <select
            value={query.value ?? ""}
            onChange={(event) => set(modelValueChange(query, (event.target.value || null) as ScreenFilters["value"]))}
          >
            <option value="">Any</option>
            <option value="above">Above price (&gt; 0%)</option>
            <option value="below">Below price (&lt; 0%)</option>
          </select>
        </label>
        <div className="market-range market-range-head" aria-hidden><span /><span>From</span><span>To</span></div>
        {ranges.map((key) => {
          const { min, max } = query[key];
          const label = METRIC_INFO[key].short;
          const invalid = min !== null && max !== null && min > max;
          const errorId = invalid ? `range-${key}-error` : undefined;
          return (
            <div key={key} className="market-range">
              <span>{label}</span>
              {(["min", "max"] as const).map((bound) => (
                <Limit
                  key={bound}
                  name={`${label} ${bound === "min" ? "from" : "to"}`}
                  unit={key === "gap" ? "%" : "x"}
                  value={query[key][bound]}
                  signed={key === "gap"}
                  errorId={errorId}
                  onChange={(value) => set(rangeChange(query, key, bound, value), true)}
                />
              ))}
              {invalid && <small id={errorId} role="alert">From must be at or below To.</small>}
            </div>
          );
        })}
        <Checkbox checked={query.book === "below"} onChange={(below) => set(bookChange(query, below))}>
          Below book value (P / B &lt; 1x)
        </Checkbox>
        <p className="text-note text-ink-3">REITs use P / FFO in place of P / E.</p>
      </fieldset>
      <fieldset>
        <legend>Quality &amp; balance sheet</legend>
        {thresholds.map(({ key, label, minimum, unit, signed }) => (
          <div key={key} className="market-threshold">
            <span>{label}</span>
            <span className="text-note text-ink-3">{minimum ? "At least" : "At most"}</span>
            <Limit name={`${label} ${minimum ? "at least" : "at most"}`} unit={unit} signed={signed}
              value={query[key]} onChange={(value) => set({ [key]: value }, true)} />
          </div>
        ))}
        <p className="text-note text-ink-3">Use −20% to find prices at least 20% below their high.</p>
      </fieldset>
    </div>
  );
}
