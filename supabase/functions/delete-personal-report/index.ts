// QA candidate: personal unprocessed self-uploaded reports only.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.53.0";
import { authenticateRequest } from "../_shared/auth.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const reply = (body: Record<string, unknown>, status=200) => new Response(JSON.stringify(body), {status, headers:{...cors,"Content-Type":"application/json"}});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pending = () => reply({status:"pending",message:"Deletion could not be completed yet. Retry to finish."},202);
const review = () => reply({status:"requires_review",message:"This report needs additional review before safe deletion. It has not been confirmed deleted."},409);
Deno.serve(async (req) => {
  if (req.method==="OPTIONS") return new Response(null,{headers:cors});
  if (req.method!=="POST") return reply({error:"Method not allowed"},405);
  try {
    const caller=await authenticateRequest(req);
    // No service-role shortcut or actor supplied by client.
    if(!caller || caller.isServiceRole || !caller.userId) return reply({error:"Not authenticated"},401);
    let body;
    try {body=await req.json()} catch {return reply({error:"Invalid request"},400)}
    if(typeof body?.documentId!=="string" || !uuid.test(body.documentId)) return reply({error:"Invalid report ID"},400);
    const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
    const args={p_actor:caller.userId,p_doc:body.documentId};
    const {data:job,error}=await admin.rpc("reserve_report_deletion",args);
    if(error || !job) return pending();
    if(job.status==="not_found") return reply({error:"Report not found"},404);
    if(job.status==="complete") return reply({status:"complete"});
    if(job.status==="requires_review") return review();
    if(job.status!=="pending" || job.bucket!=="medical-documents" || typeof job.file_path!=="string" ||
      !uuid.test(job.file_path.split("/")[0]) || job.file_path.split("/").some((s:string)=>!s||s===".."||s===".") || job.file_path.includes("\\")) return pending();
    // Storage metadata must not be modified through database SQL. Use the storage API.
    const {error:removeError}=await admin.storage.from(job.bucket).remove([job.file_path]);
    if(removeError)return pending();
    const {data:status,error:finalError}=await admin.rpc("finalize_report_deletion",args);
    if(finalError)return pending();
    if(status==="complete")return reply({status:"complete"});
    if(status==="requires_review")return review();
    return pending();
  } catch {
    // The durable reservation remains retryable; do not falsely confirm deletion.
    return pending();
  }
});
