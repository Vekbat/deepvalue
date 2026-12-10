"use client";

import { LINE_KEYS, type CheckedRow, type CheckedStatements, type RowValueStatus, type Scale } from "@/ai/statementExtraction";
import { lineLabel } from "@/data/documents/labels";

const STATEMENTS: { id: CheckedRow["statement"]; label: string }[] = [
  { id: "income", label: "Income statement" },
  { id: "balance", label: "Balance sheet" },
  { id: "cashFlow", label: "Cash flow statement" },
];

const SCALE_WORD: Record<Scale, string> = {
  units: "as printed",
  hundredths: "in hundredths",
  thousands: "in thousands",
  millions: "in millions",
  billions: "in billions",
};

const ORDER = new Map(LINE_KEYS.map((key, index) => [key, index]));

/** Why a figure was left out, in a sentence that names its year. */
function reason(status: Exclude<RowValueStatus, "verified">, year: number): string {
  switch (status) {
    case "quote-not-found":
      return "The passage is not in the report, so this row is left out.";
    case "number-not-in-quote":
      return `FY${year}: the passage is in the report, but this figure is not in it, so the figure is left out.`;
    case "year-unknown":
      return `FY${year}: not one of the report's fiscal years, so the figure is left out.`;
    case "duplicate":
      return `FY${year}: another row already gave this line for this year, so this one is left out.`;
    case "wrong-column":
      return `FY${year}: the figure is in the passage, but in another year's column of the statement, so it is left out.`;
  }
}

/** Decimal places a value carries, up to three. */
const decimals = (value: number): number => {
  for (let places = 0; places < 3; places += 1) if (Math.abs(value * 10 ** places - Math.round(value * 10 ** places)) < 1e-9) return places;
  return 3;
};

/** A figure as the report prints it: thousands separated, negatives in parentheses, with the row's decimal places. */
function printed(value: number, places = decimals(value)): string {
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
  return value < 0 ? `(${text})` : text;
}

function Row({ row, years }: { row: CheckedRow; years: number[] }) {
  const byYear = new Map(row.values.map((entry) => [entry.fiscalYear, entry]));
  // Values for a year that is not in the report's list are shown too, so nothing Claude returned is hidden.
  const extra = row.values.filter((entry) => !years.includes(entry.fiscalYear));
  const failures = row.values.filter((entry) => entry.status !== "verified");
  // Every figure in a row is set to the same decimal places, so the column lines up as the report's does.
  const places = Math.max(0, ...row.values.map((entry) => decimals(entry.value)));
  const wholeRow = failures.length > 0 && failures.every((entry) => entry.status === "quote-not-found");
  return (
    <tr className="border-b border-rule align-top">
      <th scope="row" className="py-1.5 pr-4 text-left font-normal">
        <span className="text-ink">{row.printedLabel}</span>
        <span className="mt-0.5 block text-note text-ink-3">
          Read as {lineLabel(row.key)}, {SCALE_WORD[row.scale]}
        </span>
      </th>
      {years.map((year) => {
        const entry = byYear.get(year);
        if (!entry) {
          return (
            <td key={year} className="figures py-1.5 pl-3 text-right text-ink-3">
              —
            </td>
          );
        }
        const kept = entry.status === "verified";
        return (
          <td key={year} className={`figures py-1.5 pl-3 text-right ${kept ? "text-sourced" : "text-ink-3 line-through"}`}>
            {printed(entry.value, places)}
            {!kept && <span className="sr-only"> (left out)</span>}
          </td>
        );
      })}
      <td className="py-1.5 pl-6">
        {failures.length > 0 && (
          <p className="font-semibold text-error">
            {wholeRow ? reason("quote-not-found", 0) : failures.map((entry) => reason(entry.status as Exclude<RowValueStatus, "verified">, entry.fiscalYear)).join(" ")}
          </p>
        )}
        {extra.length > 0 && (
          <p className="text-ink-2">
            Also read: {extra.map((entry) => `FY${entry.fiscalYear} ${printed(entry.value, places)}`).join(", ")}.
          </p>
        )}
        <p className="text-ink-2 [overflow-wrap:anywhere]">
          {row.location ? <span className="text-ink-3">{row.location}: </span> : null}“{row.quote}”
        </p>
      </td>
    </tr>
  );
}

/**
 * Every figure Claude read from the report, beside the passage it was read
 * from and the app's verdict. A figure the app could not find in its passage is
 * struck through and its reason given in words: none is hidden.
 */
export function ReportReview({ checked }: { checked: CheckedStatements }) {
  const years = checked.fiscalYears.map((entry) => entry.fiscalYear);
  const rows = [...checked.rows].sort((a, b) => (ORDER.get(a.key) ?? 999) - (ORDER.get(b.key) ?? 999));
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full min-w-[52rem] max-w-[84rem] border-t border-ink text-table">
        <caption className="sr-only">Figures read from the report, each with the passage it was read from and whether the app found it there</caption>
        <thead>
          <tr className="border-b border-ink">
            <th scope="col" className="w-[17rem] py-1.5 pr-4 text-left font-semibold">
              Line, as printed
            </th>
            {years.map((year) => (
              <th key={year} scope="col" className="w-[6.5rem] py-1.5 pl-3 text-right font-semibold">
                FY{year}
              </th>
            ))}
            <th scope="col" className="py-1.5 pl-6 text-left font-semibold">
              Where it was read, and the app&rsquo;s check
            </th>
          </tr>
        </thead>
        {/* One body per statement, so each group heading spans its own rows. */}
        {STATEMENTS.map((statement) => {
            const lines = rows.filter((row) => row.statement === statement.id);
            return (
              <tbody key={statement.id}>
                <tr className="border-b border-rule-strong bg-panel-strong">
                  <th scope="rowgroup" colSpan={years.length + 2} className="px-2 py-1 text-left text-note font-semibold tracking-[0.02em] text-ink-2 uppercase">
                    {statement.label}
                  </th>
                </tr>
                {lines.length === 0 ? (
                  <tr className="border-b border-rule">
                    <td colSpan={years.length + 2} className="py-1.5 text-ink-2">
                      Nothing was read from this statement.
                    </td>
                  </tr>
                ) : (
                  lines.map((row, index) => <Row key={`${row.key}-${index}`} row={row} years={years} />)
                )}
              </tbody>
            );
          })}
      </table>
    </div>
  );
}
