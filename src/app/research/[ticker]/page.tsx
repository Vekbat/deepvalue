import { memoSegments } from "@/ai/memoText";
import { PlainPage } from "@/components/shell/PlainPage";
import { MemoArticle, renderMemoProse } from "@/components/tabs/MemoArticle";
import { universeEntry } from "@/data/universe";
import { longDate } from "@/workspace/format";
import { researchFor } from "@/workspace/research";
import type { FigureSource } from "@/workspace/store";

const link = "inline-flex min-h-11 items-center font-semibold text-claret underline underline-offset-2 hover:no-underline";

function OriginalSource({ source }: { source?: FigureSource }) {
  if (!source) return null;
  switch (source.kind) {
    case "derived":
    case "model": return <>{source.formula}</>;
    case "market": return <>{source.source} · {longDate(source.asOf)}</>;
    case "input": return <>{source.basis}</>;
    case "entry":
    case "stored": return <>{source.note}</>;
    case "estimated": return <>Estimate · {source.formula} {source.caveat}</>;
    case "missing": return <>{source.reason}</>;
    case "document": return <>{source.fileName} · {source.location} · {source.label} · “{source.quote}” {source.note}</>;
    case "reported": return (
      <>
        <a className="text-claret underline" href={source.url}>{source.form} · {source.accession}</a>
        {" · "}{source.tag} · Filed {longDate(source.filed)} · {source.start && longDate(source.start) + " to "}{longDate(source.end)} {source.note}
      </>
    );
  }
}

export const metadata = { title: "Reviewed research · DeepValue" };

export default async function ResearchPage({ params }: { params: Promise<{ ticker: string }> }) {
  const ticker = (await params).ticker.toUpperCase();
  const research = await researchFor(ticker).catch(() => null);
  if (!research) return (
    <PlainPage>
      <h1 className="text-title font-semibold">Reviewed research unavailable</h1>
      <p className="mt-2 text-ink-2">There is no verified historical evidence for this issuer.</p>
    </PlainPage>
  );
  const { row, memo, savedOn } = research;
  const prose = (text: string) => renderMemoProse(memoSegments(text, row), segment => {
    const fact = row.facts[segment.fact!];
    return (
      <a href={"#fact-" + segment.fact} className="cell cell-inline figures underline underline-offset-2" data-source={fact.source?.kind}
        aria-label={segment.text + " · " + fact.label + ". See original evidence."}>
        {segment.text}
      </a>
    );
  });
  return (
    <PlainPage>
      <div id="research" className="max-w-[88ch] border-t border-ink [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 py-2 font-semibold text-claret">
          <span>Reviewed research · {row.company} ({ticker})</span>
          {universeEntry(ticker)?.cik === row.cik && (
            <a className={link} href={`/company/${ticker}?view=memo`}>Current memo</a>
          )}
        </div>
        <h1 className="text-title font-semibold leading-tight">{prose(memo.headline)}</h1>
        <p className="mt-2 mb-5 text-ink-2">
          Saved AI memo · Reviewed by AI · Price on {longDate(row.asOf)} · Saved {longDate(savedOn)}
          <br />This historical analysis uses the original model evidence. Later updates and your edits are excluded.
        </p>
        <MemoArticle memo={memo} prose={prose} />
        <h2 className="mt-8 border-t border-ink pt-3 text-head font-semibold">Cited figures ({row.citations.length})</h2>
        <ol className="mt-2">
          {row.citations.map(({ fact, amount }, i) => (
            <li key={i} className="border-t border-rule">
              <a className="flex min-h-11 items-center justify-between gap-4 py-2 hover:bg-panel" href={"#fact-" + fact}>
                <span>{row.facts[fact].label}</span>
                <span className="figures shrink-0 font-semibold text-claret">{amount}</span>
              </a>
            </li>
          ))}
        </ol>
        <h2 className="mt-6 border-t border-ink py-3 text-head font-semibold">Original evidence · {longDate(row.asOf)}</h2>
        <dl>
          {row.facts.map((fact, i) => (
            <div id={"fact-" + i} key={i} tabIndex={-1} className="scroll-mt-3 border-t border-rule py-3 target:bg-claret-tint">
              <dt className="font-semibold">{fact.label}</dt>
              <dd>{fact.value}</dd>
              {fact.source && <dd className="mt-1 text-ink-2"><OriginalSource source={fact.source} /></dd>}
            </div>
          ))}
        </dl>
        <a className={link} href="#research">Back to research</a>
      </div>
    </PlainPage>
  );
}
