import { validateMedicalRecordFileHeader } from "../_shared/medical-file.ts";

Deno.test("accepts a PDF inside the configured size cap", () => {
  const result = validateMedicalRecordFileHeader(1024, "application/pdf", new TextEncoder().encode("%PDF-1.7"));
  if (!result.ok || result.extension !== "pdf") throw new Error("Expected a valid PDF to be accepted");
});

Deno.test("rejects oversized, unsupported, empty, and mismatched uploads", () => {
  const tooLarge = validateMedicalRecordFileHeader(20 * 1024 * 1024 + 1, "application/pdf", new TextEncoder().encode("%PDF-"));
  const unsupported = validateMedicalRecordFileHeader(12, "application/zip", new Uint8Array(12));
  const empty = validateMedicalRecordFileHeader(0, "application/pdf", new TextEncoder().encode("%PDF-"));
  const mismatched = validateMedicalRecordFileHeader(12, "application/pdf", new TextEncoder().encode("not a PDF"));
  if (tooLarge.ok || unsupported.ok || empty.ok || mismatched.ok) {
    throw new Error("Expected invalid medical record uploads to be rejected");
  }
});