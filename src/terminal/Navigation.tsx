import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import Link from "next/link";
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  Columns2,
  FileText,
  Inbox,
  LibraryBig,
  MoreHorizontal,
  PanelsTopLeft,
  Search,
  X,
} from "lucide-react";
import { Wordmark } from "@/components/shell/Wordmark";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import type { ScreenRow } from "./catalog";
import { longDate } from "@/workspace/format";
import { companyMatches } from "./selection";

const icons = {
  Monitor: PanelsTopLeft,
  Compare: Columns2,
  Charts: ChartNoAxesCombined,
  Research: BookOpen,
  Deals: FileText,
  Portfolio: BriefcaseBusiness,
  Inbox,
};
export type Desk = keyof typeof icons;
export const desks = Object.keys(icons) as Desk[];
export type Menu =
  "coverage" | "filters" | "columns" | "save" | "sources" | "more" | "tools" | "replace" | "share" | "basis";
type Navigation = {
  desk: Desk;
  count: number;
  go: (desk: Desk) => void;
  menu: (value: Menu) => void;
};

export function Sheet({
  title,
  children,
  close,
  side = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  side?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = ref.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={"dv-sheet" + (side ? " dv-rail" : "")}
      aria-labelledby="sheet-title"
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <div className="dv-sheet-title">
          <h2 id="sheet-title">{title}</h2>
          <button onClick={close} aria-label="Close dialog">
            <X size={18} />
          </button>
        </div>
        <div className="dv-sheet-content">{children}</div>
      </div>
    </dialog>
  );
}

function DeskButton({ name, desk, count, go }: { name: Desk } & Omit<Navigation, "menu">) {
  const Icon = icons[name];
  const label =
    name === "Compare" && count ? "Compare " + count + (count === 1 ? " company" : " companies") : name;
  return (
    <button aria-pressed={desk === name} aria-label={label} onClick={() => go(name)}>
      <Icon size={16} />
      <span>
        {name}
        {name === "Compare" && count > 0 && <b> {count}</b>}
      </span>
    </button>
  );
}
export function ExtraDesks(props: Navigation) {
  return (
    <div className="dv-extra">
      {desks.slice(2).map((name) => (
        <DeskButton key={name} name={name} {...props} />
      ))}
      <button onClick={() => props.menu("sources")}>
        <LibraryBig size={16} />
        Sources and dates
      </button>
      <Link href="/">
        <PanelsTopLeft size={16} />
        Market map
      </Link>
    </div>
  );
}

type SearchProps = {
  input: RefObject<HTMLInputElement | null>;
  rows: ScreenRow[];
  run: (raw: string) => boolean;
  recent: string[];
  resume?: () => void;
};
function CommandBar({ rows, input, run, recent, resume }: SearchProps) {
  const [text, type] = useState("");
  const [suggest, setSuggest] = useState(false);
  const [active, setActive] = useState(-1);
  type Choice = { label: string; detail?: string; row?: ScreenRow; action?: () => void };
  const choices: Choice[] = text.trim()
    ? companyMatches(rows, text)
        .slice(0, 6)
        .map((row) => ({ label: row.ticker, row, detail: row.name }))
    : [
        ...(resume ? [{ label: "Resume saved screen", action: resume }] : []),
        ...recent.slice(0, 3).flatMap((t) => {
          const row = rows.find((r) => r.ticker === t);
          return row ? [{ label: t, row, detail: row.name }] : [];
        }),
        { label: "Show valuation disagreements", detail: "Monitor" },
        { label: "Compare companies", action: () => run("Compare") },
        { label: "Walt Disney", detail: "Test a peer", action: () => run("DIS") },
        { label: "Specialty chemicals up to 15x", detail: "Screen" },
        { label: "APD financials", detail: "Company" },
        { label: "Chemicals transactions", detail: "Deals" },
      ];
  function submit(choice?: Choice) {
    if (choice?.action) choice.action();
    else if (!run(choice?.label ?? text)) {
      setSuggest(false);
      return;
    }
    type("");
    setActive(-1);
    setSuggest(false);
    input.current?.blur();
  }
  return (
    <form
      className="dv-command"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submit(choices[active]);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSuggest(false);
      }}
    >
      <Search size={16} />
      <input
        ref={input}
        type="text"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        role="combobox"
        aria-label="Command or company"
        aria-autocomplete="list"
        aria-expanded={suggest && choices.length > 0}
        aria-controls={suggest && choices.length > 0 ? "dv-suggestions" : undefined}
        aria-activedescendant={suggest && active >= 0 ? "dv-option-" + active : undefined}
        placeholder="Company or command"
        value={text}
        onChange={(e) => {
          type(e.target.value);
          setActive(-1);
          setSuggest(true);
        }}
        onFocus={() => {
          setSuggest(true);
          setActive(-1);
        }}
        onClick={() => setSuggest(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            e.preventDefault();
            type("");
            setActive(-1);
            setSuggest(false);
            input.current?.blur();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = Math.max(-1, Math.min(choices.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
            setSuggest(true);
            setActive(next);
            document.getElementById("dv-option-" + next)?.scrollIntoView({ block: "nearest" });
          }
        }}
      />
      {!text && <kbd>⌘ K</kbd>}
      <button aria-label="Run command">
        <ArrowRight size={16} />
      </button>
      {suggest && choices.length > 0 && (
        <div className="dv-palette" role="listbox" id="dv-suggestions" aria-label="Companies and commands">
          {choices.map((q, i) => (
            <button
              type="button"
              tabIndex={-1}
              id={"dv-option-" + i}
              role="option"
              aria-selected={active === i}
              key={q.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => submit(q)}
            >
              {q.row && <CompanyLogo ticker={q.row.ticker} name={q.row.name} />}
              <span>{q.label}</span>
              <small>{q.detail}</small>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

export function Header(props: Navigation & SearchProps & { closeDate?: string | null }) {
  const { desk, count, go, menu } = props;
  return (
    <>
      <header className="dv-header">
        <Link className="dv-brand" href="/" aria-label="DeepValue market map">
          <Wordmark />
        </Link>
        {props.closeDate !== undefined && (
          <span className="dv-asof">
            Saved close {props.closeDate ? longDate(props.closeDate) : "· Mixed dates"}
          </span>
        )}
        <CommandBar {...props} />
        <nav className="dv-desktop-nav" aria-label="Terminal">
          {desks.map((name) => (
            <DeskButton key={name} name={name} desk={desk} count={count} go={go} />
          ))}
          <button onClick={() => menu("sources")}>
            <LibraryBig size={16} />
            <span>Sources</span>
          </button>
        </nav>
        <ThemeToggle />
      </header>
      <nav className="dv-mobile-nav" aria-label="Terminal">
        <DeskButton name="Monitor" desk={desk} count={count} go={go} />
        <DeskButton name="Compare" desk={desk} count={count} go={go} />
        <button onClick={() => menu("save")}>
          <Bookmark size={16} />
          Saved
        </button>
        <button aria-pressed={desk !== "Monitor" && desk !== "Compare"} onClick={() => menu("more")}>
          <MoreHorizontal size={16} />
          More
        </button>
      </nav>
    </>
  );
}
