/* Helpers for the slice C seeders: the sample data is untyped JSON from assets/data*.js. */
export function text(v: unknown): string {
  return v == null ? '' : String(v);
}

export function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function list(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
}
