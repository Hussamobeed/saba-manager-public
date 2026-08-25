create table if not exists public.old_card_delete_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.router_connections(id) on delete set null,
  router_key text not null,
  router_version text not null default '',
  encrypted_names text not null,
  status text not null default 'queued' check (status in ('queued', 'deleting', 'failed', 'completed')),
  progress jsonb not null default '{"phase":"queued","totalCards":0,"totalChunks":0,"completedChunks":0,"completedCards":0,"deletedCount":0,"missingCount":0,"updatedAt":null}'::jsonb,
  attempted_at timestamptz,
  completed_at timestamptz,
  error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists old_card_delete_jobs_owner_router_updated_idx
  on public.old_card_delete_jobs(user_id, router_key, updated_at desc);

alter table public.old_card_delete_jobs enable row level security;

create policy "old-card deletion jobs belong to owner" on public.old_card_delete_jobs
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create trigger old_card_delete_jobs_updated_at before update on public.old_card_delete_jobs
for each row execute function public.saba_set_updated_at();
