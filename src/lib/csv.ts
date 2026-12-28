export function escapeCsvCell(value: unknown): string {
  const raw = value == null ? "" : String(value);
  const formulaLike = typeof value === "string" && /^[\u0000-\u0020]*[=+\-@]/.test(raw);
  const safe = formulaLike ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}