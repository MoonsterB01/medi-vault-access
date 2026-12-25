import { zipSync, strToU8 } from "fflate";

export const MAX_REPORTS = 25;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = {
  "application/pdf": { suffix: "pdf", bytes: [37, 80, 68, 70, 45] },
  "image/jpeg": { suffix: "jpg", bytes: [255, 216, 255] },
  "image/png": { suffix: "png", bytes: [137, 80, 78, 71, 13, 10, 26, 10] },
} as const;
export type Identity = { userId: string; patientId: string };
export type OriginalRow = {
  id: string; patient_id: string; uploaded_by: string; filename: string;
  file_path: string; file_size: number | null; content_type: string | null;
  file_hash: string | null; uploaded_at: string | null;
};
export type ExportEntry = { row: OriginalRow; archiveName: string; bytes?: Uint8Array; reason?: string };

function formatOf(row: OriginalRow) {
  const type = row.content_type;
  return type && Object.prototype.hasOwnProperty.call(TYPES, type) ? TYPES[type as keyof typeof TYPES] : undefined;
}
export function unavailableReason(row: OriginalRow, identity: Identity): string | undefined {
  if (!UUID.test(row.id) || row.patient_id !== identity.patientId || row.uploaded_by !== identity.userId) {
    return "This report is outside your own uploads.";
  }
  const [prefix, name, ...rest] = row.file_path.split("/");
  if (prefix !== identity.patientId || !name || rest.length || name.includes("\\") || /[\x00-\x1f\x7f%]/.test(name)
      || name === "." || name === ".." || name.length > 250) return "This older file path needs review.";
  const format = formatOf(row);
  if (!format) return "This file format is not supported for export.";
  if (!Number.isSafeInteger(row.file_size) || !row.file_size || row.file_size < 0 || row.file_size > MAX_FILE_BYTES)
    return "File size is missing or outside the 20 MiB limit.";
  if (row.file_hash && !/^[a-f0-9]{64}$/i.test(row.file_hash)) return "File checksum needs review.";
}

export function archiveName(row: OriginalRow): string {
  const format = formatOf(row);
  if (!format || !UUID.test(row.id)) throw new Error("Invalid export file.");
  const base = row.filename.normalize("NFKC").replace(/\.[^.]*$/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[.]+|[. ]+$/g, "").slice(0, 90) || "report";
  return "reports/" + row.id + "-" + base + "." + format.suffix;
}
export function sameRow(a: OriginalRow, b: OriginalRow): boolean {
  return a.id === b.id && a.patient_id === b.patient_id && a.uploaded_by === b.uploaded_by &&
    a.file_path === b.file_path && a.file_size === b.file_size && a.content_type === b.content_type &&
    a.filename === b.filename && a.file_hash === b.file_hash && a.uploaded_at === b.uploaded_at;
}
export function validateSelection(rows: OriginalRow[], identity: Identity): void {
  if (!rows.length || rows.length > MAX_REPORTS || new Set(rows.map(r => r.id)).size !== rows.length ||
      rows.some(r => unavailableReason(r, identity)) ||
      rows.reduce((n, r) => n + (r.file_size ?? 0), 0) > MAX_TOTAL_BYTES)
    throw new Error("Choose up to 25 supported reports, totaling no more than 100 MiB.");
}
async function validateBytes(row: OriginalRow, blob: Blob): Promise<Uint8Array> {
  const format = formatOf(row);
  if (!format || blob.size !== row.file_size || blob.size <= 0 || blob.size > MAX_FILE_BYTES ||
     (blob.type && blob.type !== row.content_type && blob.type !== "application/octet-stream"))
    throw new Error("File size or type changed.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!format.bytes.every((v, i) => bytes[i] === v)) throw new Error("File content does not match the report format.");
  if (row.file_hash) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    if (hex !== row.file_hash.toLowerCase()) throw new Error("File checksum changed.");
  }
  return bytes;
}
type ExportIO = {
  checkIdentity: () => Promise<void>;
  refresh: (ids: string[]) => Promise<OriginalRow[]>;
  download: (path: string) => Promise<Blob>;
  isCancelled: () => boolean;
  progress?: (completed: number, total: number) => void;
};
function checkCancel(io: ExportIO) {
  if (io.isCancelled()) throw new Error("Export cancelled.");
}
export async function prepareOriginals(rows: OriginalRow[], identity: Identity, io: ExportIO): Promise<ExportEntry[]> {
  validateSelection(rows, identity);
  checkCancel(io); await io.checkIdentity(); checkCancel(io);
  const current = new Map((await io.refresh(rows.map(r => r.id))).map(r => [r.id, r]));
  let total = 0;
  const entries: ExportEntry[] = [];
  for (const row of rows) {
    checkCancel(io);
    const entry: ExportEntry = { row, archiveName: archiveName(row) };
    if (!current.has(row.id) || !sameRow(row, current.get(row.id)!)) entry.reason = "Report changed or is no longer available.";
    else {
      try {
        const blob = await io.download(row.file_path);
        checkCancel(io);
        const bytes = await validateBytes(row, blob);
        if (total + bytes.length > MAX_TOTAL_BYTES) throw new Error("Export size limit reached.");
        entry.bytes = bytes; total += bytes.length;
      } catch {
        checkCancel(io);
        entry.reason = "Original could not be retrieved or verified.";
      }
    }
    entries.push(entry);
    io.progress?.(entries.length, rows.length);
  }
  checkCancel(io); await io.checkIdentity(); checkCancel(io);
  return entries;
}
export async function verifyPrepared(entries: ExportEntry[], io: ExportIO): Promise<void> {
  checkCancel(io); await io.checkIdentity(); checkCancel(io);
  const included = entries.filter(e => e.bytes);
  const rows = new Map((await io.refresh(included.map(e => e.row.id))).map(r => [r.id, r]));
  if (!included.length || included.some(e => !rows.has(e.row.id) || !sameRow(e.row, rows.get(e.row.id)!)))
    throw new Error("A report changed. Prepare a fresh export.");
  checkCancel(io); await io.checkIdentity(); checkCancel(io);
}
export function makeOriginalsZip(entries: ExportEntry[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const missing = entries.filter(e => !e.bytes).length;
  for (const e of entries) if (e.bytes) files[e.archiveName] = e.bytes;
  if (Object.keys(files).length === 0) throw new Error("No verified original files to export.");
  files["manifest.json"] = strToU8(JSON.stringify({
    scope: "Selected own original uploads, not complete account data",
    status: missing ? "partial" : "complete selection",
    createdAt: new Date().toISOString(),
    reports: entries.map(e => ({
      originalFilename: e.row.filename, uploadedAt: e.row.uploaded_at,
      included: !!e.bytes, archiveFile: e.bytes ? e.archiveName : null,
      bytes: e.bytes?.length ?? null, reason: e.reason ?? null
    })),
  }, null, 2));
  files["README.txt"] = strToU8("MediVault – selected own original report files.\nThis is not a full account export. Keep this ZIP and its extracted files private.\nSee manifest.json for the result of each selected report.\n");
  return zipSync(files, { level: 0 });
}
