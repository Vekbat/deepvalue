/** Throws the one error, or a single error naming all of them, so one attempt shows everything there is to fix. */
export function failTogether(errors: readonly unknown[]) {
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, errors.length + " inputs failed: " +
    errors.map(e => e instanceof Error ? e.message : String(e)).join("; "));
}

/** Runs every task at once and, where any failed, reports every failure. */
export async function together<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  const settled = await Promise.allSettled(tasks.map(async task => task()));
  failTogether(settled.flatMap(r => r.status === "rejected" ? [r.reason as unknown] : []));
  return settled.map(r => (r as PromiseFulfilledResult<T>).value);
}
