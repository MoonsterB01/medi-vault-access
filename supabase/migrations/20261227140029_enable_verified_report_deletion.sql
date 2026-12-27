-- QA candidate: personal vault, unprocessed self-uploaded originals only.
-- A derived or provider-managed report requires review; do not guess which clinical data to remove.
create table public.report_deletion_jobs(
  document_id uuid primary key,
  patient_id uuid not null,
  requested_by uuid not null,
  file_path text,
  bucket text,
  status text not null default 'pending' check(status in ('pending','finalizing','complete')),
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((status='complete' and file_path is null and bucket is null) or
         (status<>'complete' and file_path is not null and bucket='medical-documents'))
);
create unique index report_deletion_pending_path on public.report_deletion_jobs(file_path) where status<>'complete';
alter table public.report_deletion_jobs enable row level security;
revoke all on public.report_deletion_jobs from public, anon, authenticated;
grant select,insert,update on public.report_deletion_jobs to service_role;

create schema if not exists medivault_private;
revoke all on schema medivault_private from public,anon,authenticated;

-- All changes of a reserved source are frozen until cleaning or review.
-- Patient-owner direct DELETE (cached clients) is refused rather than returning
-- zero rows or allowing a row-only removal. Provider/staff workflows unaffected.
create function medivault_private.guard_report_deletion() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_path text; v_id uuid; v_job_status text;
begin
  if tg_op='DELETE' then
    v_path:=old.file_path; v_id:=old.id;
  else
    v_path:=new.file_path; v_id:=new.id;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||v_path,0));
  if tg_op='UPDATE' and old.file_path is distinct from new.file_path then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||old.file_path,0));
  end if;
  select status into v_job_status from public.report_deletion_jobs where document_id=v_id and status<>'complete';
  if tg_op='DELETE' then
    if v_job_status='finalizing' and pg_catalog.current_setting('role',true)='service_role' then return old; end if;
    if v_job_status is not null then raise exception 'Report deletion is pending' using errcode='55000'; end if;
    if auth.uid() is not null and exists (
       select 1 from public.patients p where p.id=old.patient_id and p.created_by=auth.uid()
    ) then raise exception 'Refresh MediVault to use verified report deletion' using errcode='55000'; end if;
    return old;
  end if;
  if v_job_status is not null or exists (
    select 1 from public.report_deletion_jobs j where j.file_path=v_path and j.status<>'complete'
  ) then raise exception 'Report deletion is pending' using errcode='55000'; end if;
  return new;
end; $$;
revoke all on function medivault_private.guard_report_deletion() from public,anon,authenticated;
create trigger guard_report_deletion before insert or update or delete on public.documents
for each row execute function medivault_private.guard_report_deletion();

-- Reader is service role only. Conservative substring matching avoids accidentally
-- dropping a multi-source/manual clinical item, including uncommon legacy JSON shapes.
create function public.report_has_derived_refs(p_patient uuid,p_doc uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.diagnoses where patient_id=p_patient and source_docs::text like '%'||p_doc::text||'%')
      or exists(select 1 from public.medications where patient_id=p_patient and source_docs::text like '%'||p_doc::text||'%')
      or exists(select 1 from public.visits where patient_id=p_patient and documents::text like '%'||p_doc::text||'%')
      or exists(select 1 from public.alerts where patient_id=p_patient and evidence_docs::text like '%'||p_doc::text||'%')
      or exists(select 1 from public.manual_corrections where patient_id=p_patient and docrefs::text like '%'||p_doc::text||'%')
      or exists(select 1 from public.labs where patient_id=p_patient and source_doc=p_doc)
      or exists(select 1 from public.document_extractions where patient_id=p_patient and document_id=p_doc);
$$;

create function public.reserve_report_deletion(p_actor uuid,p_doc uuid) returns jsonb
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

-- A storage response alone is not evidence of deletion. Check exact metadata
-- read-only after removal via Storage API, then atomically remove row/cache.
create function public.finalize_report_deletion(p_actor uuid,p_doc uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare j public.report_deletion_jobs%rowtype; d public.documents%rowtype;
begin
  select * into j from public.report_deletion_jobs where document_id=p_doc and requested_by=p_actor;
  if not found or not exists(select 1 from public.patients where id=j.patient_id and created_by=p_actor) then return 'not_found'; end if;
  if j.status='complete' then return 'complete'; end if;
  select d0.* into d from public.documents d0 join public.patients p on p.id=d0.patient_id
    where d0.id=p_doc and p.created_by=p_actor for update of d0 for share of p;
  if not found then
    if exists(select 1 from public.report_deletion_jobs where document_id=p_doc and requested_by=p_actor and status='complete') then return 'complete'; end if;
    return 'requires_review';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||d.file_path,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('patient-summary:'||d.patient_id::text,0));
  select * into j from public.report_deletion_jobs where document_id=p_doc and requested_by=p_actor for update;
  if not found or j.status<>'pending' or j.file_path<>d.file_path or j.patient_id<>d.patient_id then return 'requires_review'; end if;
  if exists(select 1 from storage.objects o where o.bucket_id in ('medical-documents','medical_records') and o.name=j.file_path) then return 'pending'; end if;
  if public.report_has_derived_refs(d.patient_id,d.id) or exists(select 1 from public.documents d2 where d2.file_path=d.file_path and d2.id<>d.id)
    then return 'requires_review'; end if;
  update public.report_deletion_jobs set status='finalizing' where document_id=p_doc;
  delete from public.patient_summaries where patient_id=j.patient_id;
  delete from public.documents where id=p_doc and patient_id=j.patient_id;
  if not found then raise exception 'Report row was not removed'; end if;
  update public.report_deletion_jobs set status='complete',file_path=null,bucket=null,completed_at=now() where document_id=p_doc;
  return 'complete';
end; $$;

revoke execute on function public.report_has_derived_refs(uuid,uuid),public.reserve_report_deletion(uuid,uuid),public.finalize_report_deletion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.report_has_derived_refs(uuid,uuid),public.reserve_report_deletion(uuid,uuid),public.finalize_report_deletion(uuid,uuid) to service_role;

-- Refuse stale summary rows carrying an unavailable report reference. This is
-- defense-in-depth, not a complete generation-epoch solution for analyzed data.
create function medivault_private.guard_summary_source_docs() returns trigger
language plpgsql security definer set search_path='' as $$
declare e jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('patient-summary:'||new.patient_id::text,0));
  if jsonb_typeof(new.summary->'sources'->'documents')='array' then
    for e in select value from jsonb_array_elements(new.summary->'sources'->'documents') loop
      if e->>'id' is null or not exists(select 1 from public.documents d where d.id::text=e->>'id' and d.patient_id=new.patient_id)
         or exists(select 1 from public.report_deletion_jobs j where j.document_id::text=e->>'id' and j.status<>'complete') then
        raise exception 'Summary sources changed; refresh the summary' using errcode='55000';
      end if;
    end loop;
  end if;
  return new;
end; $$;
revoke all on function medivault_private.guard_summary_source_docs() from public,anon,authenticated;
create trigger guard_summary_source_docs before insert or update on public.patient_summaries
for each row execute function medivault_private.guard_summary_source_docs();
