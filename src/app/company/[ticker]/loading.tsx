/** Shown while a company's filings are fetched: the shell, with the table's shape where the table will be. */
export default function Loading() {
  const rows = [44, 68, 52, 60, 36, 72, 48, 64, 40, 56, 66, 46];
  return (
    <div className="grid h-dvh grid-cols-[14.5rem_minmax(0,1fr)_18.75rem] max-[73.75rem]:grid-cols-[14.5rem_minmax(0,1fr)] max-[47.5rem]:grid-cols-1">
      <div className="bg-shell max-[47.5rem]:h-24" />
      <div className="flex min-w-0 flex-col">
        <div className="h-16 shrink-0 bg-shell" />
        <div role="status" aria-label="Loading the company's filings" className="px-6 pt-5">
          <div className="border-t border-ink pt-3">
            <div className="h-5 w-[min(34rem,80%)] bg-panel-strong" />
            <div className="mt-5 space-y-0">
              {rows.map((width, i) => (
                <div key={i} className="flex h-[1.625rem] items-center border-b border-rule">
                  <div className="h-2.5 bg-panel-strong" style={{ width: `${width / 4}%` }} />
                  <div className="ml-auto flex gap-6">
                    {[0, 1, 2, 3, 4].map((column) => (
                      <div key={column} className="h-2.5 w-12 bg-panel" />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="border-l border-rule bg-panel max-[73.75rem]:hidden" />
    </div>
  );
}
