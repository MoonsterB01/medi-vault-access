import { canSendAppointmentNotification } from "./authorization.ts";

Deno.test("patient or family appointment permission cannot send false confirmations", () => {
  if (canSendAppointmentNotification({
    isServiceRole: false,
    hasAppointmentPermission: true,
    isDoctor: false,
    isHospitalStaff: false,
    isAdmin: false,
    status: "confirmed",
  })) {
    throw new Error("Expected a patient-side caller to be unable to confirm an appointment");
  }
});

Deno.test("authorized provider or service role can send a saved status notification", () => {
  if (!canSendAppointmentNotification({
    isServiceRole: false,
    hasAppointmentPermission: false,
    isDoctor: true,
    isHospitalStaff: false,
    isAdmin: false,
    status: "confirmed",
  }) || !canSendAppointmentNotification({
    isServiceRole: true,
    hasAppointmentPermission: false,
    isDoctor: false,
    isHospitalStaff: false,
    isAdmin: false,
    status: "confirmed",
  })) {
    throw new Error("Expected authorized provider and service callers to be allowed");
  }
});

Deno.test("unrelated callers cannot send appointment notifications", () => {
  if (canSendAppointmentNotification({
    isServiceRole: false,
    hasAppointmentPermission: false,
    isDoctor: false,
    isHospitalStaff: false,
    isAdmin: false,
    status: "cancelled",
  })) {
    throw new Error("Expected an unrelated caller to be denied");
  }
});