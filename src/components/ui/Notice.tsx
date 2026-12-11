import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

type Tone = "info" | "warning" | "error";

const TONE: Record<Tone, { box: string; icon: typeof Info; label: string }> = {
  info: { box: "border-rule-strong bg-panel text-ink", icon: Info, label: "Note" },
  warning: { box: "border-warning bg-warning-tint text-ink", icon: TriangleAlert, label: "Warning" },
  error: { box: "border-error bg-error-tint text-ink", icon: CircleAlert, label: "Error" },
};

const ICON_COLOR: Record<Tone, string> = { info: "text-ink-2", warning: "text-warning", error: "text-error" };

/**
 * Something the reader needs to know about the figures beside it. The icon and wording carry the tone, not colour alone.
 * A long word in it (an XBRL tag, an accession number, an address) wraps anywhere rather than push the page wider on a phone.
 */
export function Notice({ tone = "info", children, action }: { tone?: Tone; children: ReactNode; action?: ReactNode }) {
  const { box, icon: Icon, label } = TONE[tone];
  return (
    <div role={tone === "error" ? "alert" : "note"} className={`flex items-start gap-2.5 rounded-control border px-3 py-2 ${box}`}>
      <Icon aria-label={label} size={15} strokeWidth={1.75} className={`mt-0.5 shrink-0 ${ICON_COLOR[tone]}`} />
      <div className="min-w-0 flex-1 leading-normal [overflow-wrap:anywhere]">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** A plain button for an action beside some text. */
export function TextButton({ onClick, submit, disabled, children }: { onClick?: () => void; submit?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type={submit ? "submit" : "button"}
      onClick={onClick}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      className="h-7 rounded-control border border-field-border bg-paper px-2.5 font-semibold text-ink hover:bg-panel-strong active:bg-rule disabled:cursor-default disabled:border-rule disabled:text-ink-3 disabled:hover:bg-paper"
    >
      {children}
    </button>
  );
}
