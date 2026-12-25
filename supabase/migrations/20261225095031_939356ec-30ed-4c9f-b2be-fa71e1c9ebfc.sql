-- Keep new accounts at the least-privileged role; user metadata is not authority.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  INSERT INTO public.users (id, email, name, role, created_at, updated_at)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'name', NEW.raw_user_meta_data->>'full_name', NEW.email),
    'patient'::public.user_role,
    now(),
    now()
  );
  RETURN NEW;
END;
$$;

-- Only an explicitly assigned, active doctor role may create a doctor profile.
DROP POLICY IF EXISTS "Users can create their own doctor profile" ON public.doctors;
CREATE POLICY "Users can create their own doctor profile"
ON public.doctors
FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid() AND public.has_role(auth.uid(), 'doctor'::public.user_role));

-- A removed hospital-staff assignment must stop granting patient access.
CREATE OR REPLACE FUNCTION public.can_view_patient_via_appointments(patient_id_param uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.appointments a
    JOIN public.doctors d ON d.id = a.doctor_id
    JOIN public.users u ON u.id = auth.uid()
    WHERE a.patient_id = patient_id_param
      AND u.role = 'hospital_staff'::public.user_role
      AND public.has_role(auth.uid(), 'hospital_staff'::public.user_role)
      AND u.hospital_id IS NOT NULL
      AND u.hospital_id = ANY(d.hospital_affiliations)
  );
$$;

CREATE OR REPLACE FUNCTION public.hospital_staff_can_view_patient(patient_id_param uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.patients p ON p.hospital_id = u.hospital_id
    WHERE u.id = auth.uid()
      AND u.role = 'hospital_staff'::public.user_role
      AND public.has_role(auth.uid(), 'hospital_staff'::public.user_role)
      AND p.id = patient_id_param
      AND u.hospital_id IS NOT NULL
  );
$$;

-- Reserve uploads transactionally so concurrent requests cannot exceed a plan limit.
CREATE TABLE public.document_upload_reservations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.document_upload_reservations TO service_role;
ALTER TABLE public.document_upload_reservations ENABLE ROW LEVEL SECURITY;
CREATE INDEX document_upload_reservations_user_created_idx
  ON public.document_upload_reservations (user_id, created_at);
CREATE TRIGGER update_document_upload_reservations_updated_at
  BEFORE UPDATE ON public.document_upload_reservations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.reserve_document_upload(p_user_id uuid, p_reservation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_documents bigint;
  v_reservations bigint;
BEGIN
  IF p_user_id IS NULL OR p_reservation_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('document-upload-quota:' || p_user_id::text, 0)
  );

  DELETE FROM public.document_upload_reservations
  WHERE user_id = p_user_id
    AND created_at < pg_catalog.now() - interval '30 minutes';

  IF EXISTS (
    SELECT 1 FROM public.document_upload_reservations WHERE id = p_reservation_id
  ) THEN
    RETURN false;
  END IF;

  v_limit := GREATEST(COALESCE(public.get_user_upload_limit(p_user_id), 5), 0);
  SELECT count(*) INTO v_documents
  FROM public.documents WHERE uploaded_by = p_user_id;
  SELECT count(*) INTO v_reservations
  FROM public.document_upload_reservations WHERE user_id = p_user_id;

  IF v_documents + v_reservations >= v_limit THEN
    RETURN false;
  END IF;

  INSERT INTO public.document_upload_reservations (id, user_id)
  VALUES (p_reservation_id, p_user_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_document_upload(p_user_id uuid, p_reservation_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.document_upload_reservations
  WHERE user_id = p_user_id AND id = p_reservation_id;
$$;

CREATE OR REPLACE FUNCTION public.get_user_document_upload_count()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*)
  FROM public.documents
  WHERE uploaded_by = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.reserve_document_upload(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_document_upload(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.release_document_upload(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_document_upload(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_user_document_upload_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_document_upload_count() TO authenticated, service_role;