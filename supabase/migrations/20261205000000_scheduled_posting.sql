-- Scheduled posts that actually post.
-- Until now a scheduled post was only a note in the calendar. Now the scheduler publishes it through the
-- connected account when it's due, and the row records how that went: posting → posted (with the link)
-- or failed (with the reason). Bluesky joins X and Reddit; Reddit posts get a title and a subreddit.
-- The app keeps working without this migration; scheduling just stays a calendar note.

alter table public.scheduled_posts drop constraint if exists scheduled_posts_platform_check;
alter table public.scheduled_posts
  add constraint scheduled_posts_platform_check check (platform in ('x', 'reddit', 'bluesky'));

alter table public.scheduled_posts drop constraint if exists scheduled_posts_status_check;
alter table public.scheduled_posts
  add constraint scheduled_posts_status_check check (status in ('draft', 'scheduled', 'posting', 'posted', 'failed'));

alter table public.scheduled_posts
  add column title text check (title is null or char_length(title) <= 300),
  add column community text check (community is null or community ~ '^[A-Za-z0-9_]{2,24}$'),
  add column external_id text,
  add column url text,
  add column via text,
  add column error text,
  add column attempts integer not null default 0,
  add column posted_at timestamptz,
  add column updated_at timestamptz not null default now();

alter table public.scheduled_posts
  add constraint scheduled_posts_content_length check (char_length(content) between 1 and 40000);

-- updated_at is the version the scheduler checks before taking a post, so it must move on every change
create trigger scheduled_posts_touch before update on public.scheduled_posts for each row execute function public.touch_updated_at();

-- What the scheduler looks for every 30 seconds
create index scheduled_posts_due on public.scheduled_posts (scheduled_for) where status = 'scheduled';
create index scheduled_posts_posting on public.scheduled_posts (updated_at) where status = 'posting';
