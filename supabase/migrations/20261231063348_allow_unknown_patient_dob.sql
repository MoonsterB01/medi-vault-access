-- LOCAL DESIGN ONLY: requires compatible frontend and summary deployment first.
ALTER TABLE public.patients ALTER COLUMN dob DROP NOT NULL;
-- New self-service patient profiles must not inherit an unrelated hospital affiliation.
CREATE OR REPLACE FUNCTION public.handle_patient_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  new_patient_id uuid;
  user_gender text;
  user_dob date;
  raw_dob text;
BEGIN
  -- Only process if this is a patient role user
  IF NEW.role = 'patient'::user_role THEN
    -- Check if patient record already exists for this user
    IF NOT EXISTS (
      SELECT 1 FROM public.patients WHERE created_by = NEW.id
    ) THEN
      -- Get gender from auth.users metadata
      SELECT COALESCE(
        (SELECT raw_user_meta_data->>'gender' FROM auth.users WHERE id = NEW.id),
        'Not Specified'
      ) INTO user_gender;
      
      -- Unknown, malformed, impossible, and future dates must never invent an age.
      SELECT raw_user_meta_data->>'dob' INTO raw_dob FROM auth.users WHERE id = NEW.id;
      IF raw_dob ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        BEGIN
          user_dob := raw_dob::date;
        EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
          user_dob := NULL;
        END;
        IF user_dob > CURRENT_DATE THEN user_dob := NULL; END IF;
      END IF;
      
      -- Create a patient record (hospital_id can be NULL)
      INSERT INTO public.patients (
        name,
        dob,
        gender,
        primary_contact,
        hospital_id,
        created_by
      ) VALUES (
        NEW.name,
        user_dob,
        user_gender,
        NEW.email,
        NULL,
        NEW.id
      ) RETURNING id INTO new_patient_id;
      
      RAISE NOTICE 'Created patient record % for user %', new_patient_id, NEW.id;
    END IF;
  END IF;
  
  RETURN NEW;
END;
$function$;

-- Reject invalid NEW/edited DOBs without rewriting or blocking edits to
-- unrelated columns of historical records with an unchanged legacy DOB.
CREATE FUNCTION public.guard_patient_dob() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog, public
AS $guard$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.dob IS NOT DISTINCT FROM OLD.dob THEN RETURN NEW; END IF;
  END IF;
  IF NEW.dob IS NOT NULL AND (NOT isfinite(NEW.dob) OR NEW.dob < DATE '0001-01-01' OR NEW.dob > CURRENT_DATE) THEN
    RAISE EXCEPTION 'Date of birth must be a valid nonfuture date or unknown' USING ERRCODE = '22007';
  END IF;
  RETURN NEW;
END;
$guard$;
CREATE TRIGGER guard_patient_dob_write BEFORE INSERT OR UPDATE OF dob ON public.patients
FOR EACH ROW EXECUTE FUNCTION public.guard_patient_dob();
REVOKE EXECUTE ON FUNCTION public.guard_patient_dob() FROM PUBLIC;
