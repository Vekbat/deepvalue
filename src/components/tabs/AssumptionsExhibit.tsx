"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { projectionBaseRevenue } from "@/engines/dcf/engine";
import type { OperatingField, ProjectionHorizon } from "@/engines/shared/projections";
import { annotate, caveatsFor } from "@/workspace/caveats";
import { percent, moneyUnit, projectionStart } from "@/workspace/format";
import { possessive } from "@/workspace/kinds/operating";
import { clearOverride, setHorizon } from "@/workspace/store";
import { assumptionTable, type AssumptionScope } from "@/workspace/tables/assumptions";

const FIELD_NAME: Record<OperatingField, string> = {
  projectionYears: "horizon",
  revenueGrowth: "revenue growth",
  cogsPercent: "cost of revenue",
  sgaPercent: "SG&A",
  rndPercent: "R&D",
  otherOpexPercent: "other operating costs",
  sbcPercent: "stock-based compensation",
  daPercent: "D&A",
  capexPercent: "capital expenditure",
  nwcPercent: "working capital",
  taxRate: "the tax rate",
};

const MODEL_NAME = { dcf: "DCF", lbo: "LBO" } as const;

const list = (items: string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * The operating assumptions, editable. On the Financials tab this is the shared
 * set that every model reads. On a model's tab it is that model's view, and an
 * edit there changes that model alone.
 */
export function AssumptionsExhibit({ scope }: { scope: AssumptionScope }) {
  const { store, results, previousResults, defaults, financials, company, fieldNotes } = useWorkspace();
  const inputs = useWorkspaceState((state) => state.inputs);
  const previous = useWorkspaceState((state) => state.previous);
  const edit = store.getState().edit;

  const lastFiscalYear = financials.annual.incomeStatements.at(-1)?.fiscalYear ?? new Date().getFullYear();
  const startsAt = projectionStart(financials);
  const baseRevenue = projectionBaseRevenue(results.dcfHistoricals);
  // A consolidated captive: these margins are the consolidated company's, and the DCF takes the finance arm's EBITDA out.
  const arm = results.financeArm?.arm ?? null;

  const table = useMemo(
    () => assumptionTable({ inputs, defaults, scope, baseRevenue, lastFiscalYear, startsAt, edit, arm }),
    [inputs, defaults, scope, baseRevenue, lastFiscalYear, startsAt, edit, arm],
  );
  const previousTable = useMemo(
    () => (previous && previousResults ? assumptionTable({ inputs: previous, defaults, scope, baseRevenue, lastFiscalYear, startsAt, edit, arm: previousResults.financeArm?.arm ?? null }) : null),
    [previous, previousResults, defaults, scope, baseRevenue, lastFiscalYear, startsAt, edit],
  );

  const marked = useMemo(() => annotate([table.rows], caveatsFor(company, fieldNotes)), [table.rows, company, fieldNotes]);

  const firstGrowth = table.rows.find((row) => row.key === "revenueGrowth")?.cells?.[0]?.value ?? null;
  const lastGrowth = table.rows.find((row) => row.key === "revenueGrowth")?.cells?.at(-1)?.value ?? null;
  const margin = table.rows.find((row) => row.key === "ebitdaMargin")?.cells?.[0]?.value ?? null;
  // On the DCF tab a captive's projection below opens on its own margin, without the arm's EBITDA: the title gives both.
  const dcfMargin = arm && scope === "dcf" ? (results.dcf[inputs.activeCase].projectedFinancials[0]?.ebitdaMargin ?? null) : null;
  const opening = !arm
    ? `The opening EBITDA margin is ${percent(margin ?? 0)}.`
    : dcfMargin !== null
      ? `The opening consolidated EBITDA margin is ${percent(margin ?? 0)}; without ${possessive(arm)} EBITDA, the DCF's is ${percent(dcfMargin)}.`
      : `The opening consolidated EBITDA margin is ${percent(margin ?? 0)}.`;
  const title =
    firstGrowth !== null && lastGrowth !== null && margin !== null
      ? `Revenue growth is ${percent(firstGrowth)} next year and ${percent(lastGrowth)} in the final forecast year. ${opening}`
      : "Operating assumptions";

  const description =
    scope === "shared"
      ? "These assumptions drive every model. Select a blue figure and choose Edit in Sources, press Enter or type over it."
      : `The ${MODEL_NAME[scope]} runs on the shared assumptions from the Financials tab. Editing one year gives the ${MODEL_NAME[scope]} its own copy of the entire row for all forecast years.`;

  return (
    <Exhibit
      id="assumptions"
      title={title}
      description={description}
      actions={
        scope === "shared" ? (
          <Segmented
            label="Projection horizon"
            value={String(inputs.shared.projectionYears)}
            onChange={(value) => edit((current) => setHorizon(current, Number(value) as ProjectionHorizon))}
            options={[
              { value: "5", label: "5 years" },
              { value: "7", label: "7 years" },
              { value: "10", label: "10 years" },
            ]}
          />
        ) : undefined
      }
      notes={marked.notes}
      source={
        <>
          Source: starting values are derived from the company&apos;s filings; select a figure to see how.
          {inputs.activeCase !== "base" && " The base case is the one edited; the downside and upside move growth two points and the EBITDA margin up to two points either way."}
        </>
      }
    >
      {scope !== "shared" && table.overridden.length > 0 && (
        <div className="mb-3">
          <Notice
            action={
              <TextButton
                onClick={() =>
                  edit((current) => table.overridden.reduce((next, field) => clearOverride(next, scope, field), current))
                }
              >
                Use the shared values
              </TextButton>
            }
          >
            The {MODEL_NAME[scope]} uses its own values for {list(table.overridden.map((field) => FIELD_NAME[field]))}.
            They are underlined with a solid line.
          </Notice>
        </div>
      )}
      <Sheet
        id={`assumptions-${scope}`}
        caption="Operating assumptions"
        unit={moneyUnit()}
        columns={table.columns}
        rows={marked.tables[0]!}
        previousRows={previousTable?.rows}
      />
    </Exhibit>
  );
}
