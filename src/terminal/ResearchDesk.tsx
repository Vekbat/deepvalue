"use client";

import { usePageAction, usePageRequest } from "@/components/ui/usePageRequest";
import { useCallback, useRef, useState } from "react";
import { longDate } from "@/workspace/format";
import { Sheet } from "./Navigation";
import { SavedFilings } from "./SavedFilings";
import { loadCompanies, researchSymbols, reviewReplacement, type LinkedDesk } from "./linkedResearch";
import { staleSnapshot } from "./inspectorView";
import { baskets, STEPS, STEP_LABEL, validatePlan, type ResearchPlan } from "@/ai/researchPlan";
import { AI_LABEL } from "@/ai/modelName";
import { savedExtraction } from "@/ai/saved";
import { FIGURE_LABEL } from "@/ai/dealResult";
import { comparePassages, PASSAGES } from "./researchData";
import { ResearchEvidence, type Study } from "./ResearchEvidence";
import "./research.css";

function PassageReview() {
  const [prior, setPrior] = useState("");
  const [current, setCurrent] = useState("");
  const [topic, filter] = useState<keyof typeof PASSAGES>("Risk");
  const [query, search] = useState("");
  const matches = comparePassages(prior, current, topic, query);
  return (
    <details>
      <summary>Compare disclosure language · Risks, guidance and demand</summary>
      <p>
        Paste excerpts from two filings or earnings releases. Text stays in this tab and clears when you leave the
        desk. Matches are literal excerpts. Changes in wording need analyst review.
      </p>
      <div className="rd-paste">
        <label>
          Prior text
          <textarea maxLength={150000} value={prior} onChange={(e) => setPrior(e.target.value)} />
        </label>
        <label>
          Current text
          <textarea maxLength={150000} value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
      </div>
      <div className="dv-tools">
        {(Object.keys(PASSAGES) as (keyof typeof PASSAGES)[]).map((k) => (
          <button key={k} aria-pressed={topic === k} onClick={() => filter(k)}>
            {k}
          </button>
        ))}
        <input
          aria-label="Filter disclosure excerpts"
          placeholder="Search excerpts"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {prior || current ? (
        <p role="status">
          {matches.length} matches · First 40 shown by sentence or line, ignoring changes in case and spacing.
        </p>
      ) : null}
      {matches.slice(0, 40).map((m, i) => (
        <p key={i}>
          <b>
            {m.label} · §{m.number}{" "}
          </b>{" "}
          {m.quote}
        </p>
      ))}
    </details>
  );
}

function SavedReading() {
  const saved = savedExtraction();
  return saved ? (
    <details>
      <summary>Saved AI extraction · Example announcement</summary>
      <p>
        {AI_LABEL} · Saved {longDate(saved.savedOn)} · Fictional training example. Verified fields from this recorded response
        are shown below. No live request.
      </p>
      <div className="rd-source">
        {saved.checked.figures.map((f) => (
          <div key={f.field}>
            <b>
              {FIGURE_LABEL[f.field]} · {f.status === "verified" ? f.value : "—"}
            </b>
            <span>{f.quote ?? "No evidence"}</span>
          </div>
        ))}
      </div>
      <details>
        <summary>Original example text</summary>
        <p>{saved.text}</p>
      </details>
    </details>
  ) : null;
}

type Completed = { study: Study; proposed: boolean };

export function ResearchDesk({ rows, symbols, version, date, onSymbolsChange }: LinkedDesk) {
  const [completed, setCompleted] = useState<Completed | null>(null);
  const [enabled, enable] = useState(false);
  usePageRequest(useCallback((signal: AbortSignal) => {
    return fetch("/api/ai/research", { signal })
      .then((r) => r.json())
      .then((response) => {
        if (!signal.aborted) enable(response.enabled === true);
      })
      .catch(() => {});
  }, []));

  const ids = symbols.join(",");
  const applied =
    completed &&
    completed.study.key === version &&
    completed.study.date === date &&
    completed.study.plan.symbols.join(",") === ids
      ? completed
      : null;
  return (
    <main className="rd-desk">
      <div className="rd-heading">
        <h1>Compare company disclosures</h1>
        <small>Saved data only · No API spend{date && " · Close " + longDate(date)}</small>
      </div>
      <Review
        key={[version, date, ids].join("/")}
        rows={rows}
        symbols={symbols}
        version={version}
        date={date}
        applied={applied}
        enabled={enabled}
        onReviewed={(result) => {
          setCompleted(result);
          const next = result.study.plan.symbols;
          if (next.join(",") !== ids) onSymbolsChange(next);
        }}
      />
      <PassageReview />
      <SavedReading />
    </main>
  );
}

type ReviewProps = Omit<LinkedDesk, "onSymbolsChange"> & {
  applied: Completed | null;
  enabled: boolean;
  onReviewed: (result: Completed) => void;
};

function Review({ rows, symbols, version, date, applied, enabled, onReviewed }: ReviewProps) {
  const original: ResearchPlan = applied?.study.plan ?? {
    symbols,
    frequency: "annual",
    industry: null,
    steps: ["history", "peers", "filings"],
  };
  const [draft, setDraft] = useState(original);
  const [scope, setScope] = useState(symbols.join(" "));
  const [edited, setEdited] = useState(false);
  const [proposal, setProposal] = useState(applied?.proposed ?? false);
  const [busy, setBusy] = useState("");
  const [error, fail] = useState("");
  const [question, ask] = useState("");
  const [replacement, replace] = useState<ReturnType<typeof reviewReplacement>>(null);
  const request = usePageAction();
  const options = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const universe = new Set(rows.filter((r) => r.state !== "closed").map((r) => r.ticker));
  const names = researchSymbols(scope);
  const changesNames = names.join(",") !== symbols.join(",");
  function change(plan: ResearchPlan, text = scope, proposed = proposal) {
    setDraft(plan);
    setScope(text);
    setProposal(proposed);
    setEdited(true);
    fail("");
  }
  function cancelEdits() {
    replace(null);
    setScope(symbols.join(" "));
    setDraft(original);
    setProposal(applied?.proposed ?? false);
    setEdited(false);
    fail("");
  }
  function start(message: string, action: (signal: AbortSignal) => Promise<void>) {
    setBusy(message);
    fail("");
    request(async (signal) => {
      const finish = () => setBusy("");
      signal.addEventListener("abort", finish, { once: true });
      try {
        await action(signal);
      } finally {
        signal.removeEventListener("abort", finish);
        if (!signal.aborted) finish();
      }
    });
  }
  function propose() {
    start("Requesting a research plan…", async (signal) => {
      try {
        const response = await fetch("/api/ai/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, confirmPaid: true }),
          signal,
        });
        const data = await response.json();
        if (signal.aborted) return;
        const plan = validatePlan(data.plan, universe);
        if (!response.ok || !plan) return fail(data.error ?? "Unsupported proposal. Select tickers and tasks.");
        change(plan, plan.symbols.join(" "), true);
        if (options.current) options.current.open = true;
        field.current?.scrollIntoView({ block: "center" });
      } catch {
        if (!signal.aborted) fail("No proposal received. Choose tickers and tasks.");
      }
    });
  }
  function run(requested = names) {
    if (busy) return;
    const choice = reviewReplacement(symbols, requested);
    if (choice && requested.every((t) => universe.has(t))) {
      replace(choice);
      return;
    }
    const plan = validatePlan({ ...draft, symbols: requested }, universe);
    if (!plan) return fail("Choose one to four distinct covered tickers and at least one task.");
    setEdited(true);
    start("Reading saved disclosures…", async (signal) => {
      try {
        const companies = await loadCompanies({ rows, symbols: plan.symbols, version, date }, signal);
        if (signal.aborted) return;
        setEdited(false);
        setScope(plan.symbols.join(" "));
        if (options.current) options.current.open = false;
        onReviewed({ study: { companies, plan, key: version, date }, proposed: proposal });
      } catch (e) {
        if (!signal.aborted)
          fail(e instanceof Error ? e.message : "Could not verify all requested filings. Try again.");
      }
    });
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
        aria-label="Review saved companies"
      >
        <fieldset disabled={!!busy}>
          <div className="rd-controls">
            <label>
              Tickers
              <input
                ref={field}
                value={scope}
                maxLength={60}
                placeholder="Up to four tickers"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                autoCapitalize="characters"
                aria-invalid={!!error && edited}
                aria-describedby={error ? "rd-error" : undefined}
                onChange={(e) => change(draft, e.target.value)}
              />
            </label>
            <select
              aria-label="Reporting frequency"
              value={draft.frequency}
              onChange={(e) => change({ ...draft, frequency: e.target.value as ResearchPlan["frequency"] })}
            >
              <option value="annual">Fiscal years</option>
              <option value="quarterly">Fiscal quarters</option>
            </select>
            <button type="submit" className="dv-primary">
              Run review
            </button>
          </div>
          {proposal && (
            <p className="dv-note">
              Plan proposed by {AI_LABEL}. {edited && "Review the tickers and tasks before running."}
            </p>
          )}
          {edited && !busy && (
            <div className="rd-pending">
              <small>
                {changesNames
                  ? "Running this review updates the Terminal comparison."
                  : "Run the review to apply these changes."}
              </small>
              <button type="button" onClick={cancelEdits}>
                Cancel edits
              </button>
            </div>
          )}
        </fieldset>
      </form>
      <div role="status">{busy}</div>
      {error && (
        <div className="dv-tools">
          <p id="rd-error" role="alert" className="dv-warn">
            {error}
          </p>
          {error === staleSnapshot && <button onClick={() => location.reload()}>Reload Terminal</button>}
        </div>
      )}
      <div aria-busy={!!busy}>
        {!edited &&
          (applied ? (
            <ResearchEvidence study={applied.study} />
          ) : (
            <SavedFilings rows={rows} symbols={symbols} version={version} date={date}>
              {(companies) => (
                <ResearchEvidence
                  study={{ companies, key: version, date, plan: { ...draft, steps: ["history"] } }}
                  preview
                />
              )}
            </SavedFilings>
          ))}
      </div>
      <details ref={options} className="rd-options">
        <summary>Review options · {draft.steps.length} tasks and example groups</summary>
        <fieldset disabled={!!busy}>
          <div className="rd-steps">
            {STEPS.map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={draft.steps.includes(key)}
                  onChange={(e) =>
                    change({
                      ...draft,
                      industry: key === "transactions" ? (e.target.checked ? "Chemicals" : null) : draft.industry,
                      steps: e.target.checked ? [...draft.steps, key] : draft.steps.filter((s) => s !== key),
                    })
                  }
                />
                {STEP_LABEL[key]}
              </label>
            ))}
          </div>
          {draft.industry && (
            <label>
              Deal industry
              <select
                aria-label="Deal industry"
                value={draft.industry}
                onChange={(e) => change({ ...draft, industry: e.target.value as ResearchPlan["industry"] })}
              >
                {["Chemicals", "Hardware and semiconductors", "Utilities", "Oil and gas"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          <p>
            Load a starting group and review its companies. Industry membership alone does not establish exposure.
          </p>
          <div className="dv-buttons">
            {baskets.map((b) => (
              <button
                key={b.name}
                onClick={() =>
                  change(
                    { ...draft, symbols: [...b.symbols], industry: b.industry, steps: [...STEPS] },
                    b.symbols.join(" "),
                    false,
                  )
                }
              >
                {b.name}
              </button>
            ))}
          </div>
        </fieldset>
      </details>
      {enabled && (
        <details>
          <summary>Ask AI to propose a research plan</summary>
          <p>
            Only this question is sent to the AI provider. Keep it free of confidential information. Each request uses
            paid API credits.
          </p>
          <div className="dv-tools">
            <input
              aria-label="Research question for AI"
              value={question}
              maxLength={600}
              onChange={(e) => ask(e.target.value)}
              disabled={!!busy}
              placeholder="Compare electronic materials margins and transactions"
            />
            <button onClick={propose} disabled={!!busy || question.trim().length < 5}>
              Send paid request
            </button>
          </div>
        </details>
      )}
      {replacement && (
        <Sheet
          title={
            replacement.incoming
              ? "Which company should " + replacement.incoming + " replace?"
              : "Which company should be left out of this review?"
          }
          close={cancelEdits}
        >
          <div className="dv-buttons">
            {replacement.choices.map(({ ticker, symbols: next }) => (
              <button
                key={ticker}
                onClick={() => {
                  replace(null);
                  setScope(next.join(" "));
                  run(next);
                }}
              >
                {(replacement.incoming ? "Replace " : "Leave out ") + ticker}
              </button>
            ))}
            <button onClick={cancelEdits}>Cancel</button>
          </div>
        </Sheet>
      )}
    </>
  );
}
