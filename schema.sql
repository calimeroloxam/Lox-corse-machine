-- LOX'CORSE MACHINE — schéma V2 de référence
-- Base Supabase Auth + Storage. Les changements ultérieurs doivent être ajoutés
-- dans supabase/migrations et appliqués avec Supabase CLI/Migrations.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  email text,
  role text not null default 'collaborateur' check (role in ('admin','collaborateur')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.machines (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null unique,
  assigned_user_id uuid references public.profiles(user_id) on delete set null,
  label text,
  active boolean not null default true,
  assigned_at timestamptz,
  deactivated_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.operation_batches (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique,
  type text not null check (type in ('depart','retour')),
  created_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'processing' check (status in ('processing','saved')),
  created_at timestamptz not null default now()
);

create table if not exists public.operations (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references public.machines(id) on delete restrict,
  type text not null check (type in ('depart','retour')),
  created_at timestamptz not null default now(),
  info_yes boolean not null default false,
  comment text,
  linked_departure_id uuid references public.operations(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  batch_id uuid references public.operation_batches(id) on delete set null,
  incident boolean not null default false
);

-- Catégories de mouvements et suivi des e-mails Continent.
alter table public.operation_batches
  add column if not exists movement_category text not null default 'location'
  check (movement_category in ('location','inter_agence','continent','transport'));
alter table public.operations
  add column if not exists movement_category text not null default 'location'
  check (movement_category in ('location','inter_agence','continent','transport')),
  add column if not exists transport_contract_number text,
  add column if not exists transport_site text,
  add column if not exists transport_action text,
  add column if not exists email_requested boolean not null default false,
  add column if not exists email_recipient text,
  add column if not exists email_status text not null default 'not_requested'
    check (email_status in ('not_requested','pending_approval','processing','sent','failed')),
  add column if not exists email_attempts integer not null default 0,
  add column if not exists email_sent_at timestamptz,
  add column if not exists email_last_error text,
  add column if not exists email_approved_by_discord_id text,
  add column if not exists email_approved_at timestamptz;
alter table public.operations add constraint operations_transport_fields_guard check (
  (movement_category = 'transport' and transport_site is not null and length(trim(transport_site)) between 1 and 200
    and transport_action in ('livraison','reprise')
    and (transport_contract_number is null or length(trim(transport_contract_number)) <= 100))
  or (movement_category <> 'transport' and transport_contract_number is null and transport_site is null and transport_action is null)
);
alter table public.operations add constraint operations_continent_email_guard check (
  (movement_category = 'continent' and (
    (email_requested = true and email_recipient is not null and length(trim(email_recipient)) between 3 and 254
      and email_status in ('pending_approval','processing','sent','failed'))
    or (email_requested = false and email_recipient is null and email_status = 'not_requested')
  ))
  or
  (movement_category <> 'continent' and email_requested = false and email_recipient is null and email_status = 'not_requested')
);
create index if not exists operations_email_pending_idx
  on public.operations(email_status, created_at desc) where email_requested = true;

create table if not exists public.operation_photos (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  storage_path text not null unique,
  sort_order integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists public.incident_tickets (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique references public.operations(id) on delete cascade,
  status text not null default 'a_traiter' check (status in ('a_traiter','resolu')),
  discord_channel_id text,
  discord_message_id text,
  discord_thread_id text,
  resolved_by_discord_id text,
  resolved_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.incident_report_drafts (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.incident_tickets(id) on delete cascade,
  created_by_discord_id text not null,
  fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  used_at timestamptz
);

create index if not exists incident_report_drafts_ticket_idx
  on public.incident_report_drafts(ticket_id, created_at desc);
create index if not exists incident_report_drafts_expiry_idx
  on public.incident_report_drafts(expires_at) where used_at is null;

create table if not exists public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  channel text not null check (channel in ('discord','transport')),
  status text not null default 'pending' check (status in ('pending','processing','sent','failed')),
  attempts integer not null default 0,
  discord_message_id text,
  last_error text,
  sent_at timestamptz,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (operation_id, channel)
);

create index if not exists operations_machine_date_idx on public.operations(machine_id, created_at desc);
create index if not exists operations_type_idx on public.operations(type);
create index if not exists operations_incident_idx on public.operations(incident, created_at desc);
create index if not exists operations_batch_idx on public.operations(batch_id);
create index if not exists operations_created_by_idx on public.operations(created_by);
create index if not exists operations_one_return_per_departure_idx
  on public.operations(linked_departure_id)
  where type = 'retour' and linked_departure_id is not null;
create index if not exists photos_operation_idx on public.operation_photos(operation_id);
create index if not exists incident_tickets_status_idx on public.incident_tickets(status, created_at desc);
create index if not exists notification_jobs_status_idx on public.notification_jobs(status, created_at);
create index if not exists devices_assigned_user_idx on public.devices(assigned_user_id);
create index if not exists machines_created_by_idx on public.machines(created_by);
create index if not exists operation_batches_created_by_idx on public.operation_batches(created_by);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('machine-photos','machine-photos',false,52428800,array['image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = array['image/jpeg'];

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_app_admin()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  );
$$;
revoke all on function private.is_app_admin() from public, anon;
grant execute on function private.is_app_admin() to authenticated;

alter table public.profiles enable row level security;
alter table public.machines enable row level security;
alter table public.devices enable row level security;
alter table public.operation_batches enable row level security;
alter table public.operations enable row level security;
alter table public.operation_photos enable row level security;
alter table public.incident_tickets enable row level security;
alter table public.notification_jobs enable row level security;
alter table public.incident_report_drafts enable row level security;
revoke all on public.incident_report_drafts from public, anon, authenticated;
alter table storage.objects enable row level security;

-- Client-side access: profiles are private; operational history is shared only
-- with accounts that have an application profile. Writes go through Edge Functions.
drop policy if exists "profiles_read_authenticated" on public.profiles;
drop policy if exists "profiles_read_self_or_admin" on public.profiles;
create policy "profiles_read_self_or_admin" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()) or private.is_app_admin());
drop policy if exists "profiles_create_self_collaborator" on public.profiles;
drop policy if exists "profiles_admin_insert_collaborator" on public.profiles;
create policy "profiles_admin_insert_collaborator" on public.profiles
  for insert to authenticated with check (private.is_app_admin() and role = 'collaborateur');
drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
  for update to authenticated using (private.is_app_admin()) with check (private.is_app_admin());
drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete" on public.profiles
  for delete to authenticated using (private.is_app_admin());

drop policy if exists "authenticated users can read machines" on public.machines;
drop policy if exists "machines_read_app_users" on public.machines;
create policy "machines_read_app_users" on public.machines for select to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = (select auth.uid())));
drop policy if exists "authenticated users can create machines" on public.machines;
drop policy if exists "machines_admin_insert" on public.machines;
create policy "machines_admin_insert" on public.machines for insert to authenticated
  with check (private.is_app_admin());
drop policy if exists "authenticated users can update machines" on public.machines;
drop policy if exists "machines_admin_update" on public.machines;
create policy "machines_admin_update" on public.machines for update to authenticated
  using (private.is_app_admin()) with check (private.is_app_admin());

drop policy if exists "devices_read_own_or_admin" on public.devices;
create policy "devices_read_own_or_admin" on public.devices for select to authenticated
  using (assigned_user_id = (select auth.uid()) or private.is_app_admin());
drop policy if exists "devices_admin_insert" on public.devices;
create policy "devices_admin_insert" on public.devices for insert to authenticated
  with check (private.is_app_admin());
drop policy if exists "devices_admin_update" on public.devices;
create policy "devices_admin_update" on public.devices for update to authenticated
  using (private.is_app_admin()) with check (private.is_app_admin());
drop policy if exists "devices_admin_delete" on public.devices;
create policy "devices_admin_delete" on public.devices for delete to authenticated
  using (private.is_app_admin());

drop policy if exists "authenticated users can read operations" on public.operations;
drop policy if exists "operations_read_app_users" on public.operations;
create policy "operations_read_app_users" on public.operations for select to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = (select auth.uid())));
drop policy if exists "authenticated users can create operations" on public.operations;

drop policy if exists "authenticated users can read photo rows" on public.operation_photos;
drop policy if exists "authenticated users can create photo rows" on public.operation_photos;
drop policy if exists "operation_photos_admin_read" on public.operation_photos;
create policy "operation_photos_admin_read" on public.operation_photos for select to authenticated
  using (private.is_app_admin());

drop policy if exists "batches_read_authenticated" on public.operation_batches;
drop policy if exists "batches_read_owner_or_admin" on public.operation_batches;
create policy "batches_read_owner_or_admin" on public.operation_batches for select to authenticated
  using (created_by = (select auth.uid()) or private.is_app_admin());

drop policy if exists "tickets_read_authenticated" on public.incident_tickets;
drop policy if exists "tickets_read_admin" on public.incident_tickets;
create policy "tickets_read_admin" on public.incident_tickets for select to authenticated
  using (private.is_app_admin());
drop policy if exists "tickets_admin_update" on public.incident_tickets;
create policy "tickets_admin_update" on public.incident_tickets for update to authenticated
  using (private.is_app_admin()) with check (private.is_app_admin());

drop policy if exists "notification_jobs_admin_read" on public.notification_jobs;
create policy "notification_jobs_admin_read" on public.notification_jobs for select to authenticated
  using (private.is_app_admin());

drop policy if exists "authenticated users can upload machine photos" on storage.objects;
drop policy if exists "authenticated users can read machine photos" on storage.objects;
drop policy if exists "authenticated users can delete machine photos" on storage.objects;
drop policy if exists "machine_photos_admin_read" on storage.objects;
create policy "machine_photos_admin_read" on storage.objects for select to authenticated
  using (bucket_id = 'machine-photos' and private.is_app_admin());

grant select on public.profiles, public.machines, public.devices, public.operation_batches,
  public.operations, public.operation_photos, public.incident_tickets, public.notification_jobs
  to authenticated;
grant insert, update, delete on public.profiles, public.devices, public.machines,
  public.incident_tickets to authenticated;
grant usage on schema public to authenticated;
grant usage on schema storage to authenticated;
grant select on storage.objects to authenticated;

-- Edge Functions use the server-only service_role key. RLS is bypassed by
-- that role, but PostgreSQL table privileges must still be granted explicitly.
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges for role postgres in schema public
  grant all privileges on tables to service_role;
alter default privileges for role postgres in schema public
  grant all privileges on sequences to service_role;

drop function if exists public.is_app_admin();


-- Registre indépendant des incidents signalés depuis l'accueil.
create table if not exists public.incident_reports (
  id uuid primary key default gen_random_uuid(),
  contact_phone text not null check (length(trim(contact_phone)) between 3 and 40),
  machine text not null check (length(trim(machine)) between 1 and 120),
  zone text not null check (length(trim(zone)) between 1 and 160),
  description text not null check (length(trim(description)) between 1 and 4000),
  created_by uuid references public.profiles(user_id) on delete restrict,
  created_by_discord_id text,
  created_by_discord_name text,
  created_at timestamptz not null default now(),
  constraint incident_reports_actor_required check (created_by is not null or created_by_discord_id is not null)
);
create index if not exists incident_reports_discord_actor_idx on public.incident_reports(created_by_discord_id) where created_by_discord_id is not null;
create index if not exists incident_reports_created_at_idx on public.incident_reports(created_at desc);
create index if not exists incident_reports_machine_idx on public.incident_reports(lower(machine));
alter table public.incident_reports enable row level security;
create policy "incident_reports_read_app_users" on public.incident_reports for select to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = (select auth.uid())));
create policy "incident_reports_insert_self" on public.incident_reports for insert to authenticated
  with check (created_by = (select auth.uid()) and exists (select 1 from public.profiles p where p.user_id = (select auth.uid())));
grant select, insert on public.incident_reports to authenticated;
grant all privileges on public.incident_reports to service_role;
