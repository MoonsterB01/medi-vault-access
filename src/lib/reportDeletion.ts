import { supabase } from "@/integrations/supabase/client";

type Report = { id: string; patient_id?: string | null; uploaded_by?: string | null };
type Patient = { id: string; created_by?: string | null; hospital_id?: string | null };
export type DeletionStatus = "complete" | "pending" | "requires_review" | "unconfirmed";

/** This is a UI hint only. The server independently enforces ownership and eligibility. */
export function canRequestReportDeletion(report: Report | null, patient: Patient | null, userId?: string | null): boolean {
  return Boolean(userId && report && patient && patient.id === report.patient_id &&
    patient.created_by === userId && report.uploaded_by === userId && patient.hospital_id === null);
}

export async function requestReportDeletion(documentId: string): Promise<DeletionStatus> {
  try {
    const { data, error } = await supabase.functions.invoke("delete-personal-report", { body: { documentId } });
    if (error) {
      // SDK's non-2xx HTTP error exposes the Response as context.
      const response = (error as { context?: Response }).context;
      if (response?.status === 409 && typeof response.json === "function") {
        const body = await response.json();
        if (body?.status === "requires_review") return "requires_review";
      }
      return "unconfirmed";
    }
    if (data?.status === "complete") return "complete";
    if (data?.status === "pending") return "pending";
    return "unconfirmed";
  } catch {
    // A lost response may follow a completed reservation. Never claim success.
    return "unconfirmed";
  }
}
