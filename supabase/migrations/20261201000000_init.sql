-- SocialSamurai: accounts and per-user data.
-- Every table is keyed to auth.users and protected by row-level security: a signed-in user can
-- read and write only their own rows. The browser talks to these tables directly with the
-- publishable key; RLS is what keeps users apart.

-- ------------------------------------------------------------------ profiles
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  brand text not null default '',
  product text not null default '',
  audience text not null default '',
  voice text not null default '',
  personality text not null default 'hunter',
  onboarded boolean not null default false,
  -- small per-user settings (automation toggles, …)
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Create the profile row when someone signs up (name from sign-up metadata, if given)
create function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------------ keywords
create table public.keywords (
  user_id uuid not null references auth.users (id) on delete cascade,
  phrase text not null check (char_length(phrase) between 1 and 80),
  created_at timestamptz not null default now(),
  primary key (user_id, phrase)
);

-- ------------------------------------------------------------ opportunities
-- Conversations Discover found for this user. `data` is the conversation as the app shows it;
-- `status` is what the user did with it (new / saved / drafted / approved / dismissed).
create table public.opportunities (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  status text not null default 'new' check (status in ('new', 'saved', 'drafted', 'approved', 'dismissed')),
  found_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index opportunities_user_found on public.opportunities (user_id, found_at desc);

-- -------------------------------------------------------------------- drafts
create table public.drafts (
  user_id uuid not null references auth.users (id) on delete cascade,
  opportunity_id text not null,
  tone text not null,
  body text not null,
  status text not null default 'awaiting' check (status in ('awaiting', 'approved')),
  updated_at timestamptz not null default now(),
  primary key (user_id, opportunity_id)
);

-- ----------------------------------------------------------- scheduled posts
create table public.scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('x', 'reddit')),
  content text not null,
  scheduled_for timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'draft')),
  created_at timestamptz not null default now()
);
create index scheduled_posts_user_when on public.scheduled_posts (user_id, scheduled_for);

-- ------------------------------------------------------------- notifications
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  message text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index notifications_user_created on public.notifications (user_id, created_at desc);

-- ------------------------------------------------------- row-level security
alter table public.profiles enable row level security;
alter table public.keywords enable row level security;
alter table public.opportunities enable row level security;
alter table public.drafts enable row level security;
alter table public.scheduled_posts enable row level security;
alter table public.notifications enable row level security;

-- (select auth.uid()) is evaluated once per statement, not per row
create policy "own profile: read" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "own profile: update" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "own rows" on public.keywords for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.opportunities for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.drafts for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.scheduled_posts for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.notifications for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Keep updated_at honest
create function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger opportunities_touch before update on public.opportunities for each row execute function public.touch_updated_at();
create trigger drafts_touch before update on public.drafts for each row execute function public.touch_updated_at();
