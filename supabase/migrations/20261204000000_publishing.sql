-- Publishing through connected accounts.
-- 1. Connection health: whether the platform still accepts the stored sign-in (and why not), when it
--    was last used, and the account's display name and picture.
-- 2. publications: every reply that left SocialSamurai — posted through an account, handed off to the
--    platform for you to post, failed (with the reason) or removed again. `idempotency_key` makes a
--    retry or double click land on the same row instead of posting twice.
-- The app keeps working without this migration; it just can't show health or keep the history.

alter table public.connections
  add column status text not null default 'active' check (status in ('active', 'reconnect')),
  add column last_error text,
  add column last_used_at timestamptz,
  add column display_name text,
  add column avatar_url text;

create table public.publications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 120),
  platform text not null check (platform in ('x', 'reddit', 'bluesky', 'hn', 'stackexchange')),
  opportunity_id text,
  target_url text,
  body text not null check (char_length(body) between 1 and 40000),
  status text not null default 'pending' check (status in ('pending', 'posted', 'handoff', 'failed', 'removed')),
  external_id text,
  url text,
  via text,
  error text,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index publications_user_created on public.publications (user_id, created_at desc);
create index publications_user_opportunity on public.publications (user_id, opportunity_id) where status = 'posted';

alter table public.publications enable row level security;
create policy "own rows" on public.publications for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create trigger publications_touch before update on public.publications for each row execute function public.touch_updated_at();
