export interface AppointmentNotificationAccess {
  isServiceRole: boolean;
  hasAppointmentPermission: boolean;
  isDoctor: boolean;
  isHospitalStaff: boolean;
  isAdmin: boolean;
  status: string;
}

export function canSendAppointmentNotification(access: AppointmentNotificationAccess): boolean {
  if (access.isServiceRole) return true;
  const provider = access.isDoctor || access.isHospitalStaff || access.isAdmin;
  if ((access.status === "confirmed" || access.status === "completed") && !provider) return false;
  return provider || access.hasAppointmentPermission;
}