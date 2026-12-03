create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles
    where user_id = (select auth.uid())
      and role = 'admin'
  );
$$;
revoke all on function private.is_app_admin() from public, anon;
grant execute on function private.is_app_admin() to authenticated;

alter table public.notification_jobs
  add column if not exists locked_at timestamptz;

create index if not exists devices_assigned_user_idx on public.devices(assigned_user_id);
create index if not exists machines_created_by_idx on public.machines(created_by);
create index if not exists operation_batches_created_by_idx on public.operation_batches(created_by);
create index if not exists operations_created_by_idx on public.operations(created_by);

create unique index if not exists operations_one_return_per_departure_idx
  on public.operations(linked_departure_id)
  where type = 'retour' and linked_departure_id is not null;

drop policy if exists "authenticated users can create machines" on public.machines;
drop policy if exists "authenticated users can update machines" on public.machines;
drop policy if exists "machines_admin_insert" on public.machines;
drop policy if exists "machines_admin_update" on public.machines;
create policy "machines_admin_insert" on public.machines
  for insert to authenticated with check (private.is_app_admin());
create policy "machines_admin_update" on public.machines
  for update to authenticated using (private.is_app_admin())
  with check (private.is_app_admin());
drop policy if exists "authenticated users can read machines" on public.machines;
create policy "machines_read_app_users" on public.machines
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = (select auth.uid())));

drop policy if exists "authenticated users can create operations" on public.operations;
drop policy if exists "authenticated users can read operations" on public.operations;
create policy "operations_read_app_users" on public.operations
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = (select auth.uid())));

drop policy if exists "authenticated users can create photo rows" on public.operation_photos;
drop policy if exists "authenticated users can read photo rows" on public.operation_photos;
create policy "operation_photos_admin_read" on public.operation_photos
  for select to authenticated using (private.is_app_admin());

drop policy if exists "profiles_read_authenticated" on public.profiles;
create policy "profiles_read_self_or_admin" on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or private.is_app_admin());
drop policy if exists "profiles_create_self_collaborator" on public.profiles;
drop policy if exists "profiles_admin_insert_collaborator" on public.profiles;
create policy "profiles_admin_insert_collaborator" on public.profiles
  for insert to authenticated
  with check (private.is_app_admin() and role = 'collaborateur');
drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
  for update to authenticated using (private.is_app_admin())
  with check (private.is_app_admin());
drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete" on public.profiles
  for delete to authenticated using (private.is_app_admin());

drop policy if exists "devices_read_own_or_admin" on public.devices;
create policy "devices_read_own_or_admin" on public.devices
  for select to authenticated
  using (assigned_user_id = (select auth.uid()) or private.is_app_admin());
drop policy if exists "devices_admin_insert" on public.devices;
create policy "devices_admin_insert" on public.devices
  for insert to authenticated with check (private.is_app_admin());
drop policy if exists "devices_admin_update" on public.devices;
create policy "devices_admin_update" on public.devices
  for update to authenticated using (private.is_app_admin())
  with check (private.is_app_admin());
drop policy if exists "devices_admin_delete" on public.devices;
create policy "devices_admin_delete" on public.devices
  for delete to authenticated using (private.is_app_admin());

drop policy if exists "batches_read_authenticated" on public.operation_batches;
create policy "batches_read_owner_or_admin" on public.operation_batches
  for select to authenticated
  using (created_by = (select auth.uid()) or private.is_app_admin());

drop policy if exists "tickets_read_authenticated" on public.incident_tickets;
create policy "tickets_read_admin" on public.incident_tickets
  for select to authenticated using (private.is_app_admin());
drop policy if exists "tickets_admin_update" on public.incident_tickets;
create policy "tickets_admin_update" on public.incident_tickets
  for update to authenticated using (private.is_app_admin())
  with check (private.is_app_admin());

drop policy if exists "notification_jobs_admin_read" on public.notification_jobs;
create policy "notification_jobs_admin_read" on public.notification_jobs
  for select to authenticated using (private.is_app_admin());

drop policy if exists "authenticated users can upload machine photos" on storage.objects;
drop policy if exists "authenticated users can read machine photos" on storage.objects;
drop policy if exists "authenticated users can delete machine photos" on storage.objects;
drop policy if exists "machine_photos_admin_read" on storage.objects;
create policy "machine_photos_admin_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'machine-photos' and private.is_app_admin());

drop function if exists public.is_app_admin();
