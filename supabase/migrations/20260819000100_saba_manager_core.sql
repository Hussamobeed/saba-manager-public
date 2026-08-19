-- SABA Manager cloud schema.
-- Derived from the data shapes used by src/store.js in
-- mytik-userman-node-docker-restored-core-arabic.zip.

create extension if not exists pgcrypto;

create or replace function public.saba_set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table if not exists public.router_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  host text not null check (host ~ '^[A-Za-z0-9.:-]+$'),
  port integer not null check (port between 1 and 65535),
  username text not null check (char_length(username) between 1 and 128),
  encrypted_password text not null,
  tls boolean not null default false,
  hotspot_url text not null default '',
  router_version text,
  board_name text,
  major_version integer check (major_version in (6, 7) or major_version is null),
  user_manager_mode text check (user_manager_mode in ('legacy-v6', 'v7', 'probe') or user_manager_mode is null),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, name)
);

create index if not exists router_connections_user_id_idx on public.router_connections(user_id);

create table if not exists public.router_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.router_connections(id) on delete set null,
  token_hash text not null unique,
  encrypted_connection text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists router_sessions_owner_expiry_idx on public.router_sessions(user_id, expires_at);

create table if not exists public.print_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  profile text not null default '',
  custom_text text not null default '',
  background text not null default '#ffffff',
  background_image_path text not null default '',
  background_scale numeric not null default 100 check (background_scale between 10 and 400),
  background_x numeric not null default 50 check (background_x between 0 and 100),
  background_y numeric not null default 50 check (background_y between 0 and 100),
  print_columns integer not null default 4 check (print_columns between 1 and 6),
  print_rows integer not null default 18 check (print_rows between 1 and 18),
  card_spacing numeric not null default 1 check (card_spacing between 0 and 20),
  show_border boolean not null default true,
  border_width numeric not null default 2 check (border_width between 0 and 12),
  border_color text not null default '#000000' check (border_color ~ '^#[0-9A-Fa-f]{6}$'),
  elements jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- PostgreSQL accepts expression uniqueness only as an index, not as a table UNIQUE constraint.
create unique index if not exists print_templates_user_lower_name_uniq
  on public.print_templates (user_id, lower(name));
create index if not exists print_templates_user_id_idx on public.print_templates(user_id);

create table if not exists public.um_catalogs (
  router_key text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.router_connections(id) on delete cascade,
  profiles jsonb not null default '[]'::jsonb,
  customers jsonb not null default '[]'::jsonb,
  cached_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists um_catalogs_user_connection_idx on public.um_catalogs(user_id, connection_id);

create table if not exists public.um_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.router_connections(id) on delete set null,
  router_key text not null,
  name text not null check (char_length(name) between 1 and 80),
  router_version text not null default '',
  profile text not null check (char_length(profile) between 1 and 63),
  customer text not null default 'admin' check (char_length(customer) between 1 and 63),
  comment text not null default '' check (char_length(comment) <= 120),
  print_template_id uuid references public.print_templates(id) on delete set null,
  print_options jsonb not null default '{}'::jsonb,
  encrypted_users text not null,
  import_status text not null default 'pending' check (import_status in ('pending', 'importing', 'failed', 'imported')),
  import_progress jsonb not null default '{"phase":"pending","totalChunks":0,"completedChunks":0,"currentChunk":null,"totalUsers":0,"completedUsers":0,"updatedAt":null}'::jsonb,
  import_attempted_at timestamptz,
  import_error text,
  imported_at timestamptz,
  imported_count integer not null default 0 check (imported_count >= 0),
  script_path text not null default '',
  pdf_path text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists um_batches_router_key_created_idx on public.um_batches(user_id, router_key, created_at desc);

create table if not exists public.report_rows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.router_connections(id) on delete cascade,
  fetched_at timestamptz not null default timezone('utc', now()),
  first_login_at timestamptz,
  username text not null,
  price text not null default '',
  profile text not null default '',
  nas_port_id text not null default '',
  raw jsonb not null default '{}'::jsonb
);

create index if not exists report_rows_owner_connection_date_idx on public.report_rows(user_id, connection_id, first_login_at desc nulls last);

create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null,
  connection_id uuid references public.router_connections(id) on delete set null,
  batch_id uuid references public.um_batches(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists audit_events_owner_created_idx on public.audit_events(user_id, created_at desc);

-- The browser uploads print backgrounds and can download its own scripts/PDF placeholders.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('saba-artifacts', 'saba-artifacts', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'text/plain', 'application/pdf'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

alter table public.router_connections enable row level security;
alter table public.router_sessions enable row level security;
alter table public.print_templates enable row level security;
alter table public.um_catalogs enable row level security;
alter table public.um_batches enable row level security;
alter table public.report_rows enable row level security;
alter table public.audit_events enable row level security;

create policy "connections belong to owner" on public.router_connections
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "sessions belong to owner" on public.router_sessions
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "templates belong to owner" on public.print_templates
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "catalogs belong to owner" on public.um_catalogs
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "batches belong to owner" on public.um_batches
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "reports belong to owner" on public.report_rows
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "audit events belong to owner" on public.audit_events
for select to authenticated using (user_id = auth.uid());

create policy "artifact objects belong to owner folder" on storage.objects
for all to authenticated
using (bucket_id = 'saba-artifacts' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'saba-artifacts' and (storage.foldername(name))[1] = auth.uid()::text);

create trigger router_connections_updated_at before update on public.router_connections
for each row execute function public.saba_set_updated_at();
create trigger print_templates_updated_at before update on public.print_templates
for each row execute function public.saba_set_updated_at();
create trigger um_catalogs_updated_at before update on public.um_catalogs
for each row execute function public.saba_set_updated_at();
create trigger um_batches_updated_at before update on public.um_batches
for each row execute function public.saba_set_updated_at();
