import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { PatientSummary } from '@/types/patient-summary';
import { matchesSummary } from '@/lib/patient-profile-scope';

type Result = { patientId: string | null; summary: PatientSummary | null; isLoading: boolean; error: Error | null };
const initial = (patientId: string | null): Result => ({ patientId, summary: null, isLoading: Boolean(patientId), error: null });

export const usePatientSummary = (patientId: string | null) => {
  const [result, setResult] = useState<Result>(initial(null));
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const refresh = useCallback(() => { setResult(initial(patientId)); setRefreshTrigger(prev => prev + 1); }, [patientId]);

  useEffect(() => {
    if (!patientId) { setResult(initial(null)); return; }
    let disposed = false;
    let request = 0;
    const fetchSummary = async () => {
      if (disposed) return;
      const id = ++request;
      setResult(initial(patientId));
      try {
        const { data, error } = await supabase.from('patient_summaries')
          .select('summary').eq('patient_id', patientId).maybeSingle();
        if (error) throw error;
        const summary = (data?.summary ?? null) as unknown as PatientSummary | null;
        if (!matchesSummary(summary, patientId)) throw new Error("Summary does not match the selected profile.");
        if (!disposed && id === request) setResult({ patientId, summary, isLoading: false, error: null });
      } catch {
        if (!disposed && id === request) setResult({ patientId, summary: null, isLoading: false,
          error: new Error("The summary is unavailable. Refresh to check your access.") });
      }
    };
    fetchSummary();
    const channel = supabase.channel(`patient_summaries:${patientId}`).on('postgres_changes', {
      event: '*', schema: 'public', table: 'patient_summaries', filter: `patient_id=eq.${patientId}`
    }, () => { void fetchSummary(); }).subscribe();
    return () => { disposed = true; request++; void supabase.removeChannel(channel); };
  }, [patientId, refreshTrigger]);

  // Effects run after render: never expose a previous profile's cached result in that gap.
  const visible = result.patientId === patientId ? result : initial(patientId);
  return { summary: visible.summary, isLoading: visible.isLoading, error: visible.error, refresh };
};
