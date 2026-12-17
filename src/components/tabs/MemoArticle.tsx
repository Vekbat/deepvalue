import type { ReactNode } from "react";
import type { Memo } from "@/ai/memo";
import { memoScale, type MemoSegment } from "@/ai/memoText";

/**
 * A figure as the memo states it, with the scale written after it ("$1,340 million"): what selecting it shows and
 * says, the same amount Cited figures lists for it (memoCitations).
 */
export function memoAmount(segments: MemoSegment[], index: number): string {
  const segment = segments[index]!;
  const next = segments[index + 1];
  return segment.text + (next?.kind === "text" ? memoScale(next.text) : "");
}

// Keep a figure, its scale and adjacent punctuation together on narrow screens.
export function renderMemoProse(segments: MemoSegment[], figure: (part: Extract<MemoSegment, { kind: "figure" }>, index: number) => ReactNode) {
  const output: ReactNode[] = [];
  let carried = 0;
  segments.forEach((part, i) => {
    if (part.kind === "text") {
      output.push(part.text.slice(carried).replace(/\b([A-Z]{1,3}) \/ ([A-Z]{1,6})\b/g, "$1\u00a0/\u00a0$2"));
      carried = 0;
      return;
    }
    const next = segments[i + 1];
    const rest = next?.kind === "text" ? next.text : "";
    const scale = memoScale(rest);
    const tail = scale + (rest.slice(scale.length).match(/^[.,;:)\]%]+/)?.[0] ?? "");
    carried = tail.length;
    output.push(<span key={i} className="whitespace-nowrap">{figure(part, i)}{tail}</span>);
  });
  return output;
}

export function MemoArticle({ memo, prose }: { memo: Memo; prose: (text: string, id: string) => ReactNode }) {
  return (
    <article className="max-w-[78ch] text-lead leading-relaxed text-ink [overflow-wrap:anywhere]">
      <p className="text-[1.0625rem] leading-relaxed">{prose(memo.summary, "summary")}</p>
      {memo.sections.map((section, i) => (
        <section key={i} className="mt-6">
          <h3 className="text-head font-semibold leading-snug">{prose(section.heading, "heading-" + i)}</h3>
          {section.paragraphs.map((p, j) => (
            <p key={j} className="mt-2">{prose(p, "section-" + i + "-" + j)}</p>
          ))}
        </section>
      ))}
      {memo.caveats.length > 0 && (
        <section className="mt-6 border-t border-rule pt-3 text-ink-2">
          <h3 className="font-semibold text-ink">Before relying on this</h3>
          {memo.caveats.map((c, i) => <p key={i} className="mt-1">{prose(c, "caveat-" + i)}</p>)}
        </section>
      )}
    </article>
  );
}
