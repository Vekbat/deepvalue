import { snapshot, research } from "@/terminal/data";
import { METRICS } from "@/components/landing/screen";
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const symbols = Array.from(
    new Set(
      (q.get("symbols") || "")
        .toUpperCase()
        .split(",")
        .map((t) => t.trim()),
    ),
  );
  const detail = q.get("detail") === "1";
  if (symbols.length > (detail ? 4 : 500) || symbols.some((t) => !/^[A-Z0-9.-]{1,12}$/.test(t)))
    return Response.json({ error: "Provide 1–500 symbols, or up to 4 with detail." }, { status: 400 });
  const { rows, ...version } = await snapshot();
  if (q.has("snapshot") && q.get("snapshot") !== version.key)
    return Response.json({ error: "Snapshot changed. Reload to review the new version." }, { status: 409 });
  const byId = new Map(rows.map((r) => [r.ticker, r]));
  const results = await Promise.all(
    symbols.map(async (ticker) => {
      const row = byId.get(ticker);
      if (!row) return { ticker, error: "Outside the saved universe" };
      return { ...row, detail: detail ? await research(ticker) : undefined };
    }),
  );
  return Response.json({
    ...version,
    metrics: METRICS,
    units: "USD, ratios as fractions, multiples in turns. Last FY revenue growth and LTM margins. Saved base cases.",
    results,
  });
}
