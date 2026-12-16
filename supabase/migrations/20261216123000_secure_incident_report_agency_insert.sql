drop policy if exists incident_reports_insert_self on public.incident_reports;
create policy incident_reports_insert_self on public.incident_reports for insert to authenticated
with check (created_by=(select auth.uid()) and agency_code=private.current_agency_code());
