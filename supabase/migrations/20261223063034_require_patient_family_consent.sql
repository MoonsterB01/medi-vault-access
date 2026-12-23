-- Candidate migration: isolated synthetic QA only; reconcile actual production schema before release.
-- Pending requests are deliberately separate from effective family_access grants.
create table public.family_access_requests (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  requester_id uuid not null references public.users(id) on delete cascade,
  owner_id uuid not null references public.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  unique(patient_id, requester_id),
  check (requester_id <> owner_id)
);
create index family_access_requests_owner_pending_idx on public.family_access_requests(owner_id, requested_at) where status = 'pending';
create index family_access_requests_requester_pending_idx on public.family_access_requests(requester_id) where status = 'pending';
alter table public.family_access_requests enable row level security;
revoke all on public.family_access_requests from public, anon, authenticated;
grant select, insert, update on public.family_access_requests to service_role;

-- Only called by the edge function after authenticating the caller.
-- Generic acknowledgement for nonexistent/already-linked/self requests.
create function public.request_family_consent(p_actor uuid, p_pid text) returns void
language plpgsql security invoker set search_path = '' as $$
declare v_patient uuid; v_owner uuid;
begin
  if p_actor is null or p_pid is null or length(p_pid)>64 then return; end if;
  -- Serialize per requester to bound outstanding requests.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('family-consent-requester:'||p_actor::text,0));
  if not exists(select 1 from public.users where id=p_actor) then return; end if;
  select id,created_by into v_patient,v_owner from public.patients
    where shareable_id=upper(btrim(p_pid)) for share;
  if v_patient is null or v_owner is null or v_owner=p_actor then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('family-consent-pair:'||v_patient::text||':'||p_actor::text,0));
  if exists(select 1 from public.family_access where patient_id=v_patient and family_user_id=p_actor and is_active and revoked_at is null) then return; end if;
  if (select count(*) from public.family_access_requests where requester_id=p_actor and status='pending' and requested_at>now()-interval '7 days')>=20 then return; end if;
  insert into public.family_access_requests(patient_id,requester_id,owner_id)
    values(v_patient,p_actor,v_owner)
    on conflict(patient_id,requester_id) do update set
      id=gen_random_uuid(), owner_id=excluded.owner_id, requested_at=now(), decided_at=null,status='pending'
      where family_access_requests.owner_id<>excluded.owner_id
      or family_access_requests.status='approved'
      or (family_access_requests.status='declined' and family_access_requests.decided_at<now()-interval '24 hours')
      or (family_access_requests.status='pending' and family_access_requests.requested_at<=now()-interval '7 days');
end; $$;

create function public.pending_family_consent(p_actor uuid)
returns table(request_id uuid, patient_id uuid, requester_id uuid, requester_name text, requested_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select r.id, r.patient_id, r.requester_id, u.name::text, r.requested_at
  from public.family_access_requests r
  join public.patients p on p.id=r.patient_id and p.created_by=p_actor
  join public.users u on u.id=r.requester_id
  where r.owner_id=p_actor and r.status='pending' and r.requested_at>now()-interval '7 days'
  order by r.requested_at desc limit 30
$$;

-- Decide a fresh, specific request as the authenticated patient owner.
-- The grant and request state update are one database transaction.
create function public.decide_family_consent(p_actor uuid, p_request uuid, p_approve boolean, p_upload boolean, p_appointments boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare r public.family_access_requests%rowtype; v_owner uuid;
begin
  if p_actor is null or p_approve is null then return false; end if;
  select * into r from public.family_access_requests where id=p_request and owner_id=p_actor;
  if not found then return false; end if;
  -- Lock patient before pair, same order as request, avoiding lock inversion.
  select created_by into v_owner from public.patients where id=r.patient_id for share;
  if v_owner is distinct from p_actor then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('family-consent-pair:'||r.patient_id::text||':'||r.requester_id::text,0));
  select * into r from public.family_access_requests where id=p_request and owner_id=p_actor for update;
  if not found or r.status<>'pending' or r.requested_at<=now()-interval '7 days' or r.requester_id=p_actor then return false; end if;
  if p_approve then
    insert into public.family_access(patient_id,family_user_id,is_active,revoked_at,granted_at,permissions)
      values(r.patient_id,r.requester_id,true,null,now(),jsonb_build_object('view',true,'upload',coalesce(p_upload,false),'appointments',coalesce(p_appointments,false)))
      on conflict(patient_id,family_user_id) do update set
      is_active=true,revoked_at=null,granted_at=now(),permissions=excluded.permissions
      where not family_access.is_active or family_access.revoked_at is not null;
  end if;
  update public.family_access_requests set status=case when p_approve then 'approved' else 'declined' end,decided_at=now() where id=r.id;
  return true;
end; $$;

revoke execute on function public.request_family_consent(uuid,text), public.pending_family_consent(uuid), public.decide_family_consent(uuid,uuid,boolean,boolean,boolean) from public, anon, authenticated;
grant execute on function public.request_family_consent(uuid,text), public.pending_family_consent(uuid), public.decide_family_consent(uuid,uuid,boolean,boolean,boolean) to service_role;
