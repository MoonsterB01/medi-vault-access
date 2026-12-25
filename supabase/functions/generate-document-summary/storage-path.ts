export function isPatientStoragePath(path: string, patientId: string): boolean {
  const parts = path.split("/");
  return parts.length >= 2 && parts[0] === patientId && parts.every((part) => part !== "" && part !== "." && part !== "..");
}