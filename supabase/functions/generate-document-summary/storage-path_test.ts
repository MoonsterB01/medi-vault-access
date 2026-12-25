import { isPatientStoragePath } from "./storage-path.ts";

Deno.test("allows a file stored under its patient folder", () => {
  if (!isPatientStoragePath("patient-1/report.pdf", "patient-1")) {
    throw new Error("Expected a patient-scoped path to be accepted");
  }
});

Deno.test("rejects another patient's folder and traversal paths", () => {
  if (
    isPatientStoragePath("patient-2/report.pdf", "patient-1") ||
    isPatientStoragePath("patient-1/../patient-2/report.pdf", "patient-1") ||
    isPatientStoragePath("patient-1//report.pdf", "patient-1")
  ) {
    throw new Error("Expected cross-patient and traversal paths to be rejected");
  }
});