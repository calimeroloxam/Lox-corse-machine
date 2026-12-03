alter table public.operation_batches
  add column if not exists movement_category text not null default 'location'
  check (movement_category in ('location','inter_agence','continent'));

alter table public.operations
  add column if not exists movement_category text not null default 'location'
  check (movement_category in ('location','inter_agence','continent')),
  add column if not exists email_requested boolean not null default false,
  add column if not exists email_recipient text,
  add column if not exists email_status text not null default 'not_requested'
    check (email_status in ('not_requested','pending_approval','processing','sent','failed')),
  add column if not exists email_attempts integer not null default 0,
  add column if not exists email_sent_at timestamptz,
  add column if not exists email_last_error text,
  add column if not exists email_approved_by_discord_id text,
  add column if not exists email_approved_at timestamptz;

alter table public.operations
  drop constraint if exists operations_continent_email_guard;
alter table public.operations
  add constraint operations_continent_email_guard
  check (
    (movement_category = 'continent' and (
      (email_requested = true and email_recipient is not null and length(trim(email_recipient)) between 3 and 254
        and email_status in ('pending_approval','processing','sent','failed'))
      or (email_requested = false and email_recipient is null and email_status = 'not_requested')
    ))
    or
    (movement_category <> 'continent' and email_requested = false and email_recipient is null and email_status = 'not_requested')
  );

create index if not exists operations_email_pending_idx
  on public.operations(email_status, created_at desc)
  where email_requested = true;
