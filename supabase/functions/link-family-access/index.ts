import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return respond({ error: "Not authenticated" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: identity, error: identityError } = await caller.auth.getUser();
    if (identityError || !identity.user) return respond({ error: "Not authenticated" }, 401);
    const actor = identity.user.id;
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return respond({ error: "Invalid request" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return respond({ error: "Invalid request" }, 400);
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // Old clients interpret success as an active grant; fail closed until refreshed.
    if (body.action == null) return respond({ error: "Refresh MediVault to request family access" }, 409);
    const action = body.action;
    if (action === "request") {
      if (!identity.user.email_confirmed_at || !identity.user.email)
        return respond({ error: "Confirm your account email before requesting family access" }, 403);
      if (typeof body.shareable_id !== "string" || !body.shareable_id.trim() || body.shareable_id.length > 64)
        return respond({ error: "Enter a valid Patient Shareable ID" }, 400);
      const { error } = await admin.rpc("request_family_consent", { p_actor: actor, p_pid: body.shareable_id });
      if (error) throw error;
      return respond({ success: true, status: "request_submitted" });
    }
    if (action === "pending") {
      const { data, error } = await admin.rpc("pending_family_consent", { p_actor: actor });
      if (error) throw error;
      const requests = await Promise.all((data ?? []).map(async (r: any) => {
        const { data: profile, error: profileError } = await admin.auth.admin.getUserById(r.requester_id);
        if (profileError || !profile.user) return null;
        const confirmed = Boolean(profile.user.email_confirmed_at && profile.user.email);
        return { request_id: r.request_id, patient_id: r.patient_id, requester_name: r.requester_name,
          requester_email: confirmed ? profile.user.email : null, requested_at: r.requested_at };
      }));
      return respond({ requests: requests.filter(Boolean) });
    }
    if (action === "helpers") {
      if (typeof body.patient_id !== "string" || !uuid.test(body.patient_id))
        return respond({ error: "Invalid patient" }, 400);
      // Verify the signed-in caller owns this exact patient using caller RLS.
      const { data: patient, error: patientError } = await caller.from("patients")
        .select("id").eq("id", body.patient_id).eq("created_by", actor).maybeSingle();
      if (patientError) throw patientError;
      if (!patient) return respond({ error: "Only the patient owner can review helpers" }, 403);
      const { data: links, error: linksError } = await caller.from("family_access")
        .select("id, family_user_id, granted_at, permissions").eq("patient_id", patient.id)
        .eq("is_active", true).is("revoked_at", null);
      if (linksError) throw linksError;
      const helpers = await Promise.all((links ?? []).map(async (link: any) => {
        const [{ data: profile }, { data: authProfile }] = await Promise.all([
          admin.from("users").select("name").eq("id", link.family_user_id).maybeSingle(),
          admin.auth.admin.getUserById(link.family_user_id),
        ]);
        const verifiedEmail = authProfile?.user?.email_confirmed_at ? authProfile.user.email : null;
        return { ...link, family_user: { id: link.family_user_id, name: profile?.name ?? null, email: verifiedEmail ?? null } };
      }));
      return respond({ helpers });
    }
    if (action === "decide") {
      if (typeof body.request_id !== "string" || !uuid.test(body.request_id) || typeof body.approve !== "boolean" ||
          typeof body.upload !== "boolean" || typeof body.appointments !== "boolean")
        return respond({ error: "Invalid decision" }, 400);
      if (body.approve) {
        const { data: pending, error: requestError } = await admin.from("family_access_requests")
          .select("requester_id").eq("id", body.request_id).eq("owner_id", actor).eq("status", "pending").maybeSingle();
        if (requestError) throw requestError;
        if (!pending) return respond({ error: "Request unavailable or already decided" }, 409);
        const { data: profile, error: profileError } = await admin.auth.admin.getUserById(pending.requester_id);
        if (profileError || !profile.user?.email_confirmed_at || !profile.user.email)
          return respond({ error: "Requester must confirm their account email" }, 409);
      }
      const { data, error } = await admin.rpc("decide_family_consent", {
        p_actor: actor, p_request: body.request_id, p_approve: body.approve,
        p_upload: body.upload, p_appointments: body.appointments,
      });
      if (error) throw error;
      if (data !== true) return respond({ error: "Request unavailable or already decided" }, 409);
      return respond({ success: true, status: body.approve ? "approved" : "declined" });
    }
    return respond({ error: "Invalid action" }, 400);
  } catch (error) {
    console.error("Family consent operation failed", error instanceof Error ? error.name : "database error");
    return respond({ error: "Could not complete family access request. Please try again." }, 500);
  }
});
