alter table public.vehicle_records
  add column if not exists departure_checklist jsonb not null default '[false,false,false,false,false]'::jsonb,
  add column if not exists return_checklist jsonb not null default '[false,false,false,false,false]'::jsonb;

alter table public.vehicle_records
  drop constraint if exists vehicle_records_departure_checklist_array,
  add constraint vehicle_records_departure_checklist_array
    check (jsonb_typeof(departure_checklist) = 'array' and jsonb_array_length(departure_checklist) = 5);

alter table public.vehicle_records
  drop constraint if exists vehicle_records_return_checklist_array,
  add constraint vehicle_records_return_checklist_array
    check (jsonb_typeof(return_checklist) = 'array' and jsonb_array_length(return_checklist) = 5);
