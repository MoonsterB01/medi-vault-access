CREATE OR REPLACE FUNCTION medivault_private.has_role(_user_id uuid, _role public.user_role)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('authenticated', 'service_role') THEN
    RETURN false;
  END IF;

  IF auth.role() = 'authenticated'
     AND _user_id IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (
       SELECT 1 FROM public.user_roles r
       WHERE r.user_id = auth.uid()
         AND r.role = 'admin'::public.user_role
         AND r.is_active = true
     ) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = _user_id
      AND r.role = _role
      AND r.is_active = true
  );
END;
$$;
REVOKE ALL ON FUNCTION medivault_private.has_role(uuid, public.user_role) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA medivault_private TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION medivault_private.has_role(uuid, public.user_role) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.user_role)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, medivault_private, auth
AS $$
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('authenticated', 'service_role') THEN
    RETURN false;
  END IF;
  RETURN medivault_private.has_role(_user_id, _role);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_primary_role(_user_id uuid)
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT role
  FROM public.user_roles
  WHERE user_id = _user_id
    AND is_active = true
  ORDER BY CASE role
    WHEN 'admin' THEN 1
    WHEN 'doctor' THEN 2
    WHEN 'hospital_staff' THEN 3
    WHEN 'patient' THEN 4
    WHEN 'family_member' THEN 5
  END
  LIMIT 1
$$;