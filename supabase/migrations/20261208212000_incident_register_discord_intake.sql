alter table public.incident_reports
  alter column created_by drop not null;

alter table public.incident_reports
  add column if not exists created_by_discord_id text,
  add column if not exists created_by_discord_name text;

alter table public.incident_reports
  add constraint incident_reports_actor_required
  check (created_by is not null or created_by_discord_id is not null);

create index if not exists incident_reports_discord_actor_idx
  on public.incident_reports (created_by_discord_id)
  where created_by_discord_id is not null;
