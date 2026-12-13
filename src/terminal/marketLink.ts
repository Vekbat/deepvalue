import { initial } from "./filters";

/** The Terminal's shared-screen format. Explicit members work for any mix of
 * sectors and avoid substring matches on short tickers such as A or V. */
export function terminalHref(symbols: string[]): string {
  const screen = { selected: symbols[0], filter: { ...initial, scope: "All companies", symbols } };
  return `/terminal?${new URLSearchParams({ screen: JSON.stringify(screen) })}`;
}
