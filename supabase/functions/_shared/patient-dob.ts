// A DOB is a calendar date, not a timestamp. Unknown is never a synthetic age.
export const todayDate = (now = new Date()) => now.toISOString().slice(0, 10);

export function validDob(value: unknown, today = todayDate()): value is string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000') || value > today) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function ageFromDob(value: unknown, today = todayDate()): number | null {
  if (!validDob(value, today)) return null;
  return Number(today.slice(0, 4)) - Number(value.slice(0, 4)) - Number(today.slice(5) < value.slice(5));
}

export function dobLabel(value: unknown): string {
  return validDob(value) ? value : 'Not provided';
}

export function ageLabel(value: unknown): string {
  const age = ageFromDob(value);
  return age === null ? 'Unknown' : `${age} yrs`;
}
