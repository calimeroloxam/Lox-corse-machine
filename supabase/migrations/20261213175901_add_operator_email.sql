-- Adresse e-mail professionnelle associée à chaque profil opérateur.
-- Utilisée comme copie (CC) des e-mails Continent.
alter table public.profiles
  add column if not exists email text;

alter table public.profiles
  drop constraint if exists profiles_email_format_check;

alter table public.profiles
  add constraint profiles_email_format_check
  check (
    email is null
    or (
      length(email) <= 254
      and email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    )
  );
