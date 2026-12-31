import { validDob } from "@/lib/patient-dob";
import { supabase } from "@/integrations/supabase/client";
import { matchesPatientScope, viewPermissions } from "@/lib/patient-profile-scope";

export async function verifyFamilyView(userId: string, linkedId: string) {
  const { data, error } = await supabase.from("family_access")
    .select("permissions").eq("patient_id", linkedId).eq("family_user_id", userId).eq("is_active", true).maybeSingle();
  const permission = !error && data ? viewPermissions(data.permissions) : null;
  if (!permission) throw new Error("This family profile is unavailable or your access has changed.");
  return permission;
}
export async function resolvePatientProfile(userId: string, linkedId: string | null, stillCurrent: () => boolean, createOwn = false) {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || auth.user?.id !== userId || !stillCurrent()) throw new Error("Please sign in again.");
  if (linkedId) await verifyFamilyView(userId, linkedId);
  if (!stillCurrent()) throw new Error("Profile changed.");
  const query = supabase.from("patients").select("*");
  const { data, error } = linkedId
    ? await query.eq("id", linkedId).maybeSingle()
    : await query.eq("created_by", userId).is("hospital_id", null).maybeSingle();
  if (error || !stillCurrent()) throw new Error("Patient profile could not be loaded.");
  if (data) {
    if (!matchesPatientScope(data, userId, linkedId)) throw new Error("Patient profile does not match the selection.");
    return data;
  }
  // Never create a fallback patient when a linked profile is unavailable.
  if (linkedId || !createOwn) throw new Error("Selected profile unavailable.");
  const { data: account } = await supabase.from("users").select("name").eq("id", userId).maybeSingle();
  if (!stillCurrent()) throw new Error("Profile changed.");
  const patientName = account?.name || auth.user.user_metadata?.full_name || auth.user.user_metadata?.name || "New Patient";
  const declaredDob = auth.user.user_metadata?.dob;
  const { data: created, error: creationError } = await supabase.from("patients").insert({
    name: patientName, dob: validDob(declaredDob) ? declaredDob : null,
    gender: "Not Specified", primary_contact: auth.user.email || "", created_by: userId
  }).select().single();
  if (creationError || !created || !stillCurrent() || !matchesPatientScope(created, userId, null)) throw new Error("Patient profile could not be created. Retry.");
  return created;
}
