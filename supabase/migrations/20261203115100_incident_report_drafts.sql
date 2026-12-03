create table if not exists public.incident_report_drafts (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.incident_tickets(id) on delete cascade,
  created_by_discord_id text not null,
  fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  used_at timestamptz
);
create index if not exists incident_report_drafts_ticket_idx
  on public.incident_report_drafts(ticket_id, created_at desc);
create index if not exists incident_report_drafts_expiry_idx
  on public.incident_report_drafts(expires_at) where used_at is null;
alter table public.incident_report_drafts enable row level security;
revoke all on public.incident_report_drafts from public, anon, authenticated;
grant all privileges on public.incident_report_drafts to service_role;