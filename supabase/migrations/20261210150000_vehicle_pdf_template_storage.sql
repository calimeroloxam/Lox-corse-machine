insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vehicle-documents', 'vehicle-documents', false, 15000000, array['application/pdf','image/png'])
on conflict (id) do update set public=false, file_size_limit=15000000, allowed_mime_types=array['application/pdf','image/png'];

drop policy if exists "vehicle documents admin upload" on storage.objects;
create policy "vehicle documents admin upload" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'vehicle-documents'
  and exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin')
);

drop policy if exists "vehicle documents admin update" on storage.objects;
create policy "vehicle documents admin update" on storage.objects
for update to authenticated
using (
  bucket_id = 'vehicle-documents'
  and exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin')
)
with check (
  bucket_id = 'vehicle-documents'
  and exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin')
);

drop policy if exists "vehicle documents authenticated read" on storage.objects;
create policy "vehicle documents authenticated read" on storage.objects
for select to authenticated
using (bucket_id = 'vehicle-documents');