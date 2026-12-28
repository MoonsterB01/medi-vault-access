export type VisitReport = {
  id: string; patient_id: string; filename: string; file_path: string;
  file_size: number | null; document_type: string | null; uploaded_at: string | null;
  description?: string | null;
};
export type OriginalStatus = "retrieved" | "not_verified" | "not_checked";
export type CheckedReport = { report: VisitReport; status: OriginalStatus; printLabel?: string };
export const MAX_PRINT_LABEL = 80;
export const normalizePrintLabel = (label: string = "") => label.trim().slice(0, MAX_PRINT_LABEL);
export const MAX_CHECK_BYTES = 20 * 1024 * 1024;
export function canCheckOriginal(report: VisitReport, patientId: string) {
  const parts = report.file_path.split("/");
  return report.patient_id === patientId && parts.length === 2 && parts[0] === patientId &&
    !!parts[1] && parts[1] !== "." && parts[1] !== ".." && !/[\\?#%]/.test(parts[1]) &&
    Number.isSafeInteger(report.file_size) && (report.file_size ?? 0) > 0 && (report.file_size ?? 0) <= MAX_CHECK_BYTES;
}
export function originalStatusLabel(status: OriginalStatus) {
  return status === "retrieved" ? "Original retrieved when checked" :
    status === "not_checked" ? "Original not checked (path or size not supported)" :
    "Original could not be verified when checked";
}
export const MAX_VISIT_REPORTS = 8;
export function selectedReports(rows: VisitReport[], ids: string[], patientId: string) {
  if (!ids.length || ids.length > MAX_VISIT_REPORTS || new Set(ids).size !== ids.length) throw new Error("Select 1 to 8 different reports.");
  const result = ids.map(id => rows.find(r => r.id === id));
  if (result.some(r => !r || r.patient_id !== patientId)) throw new Error("Selected reports no longer match this profile.");
  return result as VisitReport[];
}
const fields = ["id","patient_id","filename","file_path","file_size","document_type","uploaded_at","description"] as const;
export function verifyVisitRows(expected: VisitReport[], actual: VisitReport[]) {
  if (expected.length !== actual.length || expected.some(row => !actual.some(other => fields.every(k => row[k] === other[k]))))
    throw new Error("A selected report has changed or access was removed. Start again.");
}
export function uploadDate(value: string | null) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", {timeZone:"Asia/Kolkata",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:true}).format(new Date(value)) + " IST";
}
const esc = (v: string) => v.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export function makeVisitHtml(patientLabel: string, visitDate: string, questions: string, rows: CheckedReport[], checkedAt: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>MediVault visit pack</title><style>
  @page {size:A4; margin:16mm} *{box-sizing:border-box} body{font:14px/1.5 system-ui,sans-serif;color:#152829;max-width:190mm;margin:0 auto;padding:12px;overflow-wrap:anywhere} h1{font-size:24px;margin:0;color:#146b68} h2{font-size:16px;margin:20px 0 6px} p{margin:6px 0} .meta{border-bottom:2px solid #146b68;padding-bottom:12px} li{break-inside:avoid;overflow-wrap:anywhere;padding:8px 0;border-bottom:1px solid #d0d9d8} .sub{font-size:12px;color:#475959} .questions{white-space:pre-wrap} .warning{font-size:12px;border-top:1px solid #b6c8c6;padding-top:10px;margin-top:18px} @media print{body{padding:0}}</style></head><body>
  <header class="meta"><h1>MediVault · Visit pack</h1><p>Patient: ${esc(patientLabel || "Not supplied")}</p>${visitDate ? `<p>Visit date: ${esc(visitDate)}</p>` : ""}<p class="sub">Patient-prepared index of selected original reports</p><p class="sub">Original retrieval check: ${esc(uploadDate(checkedAt))}</p></header>
  ${questions.trim() ? `<h2>My questions / reason for visit</h2><p class="questions">${esc(questions)}</p>` : ""}
  <h2>Selected records (${rows.length})</h2><ol>${rows.map(({report,status,printLabel})=>`<li><strong>${esc(report.filename)}</strong>${normalizePrintLabel(printLabel) ? `<br><span>My report label (not verified): ${esc(normalizePrintLabel(printLabel))}</span>` : ""}<br><span class="sub">${esc((report.document_type || "Report").replace(/_/g," "))} · Uploaded: ${esc(uploadDate(report.uploaded_at))} · ${esc(originalStatusLabel(status))}</span></li>`).join("")}</ol>
  <p>This is an index only, not the original files. Open or bring each original separately. Upload dates are not clinical report dates. Retrieval checks are not proof of medical authenticity or current availability.</p><p class="warning">Private. This list is selected by the patient or authorised caregiver. It is not a diagnosis, complete medical history, or medical advice. Verify clinical details against the originals with your doctor. Keep printed or saved copies private.</p></body></html>`;
}
