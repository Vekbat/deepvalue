import { useCallback, useState, type ReactNode } from "react";
import { usePageRequest } from "@/components/ui/usePageRequest";
import { loadCompanies, type Company, type Scope } from "./linkedResearch";
import { staleSnapshot } from "./inspectorView";

type Props = Scope & { children: (companies: Company[]) => ReactNode };

export function SavedFilings(props: Props) {
  const [attempt, retry] = useState(0);
  if (!props.symbols.length) return <p>Choose a company to see saved filings.</p>;
  // A new selection never paints a frame of the previous company's figures.
  const key = [props.version, props.date, props.symbols.join(","), attempt].join("/");
  return <Request key={key} {...props} retry={() => retry((n) => n + 1)} />;
}

function Request({ rows, symbols, version, date, children, retry }: Props & { retry: () => void }) {
  const [companies, setCompanies] = useState<Company[]>();
  const [error, fail] = useState("");
  const ids = symbols.join(",");
  // Cancelled when the Terminal is left, before WebKit can stop it mid-navigation (usePageRequest).
  usePageRequest(useCallback((signal: AbortSignal) =>
    loadCompanies({ rows, symbols: ids.split(","), version, date }, signal)
      .then((result) => {
        if (!signal.aborted) setCompanies(result);
      })
      .catch((e) => {
        if (!signal.aborted) fail(e instanceof Error ? e.message : "Could not read the saved filings.");
      }), [rows, ids, version, date]));
  if (error)
    return (
      <div className="dv-tools">
        <p role="alert" className="dv-warn">
          {error}
        </p>
        {error === staleSnapshot ? (
          <button onClick={() => location.reload()}>Reload Terminal</button>
        ) : (
          <button onClick={retry}>Retry</button>
        )}
      </div>
    );
  return companies ? children(companies) : <p role="status">Reading saved filings…</p>;
}
