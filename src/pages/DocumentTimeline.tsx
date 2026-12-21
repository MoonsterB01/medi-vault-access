import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, FileText, Search, Users } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActivePatient } from "@/contexts/ActivePatientContext";
import { supabase } from "@/integrations/supabase/client";

interface DocumentData {
  id: string;
  filename: string;
  document_type: string | null;
  description: string | null;
  uploaded_at: string | null;
}

interface PatientOption {
  id: string;
  name: string;
}

interface DocumentTimelineProps {
  user?: { id: string } | null;
}

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "Asia/Kolkata",
};

function uploadedDate(value: string | null) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return "Upload date unknown";
  return `Uploaded ${new Date(value).toLocaleDateString("en-IN", DATE_FORMAT)}`;
}

export default function DocumentTimeline({ user }: DocumentTimelineProps = {}) {
  const { activePatient, isFamilyMode } = useActivePatient();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  const [availablePatientsKey, setAvailablePatientsKey] = useState("");
  const [stateProfileKey, setStateProfileKey] = useState("");
  const [availablePatients, setAvailablePatients] = useState<PatientOption[]>([]);
  const [selectedOwnPatientId, setSelectedOwnPatientId] = useState("");
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);
  const [selectedProfileKey, setSelectedProfileKey] = useState("");
  const [documents, setDocuments] = useState<DocumentData[]>([]);
  const [documentsProfileKey, setDocumentsProfileKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const activeProfileKey = JSON.stringify([
    user?.id ?? null,
    isFamilyMode ? "family" : "own",
    activePatient?.permissions?.view ?? null,
    isFamilyMode ? activePatient?.patientId ?? null : selectedOwnPatientId || null,
  ]);
  const currentIdentity = useRef(activeProfileKey);
  currentIdentity.current = activeProfileKey;
  const visibleAvailablePatients = availablePatientsKey === activeProfileKey ? availablePatients : [];
  const visibleError = stateProfileKey === activeProfileKey ? error : null;
  const visibleLoading = stateProfileKey !== activeProfileKey || loading;

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!params.has("q")) return;
    params.delete("q");
    navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash }, { replace: true });
  }, [location.pathname, location.search, location.hash, navigate]);
  const visiblePatient = selectedProfileKey === activeProfileKey ? selectedPatient : null;
  const visibleDocuments = documentsProfileKey === activeProfileKey ? documents : [];

  useEffect(() => {
    const currentRequest = ++requestId.current;
    const isCurrent = () => currentRequest === requestId.current && currentIdentity.current === activeProfileKey;
    setStateProfileKey(activeProfileKey);
    setAvailablePatients([]);
    setAvailablePatientsKey("");
    setLoading(true);
    setError(null);
    setSelectedPatient(null);
    setSelectedProfileKey("");
    setDocuments([]);
    setDocumentsProfileKey("");

    const loadTimeline = async () => {
      if (!user?.id) {
        setError("Sign in to view your records timeline.");
        return;
      }

      if (isFamilyMode) {
        setAvailablePatients([]);
        if (!activePatient?.patientId || activePatient.permissions?.view !== true) {
          setError("You do not have view access to this linked profile. Ask the patient to restore access or choose another profile.");
          return;
        }

        const { data: patient, error: patientError } = await supabase
          .from("patients")
          .select("id, name")
          .eq("id", activePatient.patientId)
          .maybeSingle();

        if (!isCurrent()) return;
        if (patientError) throw patientError;
        if (!patient) {
          setError("This family profile is unavailable or your access has been revoked. No other profile has been opened.");
          return;
        }

        setSelectedPatient(patient);
        setSelectedProfileKey(activeProfileKey);

        const { data, error: documentsError } = await supabase
          .from("documents")
          .select("id, filename, document_type, description, uploaded_at")
          .eq("patient_id", patient.id)
          .order("uploaded_at", { ascending: false });

        if (!isCurrent()) return;
        if (documentsError) throw documentsError;
        setDocuments(data || []);
        setDocumentsProfileKey(activeProfileKey);
        return;
      }

      const { data: patients, error: patientsError } = await supabase
        .from("patients")
        .select("id, name")
        .eq("created_by", user.id)
        .order("name", { ascending: true });

      if (!isCurrent()) return;
      if (patientsError) throw patientsError;

      const ownedPatients = patients || [];
      setAvailablePatients(ownedPatients);
      setAvailablePatientsKey(activeProfileKey);
      const requestedPatient = ownedPatients.find((patient) => patient.id === selectedOwnPatientId);
      const patient = requestedPatient || (ownedPatients.length === 1 ? ownedPatients[0] : null);

      if (!patient) {
        if (selectedOwnPatientId) setSelectedOwnPatientId("");
        return;
      }
      if (patient.id !== selectedOwnPatientId) {
        setSelectedOwnPatientId(patient.id);
        return;
      }

      const profileKey = activeProfileKey;
      setSelectedPatient(patient);
      setSelectedProfileKey(profileKey);

      const { data, error: documentsError } = await supabase
        .from("documents")
        .select("id, filename, document_type, description, uploaded_at")
        .eq("patient_id", patient.id)
        .order("uploaded_at", { ascending: false });

      if (!isCurrent()) return;
      if (documentsError) throw documentsError;
      setDocuments(data || []);
      setDocumentsProfileKey(profileKey);
    };

    loadTimeline()
      .catch((timelineError: { message?: string }) => {
        if (!isCurrent()) return;
        setDocuments([]);
        setDocumentsProfileKey("");
        setError(timelineError.message || "Could not load this records timeline. Please try again.");
      })
      .finally(() => {
        if (isCurrent()) setLoading(false);
      });

    return () => {
      if (currentRequest === requestId.current) requestId.current += 1;
    };
  }, [user?.id, isFamilyMode, activePatient?.patientId, activePatient?.permissions?.view, activeProfileKey, selectedOwnPatientId]);

  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return visibleDocuments;
    return visibleDocuments.filter((document) =>
      document.filename?.toLowerCase().includes(query) ||
      document.description?.toLowerCase().includes(query)
    );
  }, [searchQuery, visibleDocuments]);

  const groupedDocuments = useMemo(() => {
    return filteredDocuments.reduce((groups, document) => {
      const date = uploadedDate(document.uploaded_at);
      groups[date] = [...(groups[date] || []), document];
      return groups;
    }, {} as Record<string, DocumentData[]>);
  }, [filteredDocuments]);

  const handlePatientSelect = (patientId: string) => {
    requestId.current += 1;
    setDocuments([]);
    setDocumentsProfileKey("");
    setSelectedPatient(null);
    setSelectedProfileKey("");
    setError(null);
    setSelectedOwnPatientId(patientId);
  };

  return (
    <div className="container mx-auto max-w-5xl px-4 py-6 sm:py-8">
      <h1 className="text-2xl sm:text-3xl font-bold mb-2">Records Timeline</h1>
      <p className="text-muted-foreground mb-6">Find a report by its name or description, then open the original.</p>

      {!isFamilyMode && visibleAvailablePatients.length > 1 && (
        <div className="mb-6 max-w-sm space-y-2">
          <Label htmlFor="patient-select">Patient profile</Label>
          <Select value={selectedOwnPatientId} onValueChange={handlePatientSelect}>
            <SelectTrigger id="patient-select">
              <SelectValue placeholder="Choose a patient profile" />
            </SelectTrigger>
            <SelectContent>
              {visibleAvailablePatients.map((patient) => (
                <SelectItem key={patient.id} value={patient.id}>{patient.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {visiblePatient && (
        <div className="mb-6 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-4">
          <span className="text-sm text-muted-foreground">Viewing records for</span>
          <span className="font-semibold">{visiblePatient.name}</span>
          <Badge variant="secondary">{isFamilyMode ? "Linked family profile" : "Your profile"}</Badge>
        </div>
      )}

      {visibleError && (
        <Alert variant="destructive" className="mb-6">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Records unavailable</AlertTitle>
          <AlertDescription>{visibleError}</AlertDescription>
        </Alert>
      )}

      {visibleLoading ? (
        <div className="flex items-center justify-center p-12" role="status" aria-label="Loading records timeline">
          <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
        </div>
      ) : !visibleError && visiblePatient ? (
        <>
          <div className="relative mb-8 max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search reports by name or description"
              placeholder="Search report name or description"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="pl-9"
            />
          </div>

          {Object.keys(groupedDocuments).length > 0 ? (
            <div className="space-y-8">
              {Object.entries(groupedDocuments).map(([date, datedDocuments]) => (
                <section key={date} aria-label={date}>
                  <h2 className="mb-4 border-b pb-2 text-lg font-semibold">{date}</h2>
                  <div className="space-y-4">
                    {datedDocuments.map((document) => (
                      <Card key={document.id}>
                        <CardHeader className="pb-3">
                          <CardTitle className="break-words text-lg">{document.filename || "Untitled report"}</CardTitle>
                          <CardDescription className="capitalize">
                            {(document.document_type || "report").replace(/_/g, " ")}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                          {document.description ? (
                            <p className="min-w-0 text-sm text-muted-foreground">{document.description}</p>
                          ) : <span />}
                          <Button asChild className="w-full shrink-0 sm:w-auto">
                            <Link to={`/document/${document.id}`} aria-label={`Open report ${document.filename || "Untitled report"}`}>
                              Open report <ArrowRight className="ml-2 h-4 w-4" />
                            </Link>
                          </Button>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="py-16 text-center text-muted-foreground">
              <FileText className="mx-auto mb-4 h-12 w-12" />
              <h2 className="mb-2 text-lg font-semibold text-foreground">
                {searchQuery ? "No matching reports" : "No reports yet"}
              </h2>
              <p>{searchQuery ? "Try a different report name or description." : "Reports uploaded for this profile will appear here."}</p>
            </div>
          )}
        </>
      ) : !visibleError && !visibleLoading ? (
        <div className="py-16 text-center text-muted-foreground">
          <Users className="mx-auto mb-4 h-12 w-12" />
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            {visibleAvailablePatients.length === 0 ? "No patient profiles found" : "Choose a patient profile"}
          </h2>
          <p>{visibleAvailablePatients.length === 0 ? "Create a patient profile before using the records timeline." : "Select a profile above to see only its reports."}</p>
        </div>
      ) : null}
    </div>
  );
}
