CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.user_role)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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

CREATE OR REPLACE FUNCTION public.get_user_primary_role(_user_id uuid)
RETURNS public.user_role
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.user_role;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('authenticated', 'service_role') THEN
    RETURN NULL;
  END IF;

  IF auth.role() = 'authenticated'
     AND _user_id IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (
       SELECT 1 FROM public.user_roles r
       WHERE r.user_id = auth.uid()
         AND r.role = 'admin'::public.user_role
         AND r.is_active = true
     ) THEN
    RETURN NULL;
  END IF;

  SELECT r.role INTO v_role
  FROM public.user_roles r
  WHERE r.user_id = _user_id
    AND r.is_active = true
  ORDER BY CASE r.role
    WHEN 'admin' THEN 1
    WHEN 'doctor' THEN 2
    WHEN 'hospital_staff' THEN 3
    WHEN 'patient' THEN 4
    WHEN 'family_member' THEN 5
  END
  LIMIT 1;
  RETURN v_role;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_upload_limit(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('authenticated', 'service_role') THEN
    RETURN NULL;
  END IF;

  IF auth.role() = 'authenticated'
     AND p_user_id IS DISTINCT FROM auth.uid()
     AND NOT EXISTS (
       SELECT 1 FROM public.user_roles r
       WHERE r.user_id = auth.uid()
         AND r.role = 'admin'::public.user_role
         AND r.is_active = true
     ) THEN
    RETURN NULL;
  END IF;

  SELECT sp.upload_limit INTO v_limit
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = p_user_id
    AND us.status = 'active';

  RETURN COALESCE(v_limit, 5);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_user_upload_limit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_upload_limit(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, uuid, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.increment_slot_booking(uuid, date, time without time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_slot_booking(uuid, date, time without time zone) TO service_role;
REVOKE EXECUTE ON FUNCTION public.decrement_slot_booking(uuid, date, time without time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_slot_booking(uuid, date, time without time zone) TO service_role;

DROP POLICY IF EXISTS "Users can insert their own chat messages" ON public.chat_messages;
CREATE POLICY "Users can insert their own chat messages"
ON public.chat_messages
FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid() AND role = 'user');

DROP POLICY IF EXISTS "Users can insert their own health insights" ON public.health_insights;
DROP POLICY IF EXISTS "Users can update their own health insights" ON public.health_insights;

CREATE OR REPLACE FUNCTION public.guard_appointment_status_authority()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IN ('confirmed', 'completed')
     AND NOT (
       public.has_role(auth.uid(), 'doctor'::public.user_role)
       OR public.has_role(auth.uid(), 'hospital_staff'::public.user_role)
       OR public.has_role(auth.uid(), 'admin'::public.user_role)
     ) THEN
    RAISE EXCEPTION 'Only an authorized care provider can confirm or complete an appointment';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_appointment_status_authority ON public.appointments;
CREATE TRIGGER guard_appointment_status_authority
BEFORE UPDATE OF status ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.guard_appointment_status_authority();

CREATE OR REPLACE FUNCTION public.guard_appointment_slot_booking_counts()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.current_bookings := 0;
    ELSIF NEW.current_bookings IS DISTINCT FROM OLD.current_bookings THEN
      RAISE EXCEPTION 'Appointment booking counts are maintained automatically';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_appointment_slot_booking_counts ON public.appointment_slots;
CREATE TRIGGER guard_appointment_slot_booking_counts
BEFORE INSERT OR UPDATE ON public.appointment_slots
FOR EACH ROW
EXECUTE FUNCTION public.guard_appointment_slot_booking_counts();