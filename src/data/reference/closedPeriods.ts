/** Weekly price labels are week starts. A monthly label carries no information about the final trading day. */
export function periodClosed(label: string, asOf: string | null | undefined): boolean {
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(Date.parse(asOf)) ||
      new Date(asOf).toISOString().slice(0, 10) !== asOf) return false;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(label)) return label < asOf.slice(0, 7);
  return /^\d{4}-\d{2}-\d{2}$/.test(label) && Date.parse(label) + 6 * 86400000 <= Date.parse(asOf)
    && new Date(label).toISOString().slice(0, 10) === label;
}
