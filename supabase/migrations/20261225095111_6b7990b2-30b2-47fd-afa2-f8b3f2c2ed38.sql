CREATE POLICY "Service role manages document upload reservations"
ON public.document_upload_reservations
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

ALTER FUNCTION public.get_user_document_upload_count() SECURITY INVOKER;