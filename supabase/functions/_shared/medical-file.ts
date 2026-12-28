export const MAX_MEDICAL_RECORD_BYTES = 20 * 1024 * 1024;
export const MAX_WHATSAPP_MEDIA_BYTES = 15 * 1024 * 1024;

const extensions: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function getMedicalFileExtension(mimeType: string): string | null {
  return extensions[mimeType.toLowerCase().split(";")[0].trim()] ?? null;
}

export function isSupportedMedicalFile(bytes: Uint8Array, mimeType: string): boolean {
  const type = mimeType.toLowerCase().split(";")[0].trim();
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);

  switch (type) {
    case "application/pdf":
      return startsWith([0x25, 0x50, 0x44, 0x46, 0x2d]);
    case "image/jpeg":
      return startsWith([0xff, 0xd8, 0xff]);
    case "image/png":
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/webp":
      return bytes.length >= 12 && startsWith([0x52, 0x49, 0x46, 0x46]) &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    default:
      return false;
  }
}

export type MedicalRecordFileValidation =
  | { ok: true; extension: string; mimeType: string }
  | { ok: false; status: number; code: string; message: string };

export function validateMedicalRecordFileHeader(
  size: number,
  mimeType: string,
  headerBytes: Uint8Array,
): MedicalRecordFileValidation {
  const normalizedType = mimeType.toLowerCase().split(";")[0].trim();
  if (!Number.isSafeInteger(size) || size <= 0) {
    return { ok: false, status: 400, code: "invalid_file", message: "Choose a non-empty PDF or image file." };
  }
  if (size > MAX_MEDICAL_RECORD_BYTES) {
    return { ok: false, status: 413, code: "file_too_large", message: "Choose a file no larger than 20 MB." };
  }
  const extension = getMedicalFileExtension(normalizedType);
  if (!extension) {
    return { ok: false, status: 415, code: "unsupported_file_type", message: "Only PDF, JPG, PNG, and WebP files are supported." };
  }
  if (!isSupportedMedicalFile(headerBytes, normalizedType)) {
    return { ok: false, status: 400, code: "invalid_file_content", message: "The file content does not match its type." };
  }
  return { ok: true, extension, mimeType: normalizedType };
}

export async function readResponseWithinLimit(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader && Number(contentLengthHeader) > maxBytes) {
    await response.body?.cancel();
    return null;
  }

  const reader = response.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return total > 0 ? bytes : null;
}