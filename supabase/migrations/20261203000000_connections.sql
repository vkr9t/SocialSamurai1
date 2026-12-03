-- Connected social accounts (X, Reddit, Bluesky) for publishing approved replies.
-- `secret` holds the account's tokens, encrypted by the server (AES-256-GCM) with a key that never
-- leaves the server, so the row is useless without it. Each user can only reach their own rows.

create table public.connections (
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('x', 'reddit', 'bluesky')),
  handle text not null,
  external_id text,
  secret text not null,
  scopes text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, platform)
);

alter table public.connections enable row level security;

create policy "own rows" on public.connections for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create trigger connections_touch before update on public.connections for each row execute function public.touch_updated_at();
