import { VisitPack } from "@/components/patient/VisitPack";
import { HealthPassport } from "@/components/patient/HealthPassport";
import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { MobileHeader } from "./MobileHeader";
import { MobileTabContent } from "./MobileTabContent";
import { MobileSummaryTab } from "./MobileSummaryTab";
import { MobileDocumentsTab } from "./MobileDocumentsTab";
import { MobileSearchTab } from "./MobileSearchTab";
import { MobileAppointmentsTab } from "./MobileAppointmentsTab";
import { MobileUploadTab } from "./MobileUploadTab";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { MediBot } from "@/components/MediBot";
import { MissingInfoDialog } from "@/components/MissingInfoDialog";
import AppointmentCalendar from "@/components/AppointmentCalendar";
import AppointmentBooking from "@/components/AppointmentBooking";
import { WellbeingPage } from "@/components/wellbeing/WellbeingPage";
import { PatientSummary as PatientSummaryType } from "@/types/patient-summary";
import { PulsingDot } from "@/components/PulsingDot";
import { FamilyModeBanner } from "@/components/family/FamilyModeBanner";
import { FamilyAccessTab } from "@/components/family/FamilyAccessTab";

interface MobilePatientDashboardProps {
  user: any;
  linkedId: string | null;
  patientData: any;
  documents: any[];
  prescriptions: any[];
  prescriptionsUnavailable?: boolean;
  summary: PatientSummaryType | null;
  isSummaryLoading: boolean;
  summaryError: Error | null;
  subscription: any;
  missingFields: any[];
  isMissingInfoDialogOpen: boolean;
  setMissingInfoDialogOpen: (open: boolean) => void;
  onDeleteDocument: (doc: any) => void;
  canDeleteDocument: (doc: any) => boolean;
  onUploadSuccess: () => void;
  refreshPatientData: () => Promise<void>;
  fetchPatientData: (userId: string) => Promise<void>;
  canUpload: boolean;
  uploadTargetReady: boolean;
  canManageAppointments: boolean;
}

export function MobilePatientDashboard({
  user,
  linkedId,
  patientData,
  documents,
  prescriptions,
  prescriptionsUnavailable,
  summary,
  isSummaryLoading,
  summaryError,
  subscription,
  missingFields,
  isMissingInfoDialogOpen,
  setMissingInfoDialogOpen,
  onDeleteDocument,
  canDeleteDocument,
  onUploadSuccess,
  refreshPatientData,
  fetchPatientData,
  canUpload,
  uploadTargetReady,
  canManageAppointments,
}: MobilePatientDashboardProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState(() => location.hash.replace("#", "") || "summary");
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const hash = location.hash.replace('#', '');
    if (hash) {
      setActiveTab(hash);
    }
    // Trigger entrance animation
    const timer = setTimeout(() => setIsLoaded(true), 100);
    return () => clearTimeout(timer);
  }, [location.hash]);

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    navigate(`#${tab}`, { replace: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case 'summary':
        return (
          <MobileSummaryTab
            summary={summary}
            isLoading={isSummaryLoading}
            error={summaryError}
            documents={documents}
            onRefresh={refreshPatientData}
          />
        );
      case 'passport':
        return <div className="space-y-4"><VisitPack key={patientData.id} userId={user.id} linkedId={linkedId} patient={patientData} documents={documents} /><HealthPassport patient={patientData} summary={summary} isLoading={isSummaryLoading} summaryError={summaryError} /></div>;
      case 'family':
        return <FamilyAccessTab user={user} patientData={patientData} />;
      case 'documents':
        return (
          <MobileDocumentsTab
            prescriptionsUnavailable={prescriptionsUnavailable}
            documents={documents}
            prescriptions={prescriptions}
            onDeleteDocument={onDeleteDocument}
            canDeleteDocument={canDeleteDocument}
          />
        );
      case 'search':
        return patientData ? (
          <MobileSearchTab patientId={patientData.id} />
        ) : null;
      case 'wellbeing':
        return patientData ? (
          <WellbeingPage patientId={patientData.id} />
        ) : null;
      case 'appointments':
        return (
          <MobileAppointmentsTab
            user={user}
            targetPatientId={patientData?.id}
            canManageAppointments={canManageAppointments}
          />
        );
      case 'calendar':
        return <AppointmentCalendar user={user} />;
      case 'book-appointment':
        return (
          <AppointmentBooking
            user={user}
            targetPatientId={patientData?.id}
            targetPatientName={patientData?.name}
            canManageAppointments={canManageAppointments}
          />
        );
      case 'upload':
        return uploadTargetReady ? (
          <MobileUploadTab
            key={patientData.id}
            onUploadSuccess={onUploadSuccess}
            targetPatientId={patientData.id}
            targetPatientName={patientData.name}
            canUpload={canUpload}
          />
        ) : <p role="status" className="p-4 text-muted-foreground">Loading the selected patient before saving a report…</p>;
      default:
        return (
          <MobileSummaryTab
            summary={summary}
            isLoading={isSummaryLoading}
            error={summaryError}
            documents={documents}
            onRefresh={refreshPatientData}
          />
        );
    }
  };

  return (
    <div 
      className={`mobile-dashboard fixed inset-0 flex flex-col bg-background transition-opacity duration-500 ${
        isLoaded ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Missing info dialog */}
      {patientData && missingFields.length > 0 && (
        <MissingInfoDialog
          patientId={patientData.id}
          missingFields={missingFields}
          open={isMissingInfoDialogOpen}
          onOpenChange={setMissingInfoDialogOpen}
          onUpdate={() => fetchPatientData(user.id)}
        />
      )}

      {/* Sticky Header with status indicator */}
      <div className="relative">
        <MobileHeader
          patientData={patientData}
          user={user}
          subscription={subscription}
        />
        {/* Connected status indicator */}
        <div className="absolute top-3 right-14 flex items-center gap-1.5">
          <PulsingDot color="green" size="sm" />
          <span className="text-xs text-muted-foreground">Synced</span>
        </div>
      </div>

      {/* Scrollable Content Area with animation */}
      <MobileTabContent className="pt-4">
        <div className="px-4">
          <FamilyModeBanner verifiedPatient={patientData} />
        </div>
        <div 
          className={`transition-all duration-300 ${
            isLoaded ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
          }`}
        >
          {renderTabContent()}
        </div>
      </MobileTabContent>

      {/* MediBot */}
      {patientData && <MediBot patientId={patientData.id} />}

      {/* Fixed Bottom Navigation with animation */}
      <div 
        className={`transition-all duration-500 ${
          isLoaded ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <MobileBottomNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
        />
      </div>
    </div>
  );
}