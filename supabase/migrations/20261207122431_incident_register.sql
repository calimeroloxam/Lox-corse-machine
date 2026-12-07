create table if not exists public.incident_reports (
  id uuid primary key default gen_random_uuid(),
  contact_phone text not null check (length(trim(contact_phone)) between 3 and 40),
  machine text not null check (length(trim(machine)) between 1 and 120),
  zone text not null check (length(trim(zone)) between 1 and 160),
  description text not null check (length(trim(description)) between 1 and 4000),
  created_by uuid not null references public.profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists incident_reports_created_at_idx
  on public.incident_reports(created_at desc);
create index if not exists incident_reports_machine_idx
  on public.incident_reports(lower(machine));

alter table public.incident_reports enable row level security;

create policy "incident_reports_read_app_users"
  on public.incident_reports for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
  ));

create policy "incident_reports_insert_self"
  on public.incident_reports for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and exists (
      select 1 from public.profiles p
      where p.user_id = (select auth.uid())
    )
  );

grant select, insert on public.incident_reports to authenticated;
grant all privileges on public.incident_reports to service_role;
