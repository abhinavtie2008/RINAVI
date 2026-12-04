const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * A timestamp from the API as `YYYY-MM-DD` in the viewer's own time zone.
 *
 * The API sends UTC instants (`...Z`). Slicing the first ten characters gave
 * the UTC date, which is the previous or next calendar day for a citizen in
 * India for several hours each day. A bare date has no time to shift and is
 * returned as it came, and an unparseable value falls back to its first ten
 * characters rather than showing "NaN-NaN-NaN".
 */
export function localIsoDate(value: string): string {
  if (DATE_ONLY.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
