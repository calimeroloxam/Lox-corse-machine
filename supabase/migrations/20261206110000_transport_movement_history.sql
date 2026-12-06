alter table public.operation_batches
  drop constraint if exists operation_batches_movement_category_check;
alter table public.operation_batches
  add constraint operation_batches_movement_category_check
  check (movement_category in ('location','inter_agence','continent','transport'));

alter table public.operations
  drop constraint if exists operations_movement_category_check;
alter table public.operations
  add constraint operations_movement_category_check
  check (movement_category in ('location','inter_agence','continent','transport'));

alter table public.operations
  add column if not exists transport_contract_number text,
  add column if not exists transport_site text,
  add column if not exists transport_action text;

alter table public.operations
  drop constraint if exists operations_transport_fields_guard;
alter table public.operations
  add constraint operations_transport_fields_guard check (
    (
      movement_category = 'transport'
      and transport_site is not null
      and length(trim(transport_site)) between 1 and 200
      and transport_action in ('livraison','reprise')
      and (transport_contract_number is null or length(trim(transport_contract_number)) <= 100)
    )
    or
    (
      movement_category <> 'transport'
      and transport_contract_number is null
      and transport_site is null
      and transport_action is null
    )
  );

alter table public.notification_jobs
  drop constraint if exists notification_jobs_channel_check;
alter table public.notification_jobs
  add constraint notification_jobs_channel_check
  check (channel in ('discord','transport'));

create index if not exists operations_transport_history_idx
  on public.operations(created_at desc)
  where movement_category = 'transport';
