import { dobLabel, validDob } from "@/lib/patient-dob";
import { useState, useEffect, useRef, useCallback } from "react";
import { patientProfileKey, onlyPatientRows } from "@/lib/patient-profile-scope";
import { resolvePatientProfile, verifyFamilyView } from "@/lib/resolve-patient-profile";
import { useLocation, useNavigate } from "react-router-dom";
import { useIsMobile } from "@/hooks/use-mobile";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { usePatientSummary } from "@/hooks/use-patient-summary";
import { useSubscription } from "@/hooks/use-subscription";
import { User, FileText, Share2, Copy, Upload, Download, Calendar, Clock, Trash2, Search, Bot, Heart } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import DocumentUpload from "@/components/DocumentUpload";
import { EnhancedDocumentSearch } from "@/components/EnhancedDocumentSearch";
import AppointmentBooking from "@/components/AppointmentBooking";
import AppointmentTracker from "@/components/AppointmentTracker";
import AppointmentCalendar from "@/components/AppointmentCalendar";
import PatientSummary from "@/components/PatientSummary";
import { SimplePatientDashboard } from "@/components/patient/SimplePatientDashboard";
import { DocumentsGrid } from "@/components/patient/DocumentsGrid";
import { MissingInfoDialog } from "@/components/MissingInfoDialog";
import { DocumentSummaryDialog } from "@/components/DocumentSummaryDialog";
import { MediBot } from "@/components/MediBot";
import { SubscriptionBanner } from "@/components/SubscriptionBanner";
import { MobilePatientDashboard } from "@/components/mobile/MobilePatientDashboard";
import { WellbeingPage } from "@/components/wellbeing/WellbeingPage";
import { FamilyAccessTab } from "@/components/family/FamilyAccessTab";
import { FamilyModeBanner } from "@/components/family/FamilyModeBanner";
import { useActivePatient } from "@/contexts/ActivePatientContext";
import { Users, BookUser } from "lucide-react";
import { VisitPack } from "@/components/patient/VisitPack";
import { HealthPassport } from "@/components/patient/HealthPassport";
import { cn } from "@/lib/utils";
import { canRequestReportDeletion } from "@/lib/reportDeletion";

/**
 * @interface PatientDashboardProps
 * @description Defines the props for the PatientDashboard component.
 * @property {any} [user] - The current user object.
 */
interface PatientDashboardProps {
  user?: any;
}

/**
 * @function PatientDashboard
 * @description A dashboard page for patients, providing access to their documents, appointments, and family access management.
 * @param {PatientDashboardProps} [props] - The props for the component.
 * @returns {JSX.Element} - The rendered PatientDashboard page component.
 */
export default function PatientDashboard({ user }: PatientDashboardProps = {}) {
  const { activePatient } = useActivePatient();
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSessionUserId(session?.user.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);
  if (!user?.id || sessionUserId !== user.id) return <p role="status" className="p-6">Checking your account…</p>;
  const linkedId = activePatient?.patientId ?? null;
  // Remount *all* patient-dependent children synchronously. No previous profile's
  // report grid, header, summary, dialogs, appointments or chatbot survive a switch.
  return <ScopedPatientDashboard key={patientProfileKey(user.id, linkedId)} user={user} linkedId={linkedId} />;
}

function ScopedPatientDashboard({ user, linkedId }: { user: any; linkedId: string | null }) {
  const [patientData, setPatientData] = useState<any>(null);
  const [documents, setDocuments] = useState<any[]>([]);
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [profileStatus, setProfileStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [prescriptionsUnavailable, setPrescriptionsUnavailable] = useState(false);
  const [grant, setGrant] = useState<{view: true; upload: boolean; appointments: boolean} | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState(() => location.hash.replace("#", "") || "documents");
  const isMobile = useIsMobile();
  const { summary, isLoading: isSummaryLoading, error: summaryError, refresh: refreshSummary } = usePatientSummary(profileStatus === "ready" ? patientData?.id ?? null : null);
  const [isMissingInfoDialogOpen, setMissingInfoDialogOpen] = useState(false);
  const [missingFields, setMissingFields] = useState<any[]>([]);
  const subscription = useSubscription(user?.id, patientData?.id);
  const { switchToOwnAccount } = useActivePatient();
  const isFamilyMode = Boolean(linkedId);
  const canUploadForActivePatient = !isFamilyMode || grant?.upload === true;
  // The selected account can change before its asynchronous patient fetch completes.
  // Never mount an upload flow with a previous profile's id.
  const uploadTargetReady = Boolean(patientData?.id && user?.id && (
    isFamilyMode ? patientData.id === linkedId && grant?.view === true : patientData.created_by === user.id && patientData.hospital_id == null
  ));
  const canManageActivePatientAppointments = !isFamilyMode || grant?.appointments === true;

  useEffect(() => {
    if (patientData && !isFamilyMode) {
      const fields = [];
      
      if (!patientData.blood_group) {
        fields.push({
          field: 'blood_group',
          label: 'Blood Group',
          description: 'Your blood type (e.g., O+, A-, AB+)',
          priority: 'high' as const,
          type: 'text' as const
        });
      }
      
      if (!patientData.allergies || patientData.allergies.length === 0) {
        fields.push({
          field: 'allergies',
          label: 'Allergies',
          description: 'List any known allergies (medications, food, environmental)',
          priority: 'medium' as const,
          type: 'json' as const
        });
      }
      
      if (!patientData.emergency_contact) {
        fields.push({
          field: 'emergency_contact',
          label: 'Emergency Contact',
          description: 'Name and phone number of emergency contact person',
          priority: 'high' as const,
          type: 'json' as const
        });
      }
      
      setMissingFields(fields);
      if (fields.length > 0 && (!patientData.name || !patientData.gender)) {
        setMissingInfoDialogOpen(true);
      }
    }
  }, [patientData, isFamilyMode]);

  useEffect(() => {
    const hash = location.hash.replace('#', '');
    if (hash) {
      setActiveTab(hash);
    }
  }, [location.hash]);

  const loadProfile = useCallback(async (keepOwnUploadPatientId?: string) => {
    if (!mounted.current) return;
    const run = ++generation.current;
    const current = () => mounted.current && run === generation.current;
    // Only a completed upload to the already verified own profile may refresh in place.
    // Initial loads, retries and family profiles keep the existing fail-closed reset.
    const keepOwnUploadReceipt = !linkedId && Boolean(keepOwnUploadPatientId);
    if (!keepOwnUploadReceipt) {
      setProfileStatus("loading");
      setPatientData(null); setDocuments([]); setPrescriptions([]); setGrant(null);
      setMissingFields([]); setMissingInfoDialogOpen(false); setPrescriptionsUnavailable(false);
    }
    try {
      const patient = await resolvePatientProfile(user.id, linkedId, current, !linkedId && !keepOwnUploadReceipt);
      if (!current()) return;
      // Never retain a receipt if the authenticated own profile changed during refresh.
      if (keepOwnUploadReceipt && patient.id !== keepOwnUploadPatientId) throw new Error("Selected profile changed.");
      // All dependent rows are read for exactly this patient. Commit the snapshot together.
      const [docs, rx] = await Promise.all([
        supabase.from("documents").select("*, patients (name, shareable_id)").eq("patient_id", patient.id).order("uploaded_at", { ascending: false }),
        supabase.from("prescriptions").select("*, doctors!inner (id, user_id, users!inner (name))").eq("patient_id", patient.id).order("created_at", { ascending: false })
      ]);
      if (!current()) return;
      if (docs.error) throw new Error("Reports could not be loaded.");
      const nextDocs = onlyPatientRows(docs.data, patient.id);
      const nextRx = rx.error ? [] : onlyPatientRows(rx.data, patient.id);
      // The link may have been revoked during these requests.
      const permission = linkedId ? await verifyFamilyView(user.id, linkedId) : null;
      if (!current()) return;
      setPatientData(patient); setDocuments(nextDocs); setPrescriptions(nextRx); setGrant(permission);
      setPrescriptionsUnavailable(Boolean(rx.error)); setProfileStatus("ready");
      return true;
    } catch {
      if (!current()) return;
      setPatientData(null); setDocuments([]); setPrescriptions([]); setGrant(null);
      setMissingFields([]); setMissingInfoDialogOpen(false); setPrescriptionsUnavailable(false);
      setProfileStatus("unavailable");
    }
  }, [user.id, linkedId]);

  useEffect(() => {
    mounted.current = true;
    void loadProfile();
    return () => { mounted.current = false; generation.current++; };
  }, [loadProfile]);

  useEffect(() => {
    if (!linkedId || profileStatus !== "ready") return;
    let disposed = false;
    let check = 0;
    const recheck = async () => {
      const n = ++check;
      const run = generation.current;
      const current = () => !disposed && mounted.current && n === check && run === generation.current;
      try {
        const permission = await verifyFamilyView(user.id, linkedId);
        if (current()) setGrant(permission);
      } catch {
        if (!current()) return;
        generation.current++;
        setPatientData(null); setDocuments([]); setPrescriptions([]); setGrant(null);
        setMissingFields([]); setMissingInfoDialogOpen(false); setProfileStatus("unavailable");
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void recheck(); };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const interval = window.setInterval(onVisible, 30_000); // fallback if realtime isn't configured
    const channel = supabase.channel(`family-dashboard:${user.id}:${linkedId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "family_access", filter: `patient_id=eq.${linkedId}` }, () => void recheck()).subscribe();
    return () => {
      disposed = true; check++; window.clearInterval(interval);
      window.removeEventListener("focus", onVisible); document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [user.id, linkedId, profileStatus]);

  // The callback always reloads the currently scoped profile, never an implicit own account.
  const fetchPatientData = async (_userId?: string) => { await loadProfile(); };

  const copyShareableId = (id: string) => {
    navigator.clipboard.writeText(id);
    toast({ title: "Copied!", description: "Shareable ID copied to clipboard" });
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes) return '0 B';
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + ['B', 'KB', 'MB', 'GB'][i];
  };

  const formatDocumentType = (type: string) => {
    return type ? type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) : 'Document';
  };

  const onUploadSuccess = async () => {
    const keepOwnId = !isFamilyMode && uploadTargetReady ? patientData.id : undefined;
    const refreshed = await loadProfile(keepOwnId);
    if (keepOwnId && refreshed && mounted.current) {
      // Keeping the upload tab mounted must not leave the dashboard summary or quota stale.
      refreshSummary();
      void subscription.refresh();
    }
  };

  // Use one confirmation and deletion path, in the report detail.
  const canDeleteDocument = (doc: any) => !isFamilyMode && uploadTargetReady &&
    canRequestReportDeletion(doc, patientData, user?.id);
  const handleDeleteDocument = (doc: any) => {
    if (canDeleteDocument(doc)) navigate(`/document/${doc.id}`);
  };

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    navigate(`#${tab}`);
    
    if (isMobile) {
      const contentElement = document.getElementById(`tab-content-${tab}`);
      if (contentElement) {
        contentElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  const refreshPatientData = async () => { await loadProfile(); };

  // Mobile collapsed sidebar state
  const [showMobileInfo, setShowMobileInfo] = useState(false);

  if (profileStatus !== "ready" || !uploadTargetReady) {
    return <div className="mx-auto max-w-lg p-6 space-y-4">
      {profileStatus === "loading" ? <p role="status">Loading the selected patient before displaying records…</p>
        : <div role="alert"><h2 className="font-semibold">Records unavailable</h2>
          <p className="text-sm text-muted-foreground">The selected profile could not be verified or access may have changed. No other profile has been opened.</p></div>}
      {profileStatus === "unavailable" && <Button onClick={() => void loadProfile()}>Retry selected profile</Button>}
      {isFamilyMode && <Button variant="outline" onClick={switchToOwnAccount}>Switch back to my account</Button>}
    </div>;
  }

  // Mobile layout uses dedicated component
  if (isMobile) {
    return (
      <ErrorBoundary 
        fallbackTitle="Dashboard Error" 
        fallbackMessage="There was an issue loading your patient dashboard. This may be due to a database configuration issue."
        onReset={() => user && fetchPatientData(user.id)}
      >
        <MobilePatientDashboard
          user={user}
          linkedId={linkedId}
          patientData={patientData}
          documents={documents}
          prescriptions={prescriptions}
          prescriptionsUnavailable={prescriptionsUnavailable}
          summary={summary}
          isSummaryLoading={isSummaryLoading}
          summaryError={summaryError}
          subscription={subscription}
          missingFields={missingFields}
          isMissingInfoDialogOpen={isMissingInfoDialogOpen}
          setMissingInfoDialogOpen={setMissingInfoDialogOpen}
          onDeleteDocument={handleDeleteDocument}
          canDeleteDocument={canDeleteDocument}
          onUploadSuccess={onUploadSuccess}
          refreshPatientData={refreshPatientData}
          fetchPatientData={fetchPatientData}
          canUpload={canUploadForActivePatient}
          uploadTargetReady={uploadTargetReady}
          canManageAppointments={canManageActivePatientAppointments}
        />
      </ErrorBoundary>
    );
  }

  // Desktop layout
  return (
    <ErrorBoundary 
      fallbackTitle="Dashboard Error" 
      fallbackMessage="There was an issue loading your patient dashboard. This may be due to a database configuration issue."
      onReset={() => user && fetchPatientData(user.id)}
    >
      <div className="container mx-auto px-4 py-8">
        <FamilyModeBanner verifiedPatient={patientData} />
        {patientData && missingFields.length > 0 && (
          <MissingInfoDialog
            patientId={patientData.id}
            missingFields={missingFields}
            open={isMissingInfoDialogOpen}
            onOpenChange={setMissingInfoDialogOpen}
            onUpdate={() => fetchPatientData(user.id)}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5" />
                  Your Unique ID
                </CardTitle>
                <CardDescription>
                  Your personal identifier as a {user?.role?.replace('_', ' ')}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-2 p-3 bg-accent/20 border rounded-lg">
                  <code className="flex-1 font-mono text-sm font-bold">
                    {user?.user_shareable_id || 'N/A'}
                  </code>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => copyShareableId(user?.user_shareable_id)}
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              </CardContent>
            </Card>

            {patientData && (
              <>
                <Card>
                  <CardHeader><CardTitle>Patient Information</CardTitle></CardHeader>
                  <CardContent className="text-sm space-y-1">
                    <p><strong>Name:</strong> {patientData.name}</p>
                    <p><strong>DOB:</strong> {dobLabel(patientData.dob)}</p>
                    {!isFamilyMode && !validDob(patientData.dob) && <Button variant="link" className="px-0" onClick={() => navigate('/settings')}>Add birth date (optional)</Button>}
                    <p><strong>Gender:</strong> {patientData.gender}</p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Share2 className="h-5 w-5" />
                      Patient Shareable ID
                    </CardTitle>
                    <CardDescription>Share this to allow document uploads.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center gap-2 p-3 bg-primary/10 border rounded-lg">
                      <code className="flex-1 font-mono text-sm font-bold text-primary">
                        {patientData.shareable_id}
                      </code>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyShareableId(patientData.shareable_id)}
                      >
                        <Copy className="h-3 w-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
                
                {/* Subscription Status Banner */}
                {subscription.currentPlan && !subscription.isLoading && (
                  <SubscriptionBanner
                    planName={subscription.currentPlan.display_name}
                    uploadsUsed={subscription.uploadsUsed}
                    uploadLimit={subscription.currentPlan.upload_limit}
                    className="mt-4"
                  />
                )}
              </>
            )}
          </div>

          <div className="lg:col-span-3">
            <div className="mb-6">
              <Button onClick={() => navigate('/document-timeline')} variant="outline">
                <Clock className="h-4 w-4 mr-2" /> View Timeline
              </Button>
            </div>

            <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
              <TabsList className="grid w-full grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 h-auto">
                <TabsTrigger value="summary"><Bot className="h-4 w-4 mr-1" />Summary</TabsTrigger>
                <TabsTrigger value="passport"><BookUser className="h-4 w-4 mr-1" />Passport</TabsTrigger>
                <TabsTrigger value="documents"><FileText className="h-4 w-4 mr-1" />Documents</TabsTrigger>
                <TabsTrigger value="search"><Search className="h-4 w-4 mr-1" />Search</TabsTrigger>
                <TabsTrigger value="wellbeing"><Heart className="h-4 w-4 mr-1" />Well-being</TabsTrigger>
                <TabsTrigger value="appointments"><Clock className="h-4 w-4 mr-1" />Appointments</TabsTrigger>
                <TabsTrigger value="book-appointment"><Calendar className="h-4 w-4 mr-1" />Book</TabsTrigger>
                <TabsTrigger value="upload"><Upload className="h-4 w-4 mr-1" />Upload</TabsTrigger>
                <TabsTrigger value="family"><Users className="h-4 w-4 mr-1" />Family</TabsTrigger>
              </TabsList>

              <TabsContent value="summary" className="mt-6" id="tab-content-summary">
                <SimplePatientDashboard
                  summary={summary}
                  isLoading={isSummaryLoading}
                  error={summaryError}
                  documents={documents}
                />
              </TabsContent>

              <TabsContent value="passport" className="mt-6" id="tab-content-passport">
                <div className="space-y-4"><VisitPack key={patientData.id} userId={user.id} linkedId={linkedId} patient={patientData} documents={documents} /><HealthPassport patient={patientData} summary={summary} isLoading={isSummaryLoading} summaryError={summaryError} /></div>
              </TabsContent>

              <TabsContent value="documents" className="mt-6" id="tab-content-documents">
                <div className="space-y-6">
                  {/* Prescriptions Section */}
                  <Card>
                    <CardHeader>
                      <CardTitle>My Prescriptions</CardTitle>
                      <CardDescription>Prescriptions created by your doctors</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {prescriptions.length > 0 ? (
                        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                          {prescriptions.map((rx) => (
                            <Card key={rx.id} className="p-4 flex flex-col justify-between">
                              <div className="space-y-3">
                                <h3 className="font-semibold text-sm">{rx.prescription_id}</h3>
                                <p className="text-xs text-muted-foreground">
                                  Dr. {rx.doctors?.users?.name || 'Unknown'}
                                </p>
                                <div className="space-y-1">
                                  <p className="text-xs text-muted-foreground">
                                    <Calendar className="h-3 w-3 inline mr-1" />
                                    {new Date(rx.created_at).toLocaleDateString()}
                                  </p>
                                  {rx.diagnosis && (
                                    <p className="text-xs"><strong>Diagnosis:</strong> {rx.diagnosis}</p>
                                  )}
                                </div>
                                {rx.medicines && rx.medicines.length > 0 && (
                                  <div className="space-y-1">
                                    <p className="text-xs font-semibold">Medicines:</p>
                                    {rx.medicines.slice(0, 2).map((med: any, i: number) => (
                                      <p key={i} className="text-xs text-muted-foreground">• {med.name}</p>
                                    ))}
                                    {rx.medicines.length > 2 && (
                                      <p className="text-xs text-muted-foreground">
                                        + {rx.medicines.length - 2} more
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="flex gap-2 mt-4">
                                <Button 
                                  size="sm" 
                                  variant="outline"
                                  onClick={() => {
                                    const win = window.open('', '_blank');
                                    if (!win) return;
                                    const esc = (s: any) =>
                                      String(s ?? '')
                                        .replace(/&/g, '&amp;')
                                        .replace(/</g, '&lt;')
                                        .replace(/>/g, '&gt;')
                                        .replace(/"/g, '&quot;')
                                        .replace(/'/g, '&#39;');
                                    const medsHtml = (rx.medicines || []).map((med: any) => `
                                      <div class="medicine">
                                        <p><strong>${esc(med.name)}</strong></p>
                                        <p>Dose: ${esc(med.dose)}</p>
                                        <p>Frequency: ${esc(med.frequency)}</p>
                                        ${med.duration ? `<p>Duration: ${esc(med.duration)}</p>` : ''}
                                        ${med.instructions ? `<p>Instructions: ${esc(med.instructions)}</p>` : ''}
                                      </div>
                                    `).join('');
                                    win.document.write(`
                                      <html>
                                        <head>
                                          <title>Prescription ${esc(rx.prescription_id)}</title>
                                          <style>
                                            body { font-family: Arial, sans-serif; padding: 40px; }
                                            h1 { color: #333; }
                                            .section { margin: 20px 0; }
                                            .medicine { padding: 10px; border-left: 3px solid #4CAF50; margin: 10px 0; }
                                          </style>
                                        </head>
                                        <body>
                                          <h1>Prescription: ${esc(rx.prescription_id)}</h1>
                                          <div class="section">
                                            <p><strong>Date:</strong> ${esc(new Date(rx.created_at).toLocaleDateString())}</p>
                                            <p><strong>Doctor:</strong> Dr. ${esc(rx.doctors?.users?.name || 'Unknown')}</p>
                                            ${rx.diagnosis ? `<p><strong>Diagnosis:</strong> ${esc(rx.diagnosis)}</p>` : ''}
                                          </div>
                                          <div class="section">
                                            <h2>Medicines</h2>
                                            ${medsHtml}
                                          </div>
                                          ${rx.advice ? `<div class="section"><h2>Advice</h2><p>${esc(rx.advice)}</p></div>` : ''}
                                        </body>
                                      </html>
                                    `);
                                    win.document.close();
                                  }}

                                >
                                  <FileText className="h-4 w-4 mr-2" />View
                                </Button>
                              </div>
                            </Card>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground text-center py-8">
                          {prescriptionsUnavailable ? "Could not load prescriptions. Refresh to try again." : "No prescriptions yet. Your doctor's prescriptions will appear here."}
                        </p>
                      )}
                    </CardContent>
                  </Card>

                  {/* Uploaded Documents - Visual Grid */}
                  <Card>
                    <CardHeader>
                      <CardTitle>Your Reports</CardTitle>
                      <CardDescription>Tap a report to see its health score and details</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {documents.length > 0 ? (
                        <DocumentsGrid
                          documents={documents}
                          onDownload={async (doc) => {
                            try {
                              const { triggerDocumentDownload } = await import('@/lib/storage');
                              await triggerDocumentDownload(doc.file_path, doc.filename);
                              toast({ title: "Download started" });
                            } catch (e: any) {
                              toast({ title: "Download failed", description: e.message, variant: "destructive" });
                            }
                          }}
                          onDelete={handleDeleteDocument}
                          canDelete={canDeleteDocument}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground text-center py-8">
                          No reports yet. Use the Upload tab to add your first report.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              <TabsContent value="search" className="mt-6" id="tab-content-search">
                {patientData && <EnhancedDocumentSearch patientId={patientData.id} />}
              </TabsContent>

              <TabsContent value="wellbeing" className="mt-6" id="tab-content-wellbeing">
                {patientData && <WellbeingPage patientId={patientData.id} />}
              </TabsContent>

              <TabsContent value="appointments" className="mt-6" id="tab-content-appointments">
                <AppointmentTracker
                  user={user}
                  showCalendarButton
                  targetPatientId={patientData?.id}
                  canManageAppointments={canManageActivePatientAppointments}
                />
              </TabsContent>

              <TabsContent value="book-appointment" className="mt-6" id="tab-content-book-appointment">
                <AppointmentBooking
                  user={user}
                  targetPatientId={patientData?.id}
                  targetPatientName={patientData?.name}
                  canManageAppointments={canManageActivePatientAppointments}
                />
              </TabsContent>
              
              <TabsContent value="upload" className="mt-6" id="tab-content-upload">
                {uploadTargetReady ? (
                  <DocumentUpload
                    key={patientData.id}
                    onUploadSuccess={onUploadSuccess}
                    targetPatientId={patientData.id}
                    targetPatientName={patientData.name}
                    canUpload={canUploadForActivePatient}
                  />
                ) : <p role="status" className="text-muted-foreground">Loading the selected patient before saving a report…</p>}
              </TabsContent>

              <TabsContent value="family" className="mt-6" id="tab-content-family">
                <FamilyAccessTab user={user} patientData={patientData} />
              </TabsContent>
            </Tabs>
          </div>
        </div>
        
        {patientData?.id && <MediBot patientId={patientData.id} />}
      </div>
    </ErrorBoundary>
  );
}