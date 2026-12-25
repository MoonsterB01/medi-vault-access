const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_UPLOAD_BYTES / 3);

const allowed: Record<string, { type: string; signature: number[] }> = {
  pdf: { type: "application/pdf", signature: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  jpg: { type: "image/jpeg", signature: [0xff, 0xd8, 0xff] },
  jpeg: { type: "image/jpeg", signature: [0xff, 0xd8, 0xff] },
  png: { type: "image/png", signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
};

export type ValidatedUpload =
  | { ok: true; bytes: Uint8Array; type: string; hash: string }
  | { ok: false; status: number; code: string; message: string };

export async function validateUpload(file: unknown, claimedHash?: unknown): Promise<ValidatedUpload> {
  if (!file || typeof file !== "object") {
    return { ok: false, status: 400, code: "invalid_file", message: "Choose a PDF, JPG, or PNG report." };
  }
  const { name, size, type, content } = file as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim() || name.length > 200 || /[\\/\x00-\x1f\x7f]/.test(name)) {
    return { ok: false, status: 400, code: "invalid_filename", message: "Choose a report with a valid filename." };
  }
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const format = Object.hasOwn(allowed, extension) ? allowed[extension] : undefined;
  if (!format || (type !== format.type && type !== "" && type !== "application/octet-stream")) {
    return { ok: false, status: 415, code: "unsupported_file_type", message: "Only PDF, JPG and PNG reports are supported." };
  }
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || typeof content !== "string" || !content) {
    return { ok: false, status: 400, code: "invalid_file", message: "The report is empty or invalid. Please choose it again." };
  }
  if (size > MAX_UPLOAD_BYTES || content.length > MAX_BASE64_LENGTH) {
    return { ok: false, status: 413, code: "file_too_large", message: "Choose a report no larger than 20 MB." };
  }
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(content), c => c.charCodeAt(0));
  } catch {
    return { ok: false, status: 400, code: "invalid_file_content", message: "The report could not be read." };
  }
  if (bytes.length > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, code: "file_too_large", message: "Choose a report no larger than 20 MB." };
  }
  if (bytes.length !== size || !format.signature.every((value, index) => bytes[index] === value)) {
    return { ok: false, status: 400, code: "invalid_file_content", message: "The report content does not match the selected file." };
  }
  const digestInput = new Uint8Array(bytes.length);
  digestInput.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", digestInput.buffer);
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  if (claimedHash !== undefined && claimedHash !== null && claimedHash !== hash) {
    return { ok: false, status: 400, code: "file_hash_mismatch", message: "The file changed while uploading. Please choose it again." };
  }
  return { ok: true, bytes, type: format.type, hash };
}
