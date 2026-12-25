/** A fresh identity boundary for all patient-specific components. */
export function patientProfileKey(userId: string | undefined, linkedId: string | null) {
  return JSON.stringify([userId ?? null, linkedId ?? null]);
}
export function matchesPatientScope(patient: { id: string; created_by: string; hospital_id?: string | null }, userId: string, linkedId: string | null): boolean {
  return linkedId ? patient.id === linkedId : patient.created_by === userId && patient.hospital_id == null;
}
export function onlyPatientRows<T extends { patient_id: string }>(rows: T[] | null, patientId: string): T[] {
  if ((rows ?? []).some(row => row.patient_id !== patientId)) throw new Error("Records do not match the selected profile.");
  return rows ?? [];
}
export function viewPermissions(raw: unknown): { view: true; upload: boolean; appointments: boolean } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  return value.view === true ? { view: true, upload: value.upload === true, appointments: value.appointments === true } : null;
}
export function matchesSummary(summary: { patientId?: unknown } | null, patientId: string): boolean {
  return summary === null || summary.patientId === patientId;
}
