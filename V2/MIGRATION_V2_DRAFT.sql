-- LOX'CORSE MACHINE V2 — migration additive, à relire avant exécution.
-- IMPORTANT : ce fichier n'a PAS été exécuté. Ne pas l'exécuter sur Supabase sans validation explicite.
-- Compatible avec le schéma V1 : machines, operations et operation_photos sont conservées.

begin;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null default 'collaborateur' check (role in ('admin','collaborateur')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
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

alter table public.operations
  add column if not exists batch_id uuid references public.operation_batches(id) on delete set null,
  add column if not exists incident boolean not null default false;

create index if not exists operations_batch_idx on public.operations(batch_id);
create index if not exists operations_incident_idx on public.operations(incident, created_at desc);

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

create table if not exists public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  channel text not null check (channel = 'discord'),
  status text not null default 'pending' check (status in ('pending','processing','sent','failed')),
  attempts integer not null default 0,
  discord_message_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (operation_id, channel)
);

create index if not exists incident_tickets_status_idx on public.incident_tickets(status, created_at desc);
create index if not exists notification_jobs_status_idx on public.notification_jobs(status, created_at);

-- Le bucket V1 machine-photos est déjà utilisé : on le conserve et on s'assure
-- simplement qu'il existe. Les originaux restent privés.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('machine-photos','machine-photos',false,52428800,array['image/jpeg'])
on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.devices enable row level security;
alter table public.operation_batches enable row level security;
alter table public.incident_tickets enable row level security;
alter table public.notification_jobs enable row level security;

create or replace function public.is_app_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin');
$$;
revoke all on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to authenticated;

drop policy if exists "profiles_read_authenticated" on public.profiles;
create policy "profiles_read_authenticated" on public.profiles
for select to authenticated using (true);
drop policy if exists "profiles_create_self_collaborator" on public.profiles;
create policy "profiles_create_self_collaborator" on public.profiles
for insert to authenticated with check (user_id = auth.uid() and role = 'collaborateur');
drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
for update to authenticated using (public.is_app_admin()) with check (public.is_app_admin());
drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete" on public.profiles
for delete to authenticated using (public.is_app_admin());

drop policy if exists "devices_read_own_or_admin" on public.devices;
create policy "devices_read_own_or_admin" on public.devices
for select to authenticated using (assigned_user_id = auth.uid() or public.is_app_admin());
drop policy if exists "devices_admin_insert" on public.devices;
create policy "devices_admin_insert" on public.devices
for insert to authenticated with check (public.is_app_admin());
drop policy if exists "devices_admin_update" on public.devices;
create policy "devices_admin_update" on public.devices
for update to authenticated using (public.is_app_admin()) with check (public.is_app_admin());
drop policy if exists "devices_admin_delete" on public.devices;
create policy "devices_admin_delete" on public.devices
for delete to authenticated using (public.is_app_admin());

drop policy if exists "batches_read_authenticated" on public.operation_batches;
create policy "batches_read_authenticated" on public.operation_batches
for select to authenticated using (true);

drop policy if exists "tickets_read_authenticated" on public.incident_tickets;
create policy "tickets_read_authenticated" on public.incident_tickets
for select to authenticated using (true);
drop policy if exists "tickets_admin_update" on public.incident_tickets;
create policy "tickets_admin_update" on public.incident_tickets
for update to authenticated using (public.is_app_admin()) with check (public.is_app_admin());

drop policy if exists "notification_jobs_admin_read" on public.notification_jobs;
create policy "notification_jobs_admin_read" on public.notification_jobs
for select to authenticated using (public.is_app_admin());

commit;

-- À FAIRE AVANT ACTIVATION :
-- 1. Créer le compte responsable et son profil admin via un contexte sécurisé.
-- 2. Vérifier les tables et les politiques avec des comptes de test.
-- 3. Déployer les Edge Functions V2 seulement après revue.
-- 4. Ne jamais modifier les politiques V1 existantes sans audit séparé.
