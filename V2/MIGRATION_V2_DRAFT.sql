-- LOX'CORSE MACHINE — migration V2 (BROUILLON À RELIRE)
-- NE PAS EXÉCUTER sur le projet Supabase de production sans validation.
-- Migration additive : conserve les tables et les données V1.
-- À tester d'abord sur un projet Supabase de test / une copie de la base.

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
  type text not null check (type in ('depart','retour')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

alter table public.operations
  add column if not exists batch_id uuid references public.operation_batches(id) on delete set null,
  add column if not exists incident boolean not null default false,
  add column if not exists pdf_storage_path text,
  add column if not exists email_status text not null default 'pending'
    check (email_status in ('pending','sent','failed','not_required')),
  add column if not exists email_sent_at timestamptz;

create index if not exists operations_batch_idx on public.operations(batch_id);
create index if not exists operations_incident_idx on public.operations(incident, created_at desc);

create table if not exists public.incident_tickets (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique references public.operations(id) on delete cascade,
  status text not null default 'a_traiter' check (status in ('a_traiter','resolu')),
  discord_channel_id text,
  discord_message_id text,
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  channel text not null check (channel in ('email','discord')),
  status text not null default 'pending' check (status in ('pending','processing','sent','failed')),
  attempts integer not null default 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (operation_id, channel)
);

create index if not exists incident_tickets_status_idx on public.incident_tickets(status, created_at desc);
create index if not exists notification_jobs_status_idx on public.notification_jobs(status, created_at);

-- Buckets privés : aucune photo ni aucun PDF n'est public.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('machine-photos','machine-photos',false,52428800,array['image/jpeg']),
  ('operation-pdfs','operation-pdfs',false,20971520,array['application/pdf'])
on conflict (id) do nothing;

-- RLS des nouvelles tables.
alter table public.profiles enable row level security;
alter table public.devices enable row level security;
alter table public.operation_batches enable row level security;
alter table public.incident_tickets enable row level security;
alter table public.notification_jobs enable row level security;

-- Fonction de contrôle admin, utilisée par les politiques RLS.
create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where user_id = auth.uid() and role = 'admin'
  );
$$;

revoke all on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to authenticated;

-- Profils : lecture des noms pour afficher les opérateurs ; chacun peut créer
-- son profil de collaborateur, mais seul un admin peut modifier les rôles.
drop policy if exists "profiles_read_authenticated" on public.profiles;
create policy "profiles_read_authenticated" on public.profiles
for select to authenticated using (true);

drop policy if exists "profiles_create_self_collaborator" on public.profiles;
create policy "profiles_create_self_collaborator" on public.profiles
for insert to authenticated
with check (user_id = auth.uid() and role = 'collaborateur');

drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
for update to authenticated
using (public.is_app_admin()) with check (public.is_app_admin());

drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete" on public.profiles
for delete to authenticated using (public.is_app_admin());

-- Appareils : les collaborateurs voient leur appareil ; seul l'admin gère
-- les attributions et désactivations.
drop policy if exists "devices_read_own_or_admin" on public.devices;
create policy "devices_read_own_or_admin" on public.devices
for select to authenticated
using (assigned_user_id = auth.uid() or public.is_app_admin());

drop policy if exists "devices_admin_insert" on public.devices;
create policy "devices_admin_insert" on public.devices
for insert to authenticated with check (public.is_app_admin());

drop policy if exists "devices_admin_update" on public.devices;
create policy "devices_admin_update" on public.devices
for update to authenticated
using (public.is_app_admin()) with check (public.is_app_admin());

drop policy if exists "devices_admin_delete" on public.devices;
create policy "devices_admin_delete" on public.devices
for delete to authenticated using (public.is_app_admin());

-- Groupes : visibles par les utilisateurs authentifiés ; création au nom
-- de l'utilisateur connecté ; pas de modification depuis le client.
drop policy if exists "batches_read_authenticated" on public.operation_batches;
create policy "batches_read_authenticated" on public.operation_batches
for select to authenticated using (true);

drop policy if exists "batches_insert_owner" on public.operation_batches;
create policy "batches_insert_owner" on public.operation_batches
for insert to authenticated with check (created_by = auth.uid());

-- Tickets : lecture partagée ; seul l'admin peut modifier le statut.
drop policy if exists "tickets_read_authenticated" on public.incident_tickets;
create policy "tickets_read_authenticated" on public.incident_tickets
for select to authenticated using (true);

drop policy if exists "tickets_admin_update" on public.incident_tickets;
create policy "tickets_admin_update" on public.incident_tickets
for update to authenticated
using (public.is_app_admin()) with check (public.is_app_admin());

-- Les tâches de notification ne sont jamais manipulées directement par les
-- collaborateurs depuis le navigateur. Les Edge Functions les traiteront
-- avec un contexte serveur contrôlé.
drop policy if exists "notification_jobs_admin_read" on public.notification_jobs;
create policy "notification_jobs_admin_read" on public.notification_jobs
for select to authenticated using (public.is_app_admin());

-- Renforcer les insertions V1 : une opération doit être créée par son auteur.
drop policy if exists "authenticated users can create operations" on public.operations;
create policy "operations_insert_own" on public.operations
for insert to authenticated with check (created_by = auth.uid());

-- Une photo doit être rattachée à une opération créée par le même utilisateur.
drop policy if exists "authenticated users can create photo rows" on public.operation_photos;
create policy "photos_insert_for_own_operation" on public.operation_photos
for insert to authenticated
with check (
  exists (
    select 1 from public.operations o
    where o.id = operation_id and o.created_by = auth.uid()
  )
);

-- Les chemins photos V1 commencent par l'UUID de l'opération.
-- Lecture partagée pour l'organisation ; upload limité aux opérations du créateur.
drop policy if exists "authenticated users can upload machine photos" on storage.objects;
create policy "photos_upload_for_own_operation" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'machine-photos'
  and exists (
    select 1 from public.operations o
    where o.id::text = (storage.foldername(name))[1]
      and o.created_by = auth.uid()
  )
);

-- Le PDF reste privé. Les liens de consultation seront émis par le serveur
-- ou via une route authentifiée ; ne pas rendre le bucket public.
drop policy if exists "pdfs_admin_or_owner_read" on storage.objects;
create policy "pdfs_admin_or_owner_read" on storage.objects
for select to authenticated
using (
  bucket_id = 'operation-pdfs'
  and (
    public.is_app_admin()
    or exists (
      select 1 from public.operations o
      where o.pdf_storage_path = name and o.created_by = auth.uid()
    )
  )
);

commit;

-- ÉTAPES MANUELLES AVANT ACTIVATION :
-- 1. Créer le compte Supabase du responsable.
-- 2. Insérer/mettre à jour son profil avec role='admin' depuis un contexte SQL sûr.
-- 3. Créer les profils collaborateurs puis attribuer les appareils.
-- 4. Vérifier les chemins Storage et les accès avec deux comptes de test.
-- 5. Examiner les politiques V1 restantes (lecture partagée des opérations,
--    machines et photos ; modification des machines) avant déploiement.
-- 6. Les tickets Discord et les tâches de notification doivent être créés par
--    une Edge Function sécurisée, pas par le client public.
