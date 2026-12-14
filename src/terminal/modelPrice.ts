// Fractional-year discounting uses the host's pow. Its last bits can differ
// between macOS and Linux. Use the same serialized value for the headline,
// attribution and dependent gaps. Quotes and model inputs keep full precision.
export function screenModelPrice(value: number): number;
export function screenModelPrice(value: number | null): number | null;
export function screenModelPrice(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value)) throw Error("Invalid model price per share");
  // Extremely large modeled prices (e.g. a stress on the share count)
  // need more than 12 significant digits to keep sub-cent accuracy.
  const serialized = Number(Math.abs(value) >= 1e5 ? value.toFixed(8) : value.toPrecision(12));
  if (Math.abs(value - serialized) >= 1e-7) throw Error("Insufficient precision for model price per share");
  return serialized;
}
