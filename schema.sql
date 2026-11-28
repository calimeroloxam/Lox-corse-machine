-- LOX'CORSE MACHINE - schema V1
-- Execute this script in Supabase > SQL Editor.
-- The app uses Supabase Auth. Create operator accounts in Authentication > Users.
create extension if not exists pgcrypto;

create table if not exists public.machines (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_by uuid references auth.users(id) on delete set null,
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
  created_by uuid references auth.users(id) on delete set null
);

create table if not exists public.operation_photos (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  storage_path text not null unique,
  sort_order integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists operations_machine_date_idx on public.operations(machine_id, created_at desc);
create index if not exists operations_type_idx on public.operations(type);
create index if not exists photos_operation_idx on public.operation_photos(operation_id);

alter table public.machines enable row level security;
alter table public.operations enable row level security;
alter table public.operation_photos enable row level security;

-- Tous les utilisateurs authentifiés de cette organisation partagent les dossiers.
drop policy if exists "authenticated users can read machines" on public.machines;
create policy "authenticated users can read machines" on public.machines for select to authenticated using (true);
drop policy if exists "authenticated users can create machines" on public.machines;
create policy "authenticated users can create machines" on public.machines for insert to authenticated with check (true);
drop policy if exists "authenticated users can update machines" on public.machines;
create policy "authenticated users can update machines" on public.machines for update to authenticated using (true) with check (true);

drop policy if exists "authenticated users can read operations" on public.operations;
create policy "authenticated users can read operations" on public.operations for select to authenticated using (true);
drop policy if exists "authenticated users can create operations" on public.operations;
create policy "authenticated users can create operations" on public.operations for insert to authenticated with check (true);

drop policy if exists "authenticated users can read photo rows" on public.operation_photos;
create policy "authenticated users can read photo rows" on public.operation_photos for select to authenticated using (true);
drop policy if exists "authenticated users can create photo rows" on public.operation_photos;
create policy "authenticated users can create photo rows" on public.operation_photos for insert to authenticated with check (true);

-- Private bucket: create it here if it does not already exist.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('machine-photos','machine-photos',false,52428800,array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "authenticated users can upload machine photos" on storage.objects;
create policy "authenticated users can upload machine photos" on storage.objects for insert to authenticated
with check (bucket_id = 'machine-photos');
drop policy if exists "authenticated users can read machine photos" on storage.objects;
create policy "authenticated users can read machine photos" on storage.objects for select to authenticated
using (bucket_id = 'machine-photos');
drop policy if exists "authenticated users can delete machine photos" on storage.objects;
create policy "authenticated users can delete machine photos" on storage.objects for delete to authenticated
using (bucket_id = 'machine-photos');
