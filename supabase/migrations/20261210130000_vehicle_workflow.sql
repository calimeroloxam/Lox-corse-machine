-- Additive vehicle workflow. Existing machine movement tables and policies are untouched.

create table if not exists public.vehicle_departure_requests (
 id uuid primary key default gen_random_uuid(),
 contract_number text not null check (char_length(trim(contract_number)) between 1 and 100),
 customer_name text not null check (char_length(trim(customer_name)) between 1 and 160),
 truck_number text not null check (char_length(trim(truck_number)) between 1 and 80),
 status text not null default 'pending' check (status in ('pending','cancelled','started')),
 created_by_discord_id text not null,
 created_by_discord_name text not null,
 discord_channel_id text,
 discord_message_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 started_at timestamptz,
 started_by uuid references public.profiles(user_id)
);
create index if not exists vehicle_requests_pending_idx on public.vehicle_departure_requests(created_at desc) where status='pending';
create table if not exists public.vehicle_records (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null unique references public.vehicle_departure_requests(id),
 contract_number text not null,
 customer_name text not null,
 truck_number text not null,
 registration text not null,
 departure_odometer bigint not null check (departure_odometer >= 0),
 departure_fuel numeric(4,3) not null check (departure_fuel between 0 and 1),
 departure_observation text,
 departure_signature_data text,
 departure_at timestamptz not null default now(),
 departure_by uuid not null references public.profiles(user_id),
 departure_pdf_path text,
 return_odometer bigint check (return_odometer >= 0),
 return_fuel numeric(4,3) check (return_fuel between 0 and 1),
 return_billable_liters numeric(8,2) check (return_billable_liters >= 0),
 return_observation text,
 return_incident boolean not null default false,
 return_incident_description text,
 return_signature_data text,
 returned_at timestamptz,
 returned_by uuid references public.profiles(user_id),
 final_pdf_path text,
 status text not null default 'open' check (status in ('open','returned','closed_by_counter','cancelled')),
 discord_channel_id text,
 discord_message_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint vehicle_return_fields_consistent check (
   (status='open' and returned_at is null and returned_by is null) or
   (status<>'open')
 )
);
create index if not exists vehicle_records_truck_idx on public.vehicle_records(lower(truck_number),created_at desc);
create unique index if not exists vehicle_one_open_record_per_truck on public.vehicle_records(lower(truck_number)) where status='open';
alter table public.vehicle_departure_requests enable row level security;
alter table public.vehicle_records enable row level security;
drop policy if exists vehicle_requests_read_profiles on public.vehicle_departure_requests;
create policy vehicle_requests_read_profiles on public.vehicle_departure_requests for select to authenticated using (exists(select 1 from public.profiles p where p.user_id=auth.uid()));
drop policy if exists vehicle_records_read_profiles on public.vehicle_records;
create policy vehicle_records_read_profiles on public.vehicle_records for select to authenticated using (exists(select 1 from public.profiles p where p.user_id=auth.uid()));
grant select on public.vehicle_departure_requests, public.vehicle_records to authenticated;
grant all on public.vehicle_departure_requests, public.vehicle_records to service_role;
