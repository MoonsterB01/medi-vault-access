-- Dedicated, empty local PostgreSQL test database only, not production or shared QA.
-- Run with psql -v ON_ERROR_STOP=1 -f tests/family-consent-postgres.test.sql.
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create table public.users(id uuid primary key,name text,email text);
create table public.patients(id uuid primary key,created_by uuid references public.users(id),shareable_id text unique);
create table public.family_access(id uuid primary key default gen_random_uuid(),patient_id uuid not null references public.patients(id),family_user_id uuid not null,granted_at timestamptz not null default now(),revoked_at timestamptz,is_active boolean not null default true,permissions jsonb not null,unique(patient_id,family_user_id));
grant usage on schema public to service_role, authenticated;
grant select on public.users,public.patients to service_role;
grant update on public.patients to service_role;
grant select,insert,update on public.family_access to service_role;
\ir ../supabase/migrations/20261223063034_require_patient_family_consent.sql
insert into public.users values
 ('00000000-0000-4000-8000-000000000001','Synthetic owner','a@example.invalid'),
 ('00000000-0000-4000-8000-000000000002','Synthetic helper','b@example.invalid'),
 ('00000000-0000-4000-8000-000000000003','Synthetic third','c@example.invalid');
insert into public.patients values ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','SYNTHETIC-1');
set local role service_role;
do $$
declare a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; c uuid:='00000000-0000-4000-8000-000000000003'; p uuid:='00000000-0000-4000-8000-000000000101'; first_id uuid; second_id uuid;
begin
 perform public.request_family_consent(b,'ABSENT');
 if exists(select 1 from public.family_access_requests) then raise exception 'unknown PID created request'; end if;
 perform public.request_family_consent(a,'SYNTHETIC-1');
 if exists(select 1 from public.family_access_requests) then raise exception 'self request created'; end if;
 perform public.request_family_consent(b,'SYNTHETIC-1');
 if exists(select 1 from public.family_access) then raise exception 'request granted access'; end if;
 select request_id into first_id from public.pending_family_consent(a);
 if first_id is null then raise exception 'owner must see request'; end if;
 if exists(select 1 from public.pending_family_consent(b)) or exists(select 1 from public.pending_family_consent(c)) then raise exception 'request disclosed to nonowner'; end if;
 perform public.request_family_consent(b,'SYNTHETIC-1');
 if not exists(select 1 from public.pending_family_consent(a) where request_id=first_id) then raise exception 'duplicate reset request'; end if;
 if public.decide_family_consent(c,first_id,true,true,true) then raise exception 'nonowner approved'; end if;
 if not public.decide_family_consent(a,first_id,true,false,true) then raise exception 'owner approval failed'; end if;
 if not exists(select 1 from public.family_access where patient_id=p and family_user_id=b and is_active and revoked_at is null and permissions='{"view":true,"upload":false,"appointments":true}'::jsonb) then raise exception 'wrong grant'; end if;
 if public.decide_family_consent(a,first_id,true,true,true) then raise exception 'stale request replay'; end if;
 perform public.request_family_consent(b,'SYNTHETIC-1');
 if exists(select 1 from public.pending_family_consent(a)) then raise exception 'active requester recreated request'; end if;
 update public.family_access set is_active=false,revoked_at=now() where patient_id=p and family_user_id=b;
 perform public.request_family_consent(b,'SYNTHETIC-1');
 select request_id into second_id from public.pending_family_consent(a);
 if second_id is null or second_id=first_id then raise exception 'fresh request id missing'; end if;
 if exists(select 1 from public.family_access where is_active) then raise exception 'revoked access reactivated'; end if;
 if public.decide_family_consent(a,first_id,true,true,true) then raise exception 'old decision reused'; end if;
 if not public.decide_family_consent(a,second_id,false,false,false) then raise exception 'decline failed'; end if;
 if exists(select 1 from public.family_access where is_active) then raise exception 'decline activated link'; end if;
 perform public.request_family_consent(b,'SYNTHETIC-1');
 if exists(select 1 from public.pending_family_consent(a)) then raise exception 'decline cooldown bypass'; end if;
end $$;
reset role;
set local role authenticated;
do $$
begin
 if has_table_privilege(current_user,'public.family_access_requests','INSERT') then raise exception 'authenticated direct insert permitted'; end if;
 if has_table_privilege(current_user,'public.family_access_requests','SELECT') then raise exception 'authenticated direct read permitted'; end if;
 if has_function_privilege(current_user,'public.decide_family_consent(uuid,uuid,boolean,boolean,boolean)','EXECUTE') then raise exception 'authenticated privileged RPC permitted'; end if;
 if has_function_privilege(current_user,'public.request_family_consent(uuid,text)','EXECUTE') then raise exception 'authenticated privileged RPC permitted'; end if;
end $$;
rollback;
