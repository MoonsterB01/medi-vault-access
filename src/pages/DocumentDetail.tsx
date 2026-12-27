import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, Download, Trash2, Eye, ChevronDown, ChevronUp, TrendingUp, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { computeDocScore, formatRelativeDate, getDocTypeMeta } from "@/lib/documentScore";
import { triggerDocumentDownload, viewDocument } from "@/lib/storage";
import { canRequestReportDeletion, requestReportDeletion, type DeletionStatus } from "@/lib/reportDeletion";
import { useActivePatient } from "@/contexts/ActivePatientContext";
import { patientProfileKey } from "@/lib/patient-profile-scope";
import { resolvePatientProfile, verifyFamilyView } from "@/lib/resolve-patient-profile";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { HealthScoreCard } from "@/components/patient/HealthScoreCard";
import { KeyMetricsBars } from "@/components/patient/KeyMetricsBars";
import { BodyHeatmap } from "@/components/patient/BodyHeatmap";
import type { PatientSummary } from "@/types/patient-summary";
import { deriveMetrics, deriveRegions } from "@/lib/healthScore";
import type { FlagSeverity } from "@/lib/labRules";

/**
 * Build a synthetic PatientSummary from a single document so we can reuse
 * the existing summary shape for text-only fields. Numeric visuals are still
 * driven directly from the document through labRules, not keyword guesses.
 */
function docToSummary(doc: any): PatientSummary | null {
  if (!doc) return null;
  const entities = doc.extracted_entities || {};
  const latest: { test: string; value: string; date: string; sourceDoc: string }[] = [];

  // Common shapes: entities.labs, entities.tests, entities.vitals — arrays of {test/name, value}
  const candidates = [entities.labs, entities.tests, entities.vitals, entities.measurements].filter(Array.isArray);
  for (const arr of candidates) {
    for (const item of arr) {
      const test = item?.test || item?.name || item?.label;
      const value = item?.value != null ? String(item.value) : item?.result;
      if (test && value) latest.push({ test, value, date: doc.uploaded_at, sourceDoc: doc.id });
    }
  }

  return {
    patientId: `doc-${doc.id}`,
    generatedAt: doc.uploaded_at,
    version: 1,
    sources: { documentCount: 1, lastDocumentId: doc.id, documents: [{ id: doc.id, type: doc.document_type, uploadedAt: doc.uploaded_at }] },
    diagnoses: [],
    medications: [],
    labs: { latest, trends: {} },
    visits: [],
    alerts: [],
    aiSummary: doc.ai_summary
      ? { oneLine: doc.ai_summary.slice(0, 120), paragraph: doc.ai_summary, confidence: doc.content_confidence ?? 0.7 }
      : undefined,
  };
}

export default function DocumentDetail({ user }: {user?: {id:string}} = {}) {
  const { id } = useParams();
  const { activePatient } = useActivePatient();
  const [sessionUserId, setSessionUserId] = useState<string|null>(null);
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSessionUserId(session?.user.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);
  if(!user?.id || sessionUserId!==user.id) return <p role="status" className="p-6">Checking your account…</p>;
  const linkedId=activePatient?.patientId??null;
  return <ReportDetail key={patientProfileKey(user.id,linkedId)+":"+id} id={id} userId={user.id} linkedId={linkedId} />;
}

function ReportDetail({ id, userId, linkedId }: { id?: string;userId:string;linkedId:string|null }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [doc, setDoc] = useState<any | null>(null);
  const [siblings, setSiblings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showRaw, setShowRaw] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState<DeletionStatus | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setCanDelete(false);
      const current=()=>!cancelled && mounted.current;
      try {
        const patient=await resolvePatientProfile(userId,linkedId,current);
        const {data,error}=await supabase.from("documents").select("*").eq("id",id).eq("patient_id",patient.id).maybeSingle();
        if(!current())return;
        if(error || !data || data.patient_id!==patient.id)throw new Error("Report unavailable.");
        const {data:sibs,error:sibError}=await supabase.from("documents")
          .select("id, uploaded_at, extracted_entities, document_type, ai_summary")
          .eq("patient_id",patient.id).order("uploaded_at",{ascending:false}).limit(20);
        if(linkedId)await verifyFamilyView(userId,linkedId);
        if(!current())return;
        setDoc(data);setSiblings(sibError?[]:(sibs??[]));
        setCanDelete(!linkedId && canRequestReportDeletion(data,patient,userId));
      } catch {
        if(current()){setDoc(null);setSiblings([]);setCanDelete(false);}
      } finally {
        if(current())setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id,userId,linkedId]);

  const score = useMemo(() => (doc ? computeDocScore(doc, siblings) : null), [doc, siblings]);
  const synthetic = useMemo(() => docToSummary(doc), [doc]);
  const documentScope = useMemo(() => (doc ? [doc] : []), [doc]);
  const metrics = useMemo(() => deriveMetrics(synthetic, documentScope), [synthetic, documentScope]);
  const regions = useMemo(() => deriveRegions(null, documentScope), [documentScope]);

  const handleDownload = async () => {
    if (!doc) return;
    try {
      await triggerDocumentDownload(doc.file_path, doc.filename);
      toast({ title: "Download started" });
    } catch (e: any) {
      toast({ title: "Download failed", description: e.message, variant: "destructive" });
    }
  };

  const handleView = async () => {
    if (!doc) return;
    try { await viewDocument(doc.file_path); }
    catch (e: any) { toast({ title: "Could not open", description: e.message, variant: "destructive" }); }
  };

  const handleDelete = async () => {
    if (!doc || !canDelete || linkedId || busy.current) return;
    busy.current = true;
    setDeleting(true);
    let result:DeletionStatus="unconfirmed";
    try {
      const patient=await resolvePatientProfile(userId,null,()=>mounted.current);
      // Re-check authenticated ownership and single personal profile before
      // invoking the server-owned, idempotent deletion transaction.
      if(mounted.current && canRequestReportDeletion(doc,patient,userId)) {
        result=await requestReportDeletion(doc.id);
      }
    } catch { /* Do not invoke on unavailable or changed scope. */ }
    busy.current = false;
    if (!mounted.current) return;
    setDeleting(false);
    setDeleteOpen(false);
    setDeleteStatus(result);
    if (result === "complete") {
      toast({ title: "Report and original file deleted" });
      navigate("/patient-dashboard#documents", { replace: true });
    }
  };

  if (loading) {
    return (
      <div className="container mx-auto px-4 py-8 space-y-6">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-80 w-full rounded-lg" />
        <div className="grid gap-6 md:grid-cols-2">
          <Skeleton className="h-64 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      </div>
    );
  }

  if (!doc || !score) {
    return (
      <div className="container mx-auto px-4 py-16 text-center">
        <p className="text-muted-foreground">Report not found.</p>
        <Button variant="ghost" onClick={() => navigate(-1)} className="mt-4">
          <ArrowLeft className="h-4 w-4 mr-2" /> Go back
        </Button>
      </div>
    );
  }

  const { icon: Icon, label: typeLabel } = getDocTypeMeta(doc.document_type);
  const STATUS_DOT = {
    good: "bg-[hsl(var(--status-good))]",
    watch: "bg-[hsl(var(--status-watch))]",
    alert: "bg-[hsl(var(--status-alert))]",
    unknown: "bg-muted-foreground/40",
  } as const;

  return (
    <div className="container mx-auto px-4 py-6 max-w-4xl space-y-6">
      {/* Top bar */}
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4 mr-2" /> Back
        </Button>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={handleView} aria-label="View">
            <Eye className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleDownload} aria-label="Download">
            <Download className="h-4 w-4" />
          </Button>
          {canDelete && (
            <Button variant="ghost" size="icon" onClick={() => setDeleteOpen(true)} disabled={deleting} aria-label="Delete" className="text-destructive hover:text-destructive">
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {canDelete && deleteStatus && deleteStatus !== "complete" && (
        <Card className="p-4 space-y-2 border-amber-500" role="status">
          <p className="font-semibold">{deleteStatus === "requires_review" ? "Review required" : deleteStatus === "pending" ? "Deletion pending" : "Deletion not confirmed"}</p>
          <p className="text-sm text-muted-foreground">{deleteStatus === "requires_review"
            ? "This report needs additional review before it can be safely deleted. It has not been confirmed deleted."
            : "We could not confirm that the report and original file were both removed. Retry the same report to finish or check its status."}</p>
          {deleteStatus !== "requires_review" && <Button variant="outline" size="sm" disabled={deleting} onClick={() => setDeleteOpen(true)}>Retry deletion</Button>}
        </Card>
      )}
      <AlertDialog open={deleteOpen} onOpenChange={(open) => { if (!busy.current) setDeleteOpen(open); }}>
        <AlertDialogContent className="w-[92vw] rounded-lg sm:w-full">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this report and original file?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="break-all">{doc.filename || "Unnamed report"}</span><br /><br />
              This permanently removes an eligible report from MediVault. Previously downloaded or cached copies may remain. Reports with linked clinical information require review.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={deleting || !canDelete} onClick={handleDelete}>
              {deleting ? "Checking deletion…" : "Delete report"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Header card */}
      <Card className="p-5 flex items-center gap-4">
        <div className="h-14 w-14 rounded-2xl bg-muted flex items-center justify-center">
          <Icon className="h-7 w-7 text-foreground/80" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{typeLabel}</p>
          <p className="font-semibold truncate">{formatRelativeDate(doc.uploaded_at)}</p>
          <p className="text-xs text-muted-foreground">{new Date(doc.uploaded_at).toLocaleDateString()}</p>
        </div>
        <span className={cn("h-3 w-3 rounded-full", STATUS_DOT[score.status])} />
      </Card>

      {/* Health score */}
      <HealthScoreCard
        score={score.score}
        status={score.status}
        label={score.label}
        trend={null}
        documentCount={1}
      />

      {/* Why this rating — cited flags */}
      <ScoringExplanation score={score} />

      {/* Metrics + body */}
      <div className="grid gap-6 md:grid-cols-2">
        <KeyMetricsBars metrics={metrics} />
        <BodyHeatmap regions={regions} />
      </div>

      {/* Raw details toggle */}
      <div className="flex justify-center">
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setShowRaw(v => !v)}>
          {showRaw ? <>Hide raw details <ChevronUp className="h-4 w-4 ml-1" /></> : <>See raw details <ChevronDown className="h-4 w-4 ml-1" /></>}
        </Button>
      </div>

      {showRaw && (
        <Card className="p-5 space-y-3 text-sm">
          <div><span className="text-muted-foreground">Filename:</span> {doc.filename}</div>
          {doc.ai_summary && (
            <div>
              <p className="text-muted-foreground mb-1">AI Summary</p>
              <p className="whitespace-pre-wrap leading-relaxed">{doc.ai_summary}</p>
            </div>
          )}
          {doc.content_keywords?.length > 0 && (
            <div>
              <p className="text-muted-foreground mb-1">Keywords</p>
              <p>{doc.content_keywords.join(", ")}</p>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Scoring explanation — shows exactly which cited thresholds were crossed.    */
/* -------------------------------------------------------------------------- */

const SEVERITY_BADGE: Record<FlagSeverity, { label: string; className: string }> = {
  normal:   { label: "Normal",   className: "bg-[hsl(var(--status-good))]/15 text-[hsl(var(--status-good))]" },
  mild:     { label: "Mild",     className: "bg-[hsl(var(--status-watch))]/15 text-[hsl(var(--status-watch))]" },
  moderate: { label: "Moderate", className: "bg-[hsl(var(--status-watch))]/25 text-[hsl(var(--status-watch))]" },
  severe:   { label: "Severe",   className: "bg-[hsl(var(--status-alert))]/15 text-[hsl(var(--status-alert))]" },
  critical: { label: "Critical", className: "bg-[hsl(var(--status-alert))]/25 text-[hsl(var(--status-alert))]" },
};

function ScoringExplanation({ score }: { score: ReturnType<typeof computeDocScore> }) {
  if (score.unscored) {
    return (
      <Card className="p-5 flex items-start gap-3">
        <Info className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="text-sm text-muted-foreground">
          No numeric measurements were extracted from this report, so we can't score it against
          reference ranges. Your doctor is the best person to interpret the contents.
        </div>
      </Card>
    );
  }

  if (score.flags.length === 0) {
    return (
      <Card className="p-5 flex items-start gap-3">
        <Info className="h-4 w-4 mt-0.5 text-[hsl(var(--status-good))] shrink-0" />
        <div className="text-sm">
          <p className="font-medium">All measured values fall within published reference ranges.</p>
          <p className="text-muted-foreground mt-1">
            This is a rule check, not a diagnosis. Your doctor may still spot things the numbers don't.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm">Why this rating</h3>
        <span className="text-xs text-muted-foreground">Rule-based · cited thresholds</span>
      </div>

      <ul className="space-y-3">
        {score.flags.map((f) => {
          const badge = SEVERITY_BADGE[f.severity];
          const persistent = score.persistentMetrics.includes(f.key);
          return (
            <li key={f.key} className="border-l-2 pl-3 border-border">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-sm">{f.label}</span>
                <span className="text-sm tabular-nums">
                  {f.value}{f.unit && ` ${f.unit}`}
                </span>
                <Badge variant="outline" className={cn("text-[10px] px-1.5 py-0", badge.className)}>
                  {badge.label}
                </Badge>
                {persistent && (
                  <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-1">
                    <TrendingUp className="h-3 w-3" /> Persistent (≥3 reports)
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {f.reason}. Normal range: {f.normalMin}–{f.normalMax}{f.unit && ` ${f.unit}`}.
              </p>
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">Source: {f.citation}</p>
            </li>
          );
        })}
      </ul>

      <p className="text-[11px] text-muted-foreground leading-relaxed border-t pt-3">
        Ratings compare extracted numbers to published reference ranges (ADA, AHA/ACC, WHO, NCEP ATP III).
        A single out-of-range reading is marked <b>Monitor</b>. The same metric appearing out-of-range in
        3 recent reports is marked <b>Persistent</b>. Only life-threatening values are flagged
        <b> Needs Review</b> on their own. This is not medical advice — your doctor interprets the report.
      </p>
    </Card>
  );
}

