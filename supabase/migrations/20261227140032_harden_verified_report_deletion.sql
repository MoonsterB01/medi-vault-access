-- QA additive hardening. This migration does not remove any records or objects.
-- Keep a private digest of the exact path, not the original filename, after completion.
alter table public.report_deletion_jobs add column path_digest text;
create unique index report_deletion_path_digest_key on public.report_deletion_jobs(path_digest) where path_digest is not null;
create function medivault_private.report_path_digest(p_path text) returns text
language sql immutable strict set search_path='' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_path,'UTF8')),'hex')
$$;
revoke all on function medivault_private.report_path_digest(text) from public,anon,authenticated;

-- Check all reference shapes irrespective of patient_id; legacy inconsistent
-- refs must not be silently cascaded/deleted. Exact UUID substring is conservative.
create or replace function public.report_has_derived_refs(p_patient uuid,p_doc uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.diagnoses where lower(source_docs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.medications where lower(source_docs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.visits where lower(documents::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.alerts where lower(evidence_docs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.manual_corrections where lower(docrefs::text) like '%'||p_doc::text||'%')
      or exists(select 1 from public.labs where source_doc=p_doc)
      or exists(select 1 from public.document_extractions where document_id=p_doc);
$$;
revoke execute on function public.report_has_derived_refs(uuid,uuid) from public,anon,authenticated;
grant execute on function public.report_has_derived_refs(uuid,uuid) to service_role;

-- A writer and reservation must serialize before either is committed. Extract
-- distinct UUIDs regardless of legacy JSON object/array format. Non-reference
-- UUIDs only block if they are exactly a reserved/completed report.
create function medivault_private.guard_derived_report_ref() returns trigger
language plpgsql security definer set search_path='' as $$
declare ref uuid; ref_text text;
begin
  ref_text := (pg_catalog.to_jsonb(new)->tg_argv[0])::text;
  if ref_text is null then return new; end if;
  for ref in select distinct lower(m[1])::uuid from pg_catalog.regexp_matches(
    ref_text,'([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})','g') as m order by 1
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-id:'||ref::text,0));
    if exists(select 1 from public.report_deletion_jobs where document_id=ref) then
      raise exception 'Report is reserved for deletion or no longer available' using errcode='55000';
    end if;
  end loop;
  return new;
end; $$;
revoke all on function medivault_private.guard_derived_report_ref() from public,anon,authenticated;
create trigger guard_report_ref before insert or update of source_docs on public.diagnoses for each row execute function medivault_private.guard_derived_report_ref('source_docs');
create trigger guard_report_ref before insert or update of source_docs on public.medications for each row execute function medivault_private.guard_derived_report_ref('source_docs');
create trigger guard_report_ref before insert or update of documents on public.visits for each row execute function medivault_private.guard_derived_report_ref('documents');
create trigger guard_report_ref before insert or update of evidence_docs on public.alerts for each row execute function medivault_private.guard_derived_report_ref('evidence_docs');
create trigger guard_report_ref before insert or update of docrefs on public.manual_corrections for each row execute function medivault_private.guard_derived_report_ref('docrefs');
create trigger guard_report_ref before insert or update of source_doc on public.labs for each row execute function medivault_private.guard_derived_report_ref('source_doc');
create trigger guard_report_ref before insert or update of document_id on public.document_extractions for each row execute function medivault_private.guard_derived_report_ref('document_id');

-- Reservation rechecks after acquiring the same lock as every source writer.
-- Row locks prevent changing patient identity/role during reservation; identity
-- triggers below prevent changes while the durable job is pending.
create function medivault_private.guard_new_report_job() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-id:'||new.document_id::text,0));
  perform 1 from public.users where id=new.requested_by and role='patient' for share;
  if not found then raise exception 'Report requires review' using errcode='55000'; end if;
  perform 1 from public.patients where id=new.patient_id and created_by=new.requested_by and hospital_id is null for share;
  if not found or public.report_has_derived_refs(new.patient_id,new.document_id) then
    raise exception 'Report requires review' using errcode='55000';
  end if;
  new.path_digest:=medivault_private.report_path_digest(new.file_path);
  return new;
end; $$;
revoke all on function medivault_private.guard_new_report_job() from public,anon,authenticated;
create trigger guard_new_report_job before insert on public.report_deletion_jobs for each row execute function medivault_private.guard_new_report_job();

-- Existing QA jobs already completed before this migration have no original
-- path. Do not modify them. New production installs begin with an empty ledger.
create function medivault_private.guard_report_tombstone() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||new.file_path,0));
  if exists(select 1 from public.report_deletion_jobs where document_id=new.id or path_digest=medivault_private.report_path_digest(new.file_path)) then
    raise exception 'Report is reserved for deletion or no longer available' using errcode='55000';
  end if;
  return new;
end; $$;
revoke all on function medivault_private.guard_report_tombstone() from public,anon,authenticated;
create trigger guard_report_tombstone before insert or update on public.documents for each row execute function medivault_private.guard_report_tombstone();

create function medivault_private.guard_pending_identity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='patients' then
    if old.created_by is distinct from new.created_by or old.hospital_id is distinct from new.hospital_id then
      if exists(select 1 from public.report_deletion_jobs where patient_id=old.id and status<>'complete') then
        raise exception 'Wait for pending report deletion' using errcode='55000';
      end if;
    end if;
  elsif tg_table_name='users' then
    if old.role is distinct from new.role and exists(select 1 from public.report_deletion_jobs where requested_by=old.id and status<>'complete') then
      raise exception 'Wait for pending report deletion' using errcode='55000';
    end if;
  end if;
  return new;
end; $$;
revoke all on function medivault_private.guard_pending_identity() from public,anon,authenticated;
create trigger guard_pending_identity before update of created_by,hospital_id on public.patients for each row execute function medivault_private.guard_pending_identity();
create trigger guard_pending_identity before update of role on public.users for each row execute function medivault_private.guard_pending_identity();

-- Storage API only: the restrictive policy cannot expand existing permissive
-- RLS. Both buckets share the path tombstone. No storage.objects row mutation.
-- Purposely bypassed by service_role: audited upload workers generate fresh UUID
-- paths; deletion worker removes the exact reserved original.
create function medivault_private.report_storage_write_allowed(p_bucket text,p_path text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
  if p_bucket not in ('medical-documents','medical_records') then return true; end if;
  if auth.uid() is null or p_path is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||p_path,0));
  return not exists(select 1 from public.report_deletion_jobs where path_digest=medivault_private.report_path_digest(p_path));
end; $$;
revoke all on function medivault_private.report_storage_write_allowed(text,text) from public,anon,authenticated;
grant execute on function medivault_private.report_storage_write_allowed(text,text) to authenticated;
create policy report_storage_no_tombstone_insert on storage.objects as restrictive for insert to authenticated
with check (medivault_private.report_storage_write_allowed(bucket_id,name));
create policy report_storage_no_tombstone_update on storage.objects as restrictive for update to authenticated
using (medivault_private.report_storage_write_allowed(bucket_id,name))
with check (medivault_private.report_storage_write_allowed(bucket_id,name));
-- Old authenticated callers must not remove a personal original independently
-- of the ledger. Keep provider/staff cleanup and upload failure cleanup intact.
create function medivault_private.report_storage_delete_allowed(p_bucket text,p_path text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
  if p_bucket not in ('medical-documents','medical_records') then return true; end if;
  if auth.uid() is null or p_path is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||p_path,0));
  return not exists(select 1 from public.report_deletion_jobs where path_digest=medivault_private.report_path_digest(p_path))
     and not exists(select 1 from public.documents d join public.patients p on p.id=d.patient_id
       join public.users u on u.id=auth.uid() where d.file_path=p_path and p.created_by=auth.uid() and p.hospital_id is null
       and u.role='patient');
end; $$;
revoke all on function medivault_private.report_storage_delete_allowed(text,text) from public,anon,authenticated;
grant execute on function medivault_private.report_storage_delete_allowed(text,text) to authenticated;
create policy report_storage_verified_delete on storage.objects as restrictive for delete to authenticated
using (medivault_private.report_storage_delete_allowed(bucket_id,name));
