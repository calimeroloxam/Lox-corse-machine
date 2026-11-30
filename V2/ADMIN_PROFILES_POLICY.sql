-- LOX'CORSE MACHINE V2 — autorisation d'administration des profils
-- À exécuter une seule fois dans le SQL Editor après validation.
-- Permet au seul admin existant de créer des profils collaborateur.

begin;
grant insert on table public.profiles to authenticated;
drop policy if exists "profiles_admin_insert_collaborator" on public.profiles;
create policy "profiles_admin_insert_collaborator" on public.profiles
for insert to authenticated
with check (public.is_app_admin() and role = 'collaborateur');
commit;
