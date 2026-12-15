export const dayOf = (sec: number) =>
  new Date((sec + 28800) * 1000).toISOString().slice(0, 10);
export const display = (sec: number) =>
  new Date((sec + 28800) * 1000).toISOString().slice(0, 16).replace("T", " ");
export const days = (a: string, b: string) =>
  Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
export function shift(day: string, months: number) {
  const d = new Date(day);
  const n = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(
    Math.min(
      n,
      new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
      ).getUTCDate(),
    ),
  );
  return d.toISOString().slice(0, 10);
}
export function grid(month: string) {
  const first = month + "-01";
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  return Array.from(
    { length: offset + days(shift(first, 1), first) },
    (_, i) =>
      i < offset ? "" : month + "-" + String(i - offset + 1).padStart(2, "0"),
  );
}
