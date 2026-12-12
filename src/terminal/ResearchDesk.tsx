"use client";

import { useEffect, useState } from "react";
import type { ScreenRow } from "@/components/landing/screen";
import { baskets, STEPS, STEP_LABEL, validatePlan, type ResearchPlan } from "@/ai/researchPlan";
import { modelName } from "@/ai/modelName";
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
        Paste excerpts from two filings or earnings releases. Text stays in this tab and clears when you leave the desk.
        Matches are literal excerpts. Changes in wording need analyst review.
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
      <summary>Saved Claude extraction · Example announcement</summary>
      <p>
        {modelName(saved.model)} · Saved {saved.savedOn} · Fictional training example. Verified fields from this
        recorded response are shown below. No live request.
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

type Props = { rows: ScreenRow[]; selected: string; version: string };

export function ResearchDesk({ rows, selected, version }: Props) {
  const [draft, setDraft] = useState<ResearchPlan>({
    symbols: selected === "APD" ? ["APD", "LIN"] : [selected],
    frequency: "annual",
    industry: null,
    steps: ["history", "peers", "filings"],
  });
  const [scope, setScope] = useState(draft.symbols.join(" "));
  const [study, publish] = useState<Study | null>(null);
  const [busy, setBusy] = useState("");
  const [error, fail] = useState("");
  const [question, ask] = useState("");
  const [enabled, enable] = useState(false);
  const [proposal, setProposal] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/ai/research", { signal: abort.signal })
      .then((r) => r.json())
      .then((response) => enable(response.enabled === true))
      .catch(() => {});
    return () => abort.abort();
  }, []);
  const universe = new Set(rows.filter((r) => r.state !== "closed").map((r) => r.ticker));
  function change(plan: ResearchPlan, model = "") {
    setDraft(plan);
    setScope(plan.symbols.join(" "));
    setProposal(model);
    publish(null);
    fail("");
  }
  async function propose() {
    setBusy("Requesting a proposal from Claude…");
    fail("");
    try {
      const response = await fetch("/api/ai/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, confirmPaid: true }),
      });
      const data = await response.json();
      const plan = validatePlan(data.plan, universe);
      if (!response.ok || !plan) return fail(data.error ?? "Unsupported proposal. Select tickers and tools below.");
      change(plan, data.model);
    } catch {
      fail("No proposal received. Choose tickers and tools below.");
    } finally {
      setBusy("");
    }
  }
  async function run() {
    publish(null);
    const plan = validatePlan(
      {
        ...draft,
        symbols: scope
          .toUpperCase()
          .trim()
          .split(/[\s,]+/),
      },
      universe,
    );
    if (!plan) return fail("Choose one to four distinct covered tickers and at least one task.");
    fail("");
    setBusy("Reading saved disclosures…");
    try {
      const params = new URLSearchParams({ detail: "1", symbols: plan.symbols.join(","), snapshot: version });
      const response = await fetch("/api/terminal?" + params);
      if (response.status === 409) return fail("The snapshot changed. Reload before running this review.");
      if (!response.ok) throw Error();
      const data = await response.json();
      if (
        data.key !== version ||
        data.results.length !== plan.symbols.length ||
        !plan.symbols.every((s, i) => data.results[i]?.detail?.ticker === s && data.results[i].ticker === s)
      )
        throw Error();
      publish({ companies: data.results, plan, key: data.key, date: data.date });
    } catch {
      fail("Could not verify all requested filings. Check the symbols or retry.");
    } finally {
      setBusy("");
    }
  }
  return (
    <main className="rd-desk">
      <div className="dv-eyebrow">Research / saved coverage</div>
      <h1>Compare company disclosures</h1>
      <p>
        Choose a starting group or enter up to four tickers. Review the scope before running the calculations. Industry
        baskets suggest candidates for diligence. They do not establish exposure to a theme.
      </p>
      {enabled && (
        <details>
          <summary>Ask Claude to propose a research plan</summary>
          <p>
            Only this question is sent to Anthropic. Keep it free of confidential information. Each request uses paid
            API credits.
          </p>
          <div className="dv-tools">
            <input
              aria-label="Research question for Claude"
              value={question}
              maxLength={600}
              onChange={(e) => ask(e.target.value)}
              placeholder="Compare electronic materials margins and transactions"
            />
            <button onClick={propose} disabled={!!busy || question.trim().length < 5}>
              Send paid request
            </button>
          </div>
        </details>
      )}
      <fieldset disabled={!!busy}>
        <div className="dv-buttons">
          {baskets.map((b) => (
            <button
              key={b.name}
              onClick={() => change({ ...draft, symbols: [...b.symbols], industry: b.industry, steps: [...STEPS] })}
            >
              {b.name}
            </button>
          ))}
        </div>
        {proposal && (
          <p className="dv-note">Proposed by {modelName(proposal)}. Review and edit the scope before running.</p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <div className="dv-tools">
            <label>
              Tickers
              <input
                value={scope}
                maxLength={60}
                onChange={(e) => {
                  fail("");
                  setScope(e.target.value);
                  publish(null);
                  setProposal("");
                }}
              />
            </label>
            <select
              aria-label="Reporting frequency"
              value={draft.frequency}
              onChange={(e) =>
                change({ ...draft, symbols: scope.split(" "), frequency: e.target.value as ResearchPlan["frequency"] })
              }
            >
              <option value="annual">Fiscal years</option>
              <option value="quarterly">Fiscal quarters</option>
            </select>
            {draft.industry && (
              <select
                aria-label="Deal industry"
                value={draft.industry}
                onChange={(e) =>
                  change({ ...draft, symbols: scope.split(" "), industry: e.target.value as ResearchPlan["industry"] })
                }
              >
                {["Chemicals", "Hardware and semiconductors", "Utilities", "Oil and gas"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            )}
          </div>
          <div className="rd-steps">
            {STEPS.map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={draft.steps.includes(key)}
                  onChange={(e) =>
                    change({
                      ...draft,
                      symbols: scope.split(" "),
                      industry: key === "transactions" ? (e.target.checked ? "Chemicals" : null) : draft.industry,
                      steps: e.target.checked ? [...draft.steps, key] : draft.steps.filter((s) => s !== key),
                    })
                  }
                />
                {STEP_LABEL[key]}
              </label>
            ))}
          </div>
          <div className="dv-tools">
            <button type="submit" className="dv-primary">
              Run review
            </button>
            <small>Saved data only · No API spend</small>
          </div>
        </form>
      </fieldset>
      <div role="status">{busy}</div>
      {error && (
        <p role="alert" className="dv-warn">
          {error}
        </p>
      )}
      {study && <ResearchEvidence study={study} />}
      <PassageReview />
      <SavedReading />
    </main>
  );
}
