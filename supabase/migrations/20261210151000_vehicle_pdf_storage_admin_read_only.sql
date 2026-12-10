drop policy if exists "vehicle documents authenticated read" on storage.objects;
create policy "vehicle documents admin read" on storage.objects
for select to authenticated
using (
 bucket_id = 'vehicle-documents'
 and exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin')
);