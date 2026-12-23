// The site rule: no prices, no deadlines and no promised response time. One pattern for every test that watches it:
// a number followed by hours or days, and the soft promises ("muy pronto", "very soon") that say the same without one.
export const responseTime = /\b\d+\s*(h|horas|hours|día|días|day|days)\b|\bmuy pronto\b|\bvery soon\b|\ben breve\b|\ba la brevedad\b|\blo antes posible\b|\bas soon as possible\b|\bshortly\b|\bright away\b|\bde inmediato\b/i;

export const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Every string of a dictionary, however deep, so no copy escapes the rule because no test renders it. */
export function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}
