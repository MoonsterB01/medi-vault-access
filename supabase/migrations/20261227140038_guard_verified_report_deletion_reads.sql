-- Refuse fresh authenticated reads for reserved and completed report paths.
-- Storage service may still serve previously cached/signed responses until expiry.
create function medivault_private.report_storage_read_allowed(p_bucket text,p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select p_bucket not in ('medical-documents','medical_records')
     or (auth.uid() is not null and p_path is not null and not exists(
       select 1 from public.report_deletion_jobs where path_digest=medivault_private.report_path_digest(p_path)));
$$;
revoke all on function medivault_private.report_storage_read_allowed(text,text) from public,anon,authenticated;
grant execute on function medivault_private.report_storage_read_allowed(text,text) to authenticated;
create policy report_storage_no_tombstone_read on storage.objects as restrictive for select to authenticated
using (medivault_private.report_storage_read_allowed(bucket_id,name));
