import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { usePatientSummary } from "@/hooks/use-patient-summary";
import PatientSummary from "@/components/PatientSummary";
import { useActivePatient } from "@/contexts/ActivePatientContext";
import { patientProfileKey } from "@/lib/patient-profile-scope";
import { resolvePatientProfile, verifyFamilyView } from "@/lib/resolve-patient-profile";

export default function PatientDetails() {
  const [userId, setUserId] = useState<string | null>(null);
  const { activePatient } = useActivePatient();
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null));
    return () => subscription.unsubscribe();
  }, []);
  const linkedId = activePatient?.patientId ?? null;
  if (!userId) return <p role="status" className="p-6">Checking your account…</p>;
  return <ScopedPatientDetails key={patientProfileKey(userId, linkedId)} userId={userId} linkedId={linkedId} />;
}

function ScopedPatientDetails({ userId, linkedId }: { userId: string; linkedId: string | null }) {
  const [patientId, setPatientId] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const { switchToOwnAccount } = useActivePatient();
  const navigate = useNavigate();

  useEffect(() => {
    let current = true;
    setPatientId(null); setUnavailable(false);
    resolvePatientProfile(userId, linkedId, () => current).then(async patient => {
      if (linkedId) await verifyFamilyView(userId, linkedId);
      if (current) setPatientId(patient.id);
    }).catch(() => { if (current) setUnavailable(true); });
    return () => { current = false; };
  }, [userId, linkedId, retry]);

  useEffect(() => {
    if (!linkedId || !patientId) return;
    let current = true;
    let request = 0;
    const check = async () => {
      if (document.visibilityState !== "visible" || !current) return;
      const n = ++request;
      try { await verifyFamilyView(userId, linkedId); }
      catch { if (current && n === request) { setPatientId(null); setUnavailable(true); } }
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const interval = window.setInterval(check, 30_000);
    const channel = supabase.channel(`family-details:${userId}:${linkedId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "family_access", filter: `patient_id=eq.${linkedId}` }, () => void check()).subscribe();
    return () => {
      current = false; request++; window.clearInterval(interval);
      window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check);
      void supabase.removeChannel(channel);
    };
  }, [userId, linkedId, patientId]);

  const { summary, isLoading, error, refresh } = usePatientSummary(patientId);
  return (
    <div className="container mx-auto px-4 py-6 max-w-4xl">
      <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="mb-4 text-muted-foreground">
        <ChevronLeft className="h-4 w-4 mr-1" /> Back to dashboard
      </Button>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">Detailed Health Summary</h1>
        <p className="text-sm text-muted-foreground">Breakdown from the selected patient's medical records.</p>
      </div>
      {unavailable ? <div role="alert" className="space-y-3">
        <p>Records unavailable. The selected profile could not be verified or access may have changed.</p>
        <Button onClick={() => setRetry(n => n + 1)}>Retry selected profile</Button>
        {linkedId && <Button variant="outline" onClick={switchToOwnAccount}>Switch back to my account</Button>}
      </div> : !patientId ? <p role="status">Loading selected profile…</p> :
        <PatientSummary canEdit={!linkedId} summary={summary} isLoading={isLoading} error={error} onRefresh={async () => { refresh(); setRetry(n => n + 1); }} />}
    </div>
  );
}
