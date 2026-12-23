import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Users, UserPlus, LogOut, ShieldOff, Eye, Upload, Calendar, Loader2, ArrowRightLeft } from "lucide-react";
import { useActivePatient } from "@/contexts/ActivePatientContext";
import { useNavigate } from "react-router-dom";

interface FamilyAccessTabProps {
  user: any;
  patientData: any;
}

interface IncomingLink {
  id: string;
  patient_id: string;
  granted_at: string;
  permissions: any;
  patient: { id: string; name: string; shareable_id: string | null } | null;
}

interface PendingRequest {
  request_id: string;
  patient_id: string;
  requester_name: string | null;
  requester_email: string | null;
  requested_at: string;
}

interface OutgoingLink {
  id: string;
  family_user_id: string;
  granted_at: string;
  permissions: any;
  family_user: { id: string; name: string | null; email: string | null } | null;
}

/**
 * @function FamilyAccessTab
 * @description UI for managing family access — both directions:
 *   - "People I'm Helping": patients this user has access to (can leave)
 *   - "People With Access to My Records": family members linked to this user's patient (can revoke)
 */
export function FamilyAccessTab({ user, patientData }: FamilyAccessTabProps) {
  const { toast } = useToast();
  const { switchToPatient, activePatient } = useActivePatient();
  const navigate = useNavigate();
  const [helping, setHelping] = useState<IncomingLink[]>([]);
  const [helpers, setHelpers] = useState<OutgoingLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [review, setReview] = useState<PendingRequest | null>(null);
  const [allowUpload, setAllowUpload] = useState(false);
  const [allowAppointments, setAllowAppointments] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [pidInput, setPidInput] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSwitchTo = (link: IncomingLink) => {
    if (!link.patient) {
      toast({ title: "Cannot switch", description: "Patient details unavailable.", variant: "destructive" });
      return;
    }
    switchToPatient({
      patientId: link.patient.id,
      patientName: link.patient.name,
      shareableId: link.patient.shareable_id,
      permissions: link.permissions || {},
    });
    toast({
      title: `Now viewing ${link.patient.name}'s account`,
      description: "You can switch back at any time from the banner above.",
    });
    navigate("#summary");
  };

  const loadLinks = async () => {
    setLoading(true);
    setPending([]);
    try {
      const { data: pendingResult, error: pendingError } = await supabase.functions.invoke("link-family-access", {
        body: { action: "pending" },
      });
      if (pendingError || !Array.isArray(pendingResult?.requests)) {
        toast({ title: "Could not check pending requests", description: "Refresh to try again.", variant: "destructive" });
      } else {
        setPending(pendingResult.requests);
      }
      // 1. People I'm helping (where I am the family member)
      const { data: helpingData, error: helpingErr } = await supabase
        .from("family_access" as any)
        .select("id, patient_id, granted_at, permissions")
        .eq("family_user_id", user.id)
        .eq("is_active", true);

      if (helpingErr) throw helpingErr;

      // Hydrate patient info
      const patientIds = (helpingData || []).map((l: any) => l.patient_id);
      let patientsById: Record<string, any> = {};
      if (patientIds.length > 0) {
        const { data: patientsData } = await supabase
          .from("patients")
          .select("id, name, shareable_id")
          .in("id", patientIds);
        patientsById = (patientsData || []).reduce((acc: any, p: any) => {
          acc[p.id] = p;
          return acc;
        }, {});
      }

      setHelping(
        (helpingData || []).map((l: any) => ({
          ...l,
          patient: patientsById[l.patient_id] || null,
        }))
      );

      // 2. People with access to my records (only if I own a patient record)
      if (patientData?.id && patientData.created_by === user.id) {
        const { data: helperResult, error: helpersErr } = await supabase.functions.invoke("link-family-access", {
          body: { action: "helpers", patient_id: patientData.id },
        });
        if (helpersErr || !Array.isArray(helperResult?.helpers)) throw helpersErr || new Error("Could not review current helpers.");
        setHelpers(helperResult.helpers);
      } else {
        setHelpers([]);
      }
    } catch (err: any) {
      console.error("Failed to load family access:", err);
      toast({
        title: "Failed to load family access",
        description: err.message || "Please refresh and try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user?.id) loadLinks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, patientData?.id]);

  const handleLink = async () => {
    if (!pidInput.trim()) {
      toast({ title: "Patient ID required", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      const { data, error } = await supabase.functions.invoke("link-family-access", {
        body: { action: "request", shareable_id: pidInput.trim() },
      });
      if (error) throw error;
      if (data?.status !== "request_submitted") throw new Error("The request could not be confirmed.");

      toast({
        title: "Request submitted",
        description: "If the patient ID is valid, the patient must approve your request before you can access their records.",
      });
      setPidInput("");
      setLinkDialogOpen(false);
      await loadLinks();
    } catch (err: any) {
      toast({
        title: "Could not link",
        description: err.message || "Please verify the Patient Shareable ID and try again.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (approve: boolean) => {
    if (!review || reviewBusy) return;
    setReviewBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("link-family-access", {
        body: { action: "decide", request_id: review.request_id, approve,
          upload: approve && allowUpload, appointments: approve && allowAppointments },
      });
      if (error || data?.success !== true) throw new Error("Request expired, changed, or could not be saved.");
      toast({ title: approve ? "Access approved" : "Request declined" });
      setReview(null);
      await loadLinks();
    } catch (error: any) {
      toast({ title: "Decision not confirmed", description: error.message, variant: "destructive" });
      await loadLinks();
    } finally { setReviewBusy(false); }
  };

  const handleLeave = async (linkId: string, patientName?: string) => {
    if (!confirm(`Stop helping ${patientName || "this patient"}? You will lose access to their records.`)) return;
    try {
      const { data, error } = await supabase
        .from("family_access" as any)
        .delete()
        .eq("id", linkId).select("id");
      if (error || !data?.length) throw error || new Error("Access could not be confirmed removed.");
      toast({ title: "You have left", description: "Access removed." });
      await loadLinks();
    } catch (err: any) {
      toast({ title: "Failed to leave", description: err.message, variant: "destructive" });
    }
  };

  const handleRevoke = async (linkId: string, helperName?: string) => {
    if (!confirm(`Revoke access for ${helperName || "this person"}?`)) return;
    try {
      const { data, error } = await supabase
        .from("family_access" as any)
        .update({ is_active: false, revoked_at: new Date().toISOString() })
        .eq("id", linkId).eq("is_active", true).select("id");
      if (error || !data?.length) throw error || new Error("Revocation could not be confirmed.");
      toast({ title: "Access revoked", description: "They can no longer view your records." });
      await loadLinks();
    } catch (err: any) {
      toast({ title: "Failed to revoke", description: err.message, variant: "destructive" });
    }
  };

  const PermBadges = ({ permissions }: { permissions: any }) => (
    <div className="flex flex-wrap gap-1">
      {permissions?.view && (
        <Badge variant="secondary" className="text-xs"><Eye className="h-3 w-3 mr-1" />View</Badge>
      )}
      {permissions?.upload && (
        <Badge variant="secondary" className="text-xs"><Upload className="h-3 w-3 mr-1" />Upload</Badge>
      )}
      {permissions?.appointments && (
        <Badge variant="secondary" className="text-xs"><Calendar className="h-3 w-3 mr-1" />Appointments</Badge>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header + Add */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Users className="h-6 w-6 text-primary" />
            Family Access
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Help manage a family member's medical records, or control who can access yours.
          </p>
        </div>
        <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
          <DialogTrigger asChild>
            <Button>
              <UserPlus className="h-4 w-4 mr-2" />
              Request Family Access
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Request access to a family member's account</DialogTitle>
              <DialogDescription>
                Enter the Patient Shareable ID (PID) of the person you want to help. The patient must approve the request in Family Access before you can view records.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Input
                placeholder="MED-XXXXXXXX"
                value={pidInput}
                onChange={(e) => setPidInput(e.target.value.toUpperCase())}
                disabled={submitting}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !submitting) handleLink();
                }}
              />
              <p className="text-xs text-muted-foreground">
                Ask the patient to share their PID from their dashboard. Your profile name and confirmed account email will be shown to them.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setLinkDialogOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={handleLink} disabled={submitting}>
                {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Send Request
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Only owner-authorized pending requests are returned by the server. */}
      {pending.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Requests awaiting your approval</CardTitle>
            <CardDescription>No records are shared until you approve a request.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {pending.filter(r => r.patient_id === patientData?.id).map(r => (
              <div key={r.request_id} className="flex items-center justify-between gap-3 p-4 border rounded-lg flex-wrap">
                <div className="min-w-0">
                  <p className="font-medium">{r.requester_name || "Unnamed user"}</p>
                  <p className="text-sm break-all">{r.requester_email || "Email not confirmed"}</p>
                  <p className="text-xs text-muted-foreground">{new Date(r.requested_at).toLocaleDateString()}</p>
                </div>
                <Button variant="outline" onClick={() => {
                  setAllowUpload(false); setAllowAppointments(false); setReview(r);
                }}>Review request</Button>
              </div>
            ))}
            {!pending.some(r => r.patient_id === patientData?.id) && <p className="text-sm text-muted-foreground">Switch to your own patient profile to review requests.</p>}
          </CardContent>
        </Card>
      )}
      <Dialog open={!!review} onOpenChange={open => { if (!open && !reviewBusy) setReview(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Review family access</DialogTitle>
            <DialogDescription>Confirm you recognize {review?.requester_name || "the requester"} ({review?.requester_email || "email not confirmed"}). Approval shares your medical records with this account.</DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">View medical records</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowUpload} onChange={e => setAllowUpload(e.target.checked)} disabled={reviewBusy} /> Also allow uploads</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowAppointments} onChange={e => setAllowAppointments(e.target.checked)} disabled={reviewBusy} /> Also allow appointment management</label>
          <p className="text-xs text-muted-foreground">You can revoke access later. Only approve an account you trust.</p>
          <DialogFooter>
            <Button variant="outline" disabled={reviewBusy} onClick={() => handleDecision(false)}>Decline request</Button>
            <Button disabled={reviewBusy || !review?.requester_email} onClick={() => handleDecision(true)}>Approve selected access</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* People I'm Helping */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">People I'm Helping</CardTitle>
          <CardDescription>
            Patients whose records you can access. You can leave at any time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : helping.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">
              You are not currently helping anyone. Click "Request Family Access" to request access. The patient must approve first.
            </p>
          ) : (
            <div className="space-y-3">
              {helping.map((link) => (
                <div
                  key={link.id}
                  className="flex items-start justify-between gap-3 p-4 border border-border rounded-lg flex-wrap"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium">{link.patient?.name || "Unknown patient"}</p>
                      {link.patient?.shareable_id && (
                        <code className="text-xs text-muted-foreground font-mono">
                          {link.patient.shareable_id}
                        </code>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Linked {new Date(link.granted_at).toLocaleDateString()}
                    </p>
                    <PermBadges permissions={link.permissions} />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Button
                      size="sm"
                      onClick={() => handleSwitchTo(link)}
                      disabled={activePatient?.patientId === link.patient?.id}
                    >
                      <ArrowRightLeft className="h-4 w-4 mr-1" />
                      {activePatient?.patientId === link.patient?.id ? "Currently viewing" : "Open account"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleLeave(link.id, link.patient?.name)}
                    >
                      <LogOut className="h-4 w-4 mr-1" />
                      Leave
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* People With Access to My Records */}
      {patientData?.created_by === user.id && <Card>
        <CardHeader>
          <CardTitle className="text-lg">People With Access to My Records</CardTitle>
          <CardDescription>
            Family members who can manage your medical records. You can revoke access at any time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : helpers.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">
              No one currently has access to your records. Share your Patient ID
              {patientData?.shareable_id && (
                <> (<code className="font-mono text-xs">{patientData.shareable_id}</code>)</>
              )}{" "}
              with a trusted family member so they can request access. You decide whether to approve.
            </p>
          ) : (
            <div className="space-y-3">
              {helpers.map((link) => (
                <div
                  key={link.id}
                  className="flex items-start justify-between gap-3 p-4 border border-border rounded-lg flex-wrap"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <p className="font-medium">
                      {link.family_user?.name || link.family_user?.email || `Unidentified helper (link ${link.id.slice(0, 8)})`}
                    </p>
                    {link.family_user?.email && link.family_user?.name && (
                      <p className="text-xs text-muted-foreground">{link.family_user.email}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Granted {new Date(link.granted_at).toLocaleDateString()}
                    </p>
                    <PermBadges permissions={link.permissions} />
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() =>
                      handleRevoke(link.id, link.family_user?.name || link.family_user?.email || undefined)
                    }
                  >
                    <ShieldOff className="h-4 w-4 mr-1" />
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>}
    </div>
  );
}
