-- Run once in your own Supabase SQL editor. No service-role key is needed by the app.
-- This is a schema installer, not an already-applied migration.
create table if not exists public.fieldwork_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  version bigint not null default 1 check (version > 0),
  state jsonb not null check (state ->> 'schemaVersion' = '1'),
  updated_at timestamptz not null default now()
);
create table if not exists public.fieldwork_applications (
  user_id uuid not null references auth.users(id) on delete cascade,
  job_key text not null,
  owner uuid not null,
  outcome text not null check (outcome in ('unknown', 'submitted', 'not_submitted')),
  updated_at timestamptz not null default now(),
  primary key (user_id, job_key)
);
create table if not exists public.fieldwork_daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  attempts integer not null default 0 check (attempts >= 0),
  primary key (user_id, day)
);
alter table public.fieldwork_state enable row level security;
alter table public.fieldwork_applications enable row level security;
alter table public.fieldwork_daily_usage enable row level security;
drop policy if exists fieldwork_owner on public.fieldwork_state;
create policy fieldwork_owner on public.fieldwork_state for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists fieldwork_owner on public.fieldwork_applications;
create policy fieldwork_owner on public.fieldwork_applications for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists fieldwork_owner on public.fieldwork_daily_usage;
create policy fieldwork_owner on public.fieldwork_daily_usage for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.fieldwork_state, public.fieldwork_applications, public.fieldwork_daily_usage from anon;
grant select, insert, update, delete on public.fieldwork_state, public.fieldwork_applications, public.fieldwork_daily_usage to authenticated;

create or replace function public.save_fieldwork_state(expected_version bigint, new_state jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare result bigint; applicant uuid := auth.uid();
begin
  if applicant is null then raise exception 'Sign in first'; end if;
  if expected_version = 0 then
    insert into public.fieldwork_state(user_id, version, state) values(applicant, 1, new_state)
      on conflict (user_id) do nothing returning version into result;
  else
    update public.fieldwork_state set version = version + 1, state = new_state, updated_at = now()
      where user_id = applicant and version = expected_version returning version into result;
  end if;
  if result is null then raise exception 'Cloud version changed. Export local data, then pull the latest version.'; end if;
  return result;
end;
$$;

create or replace function public.reserve_fieldwork_application(application_key text, device uuid, daily_limit integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare applicant uuid := auth.uid(); today date := (now() at time zone 'UTC')::date; used integer; previous text; claimed uuid;
begin
  if applicant is null then raise exception 'Sign in first'; end if;
  if daily_limit < 1 or daily_limit > 100 or length(application_key) > 2000 then raise exception 'Invalid application policy'; end if;
  insert into public.fieldwork_daily_usage(user_id, day) values(applicant, today) on conflict do nothing;
  -- A row lock serializes reservations for one applicant, including different jobs/devices.
  select attempts into used from public.fieldwork_daily_usage where user_id = applicant and day = today for update;
  if used >= daily_limit then raise exception 'Daily application limit reached'; end if;
  select outcome into previous from public.fieldwork_applications where user_id = applicant and job_key = application_key for update;
  if previous in ('unknown', 'submitted') then raise exception 'Application already reserved, uncertain, or submitted'; end if;
  insert into public.fieldwork_applications(user_id, job_key, owner, outcome) values(applicant, application_key, device, 'unknown')
    on conflict(user_id, job_key) do update set owner = excluded.owner, outcome = 'unknown', updated_at = now()
      where public.fieldwork_applications.outcome = 'not_submitted' returning owner into claimed;
  if claimed is null then raise exception 'Application already reserved by another attempt'; end if;
  update public.fieldwork_daily_usage set attempts = attempts + 1 where user_id = applicant and day = today;
  return true;
end;
$$;

create or replace function public.complete_fieldwork_application(application_key text, device uuid, outcome text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if outcome not in ('unknown', 'submitted', 'not_submitted') then raise exception 'Invalid outcome'; end if;
  update public.fieldwork_applications as application set outcome = complete_fieldwork_application.outcome, updated_at = now()
    where application.user_id = auth.uid() and application.job_key = application_key and application.owner = device;
  if not found then raise exception 'Reservation does not belong to this attempt'; end if;
  return true;
end;
$$;
revoke all on function public.save_fieldwork_state(bigint,jsonb), public.reserve_fieldwork_application(text,uuid,integer), public.complete_fieldwork_application(text,uuid,text) from public, anon;
grant execute on function public.save_fieldwork_state(bigint,jsonb), public.reserve_fieldwork_application(text,uuid,integer), public.complete_fieldwork_application(text,uuid,text) to authenticated;
