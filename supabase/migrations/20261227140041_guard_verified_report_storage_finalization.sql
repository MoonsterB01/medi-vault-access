-- QA-tested candidate: guard Storage metadata finalization for all roles.
-- Install only together with the report deletion schema; not part of Stage1.
CREATE FUNCTION medivault_private.guard_report_storage_finalization()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE candidate text; old_path text; new_path text;
BEGIN
  IF TG_OP='UPDATE' AND OLD.bucket_id IN ('medical-documents','medical_records') THEN old_path:=OLD.name; END IF;
  IF NEW.bucket_id IN ('medical-documents','medical_records') THEN new_path:=NEW.name; END IF;
  FOR candidate IN
    SELECT DISTINCT p FROM pg_catalog.unnest(ARRAY[old_path,new_path]) AS paths(p)
    WHERE p IS NOT NULL ORDER BY p
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report-deletion-path:'||candidate,0));
    IF EXISTS(SELECT 1 FROM public.report_deletion_jobs
      WHERE path_digest=medivault_private.report_path_digest(candidate)) THEN
      RAISE EXCEPTION 'Report reserved or unavailable' USING ERRCODE='55000';
    END IF;
  END LOOP;
  RETURN NEW;
END; $fn$;
REVOKE EXECUTE ON FUNCTION medivault_private.guard_report_storage_finalization() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER medivault_guard_report_storage_finalization
BEFORE INSERT OR UPDATE ON storage.objects FOR EACH ROW
EXECUTE FUNCTION medivault_private.guard_report_storage_finalization();
