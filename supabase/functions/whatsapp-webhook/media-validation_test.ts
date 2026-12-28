import {
  getMedicalFileExtension,
  isSupportedMedicalFile,
  readResponseWithinLimit,
} from "../_shared/medical-file.ts";

Deno.test("accepts supported medical document MIME types and matching signatures", () => {
  const pdf = new TextEncoder().encode("%PDF-1.7 synthetic");
  if (getMedicalFileExtension("application/pdf") !== "pdf" || !isSupportedMedicalFile(pdf, "application/pdf")) {
    throw new Error("Expected a matching PDF to pass");
  }
});

Deno.test("rejects unsupported MIME types and mismatched content", () => {
  if (
    getMedicalFileExtension("application/zip") !== null ||
    isSupportedMedicalFile(new TextEncoder().encode("not a PDF"), "application/pdf")
  ) {
    throw new Error("Expected unsupported and mismatched content to be rejected");
  }
});

Deno.test("caps media responses even when the content length is absent", async () => {
  const response = new Response(new Uint8Array(12));
  if (await readResponseWithinLimit(response, 8) !== null) {
    throw new Error("Expected an oversized response body to be rejected");
  }
});