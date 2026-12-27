-- Additional guard after production catalog parity: feedback and keyword rows require review.
create or replace function public.report_has_derived_refs(p_patient uuid,p_doc uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.diagnoses where lower(source_docs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.medications where lower(source_docs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.visits where lower(documents::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.alerts where lower(evidence_docs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.manual_corrections where lower(docrefs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.labs where source_doc=p_doc)
      or exists(select 1 from public.document_extractions where document_id=p_doc)
      or exists(select 1 from public.document_feedback where document_id=p_doc)
      or exists(select 1 from public.document_keywords where document_id=p_doc);
$$;
revoke execute on function public.report_has_derived_refs(uuid,uuid) from public,anon,authenticated;
grant execute on function public.report_has_derived_refs(uuid,uuid) to service_role;

create trigger guard_report_ref before insert or update of document_id on public.document_feedback for each row execute function medivault_private.guard_derived_report_ref('document_id');
create trigger guard_report_ref before insert or update of document_id on public.document_keywords for each row execute function medivault_private.guard_derived_report_ref('document_id');

-- Only canonical UUID-based originals from the normal web upload flow.
create or replace function public.reserve_report_deletion(p_actor uuid,p_doc uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare d public.documents%rowtype; j public.report_deletion_jobs%rowtype;
begin
  if p_actor is null or p_doc is null then return jsonb_build_object('status','not_found'); end if;
  select * into j from public.report_deletion_jobs where document_id=p_doc and requested_by=p_actor;
  if found and j.status='complete' then
    if exists(select 1 from public.patients where id=j.patient_id and created_by=p_actor) then
      return jsonb_build_object('status','complete');
    end if;
    return jsonb_build_object('status','not_found');
  end if;
  select d0.* into d from public.documents d0 join public.patients p on p.id=d0.patient_id
    where d0.id=p_doc and p.created_by=p_actor for update of d0 for share of p;
  if not found then return jsonb_build_object('status','not_found'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||d.file_path,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('patient-summary:'||d.patient_id::text,0));
  select * into j from public.report_deletion_jobs where document_id=p_doc;
  if found then
    if j.requested_by<>p_actor or j.patient_id<>d.patient_id or j.file_path<>d.file_path or public.report_has_derived_refs(d.patient_id,d.id) then
      return jsonb_build_object('status','requires_review');
    end if;
    return jsonb_build_object('status','pending','file_path',j.file_path,'bucket',j.bucket);
  end if;
  if not exists(select 1 from public.users u where u.id=p_actor and u.role='patient')
    or not exists(select 1 from public.patients p where p.id=d.patient_id and p.hospital_id is null)
    or d.uploaded_by<>p_actor
    or d.file_path not like d.patient_id::text||'/%'
    or d.file_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-'
    or substring(d.file_path from 75) is distinct from d.filename
    or d.summary_generated_at is not null
    or d.user_verified_category is not null
    or coalesce(d.medical_keyword_count,0)>0
    or coalesce(cardinality(d.content_keywords),0)>0
    or length(d.file_path)<=37 or d.file_path ~ '(^|/)(\.|\.\.)(/|$)' or strpos(d.file_path,chr(92))>0
    or coalesce(d.extracted_entities,'{}'::jsonb)<>'{}'::jsonb
    or coalesce(trim(d.ai_summary),'')<>''
    or public.report_has_derived_refs(d.patient_id,d.id)
    or exists(select 1 from public.documents d2 where d2.file_path=d.file_path and d2.id<>d.id)
    or exists(select 1 from storage.objects o where o.bucket_id='medical_records' and o.name=d.file_path)
    then return jsonb_build_object('status','requires_review');
  end if;
  insert into public.report_deletion_jobs(document_id,patient_id,requested_by,file_path,bucket) values(d.id,d.patient_id,p_actor,d.file_path,'medical-documents');
  return jsonb_build_object('status','pending','file_path',d.file_path,'bucket','medical-documents');
end; $$;

revoke execute on function public.reserve_report_deletion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_report_deletion(uuid,uuid) to service_role;
