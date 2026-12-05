# ⚔️ Social Samurai — AI-Powered Growth & Engagement Suite

> **Conquer social media with discipline, precision, and the spirit of the Samurai.**  
> Social Samurai is an all-in-one social growth engine combining autonomous lead generation, multi-platform AI scheduling, gamified engagement battles, and an interactive samurai mascot companion.

---

## 🌟 Key Features

### 🥋 Interactive Samurai Mascot Companion & Sound FX
- **Emotion Engine**: Expresses 8+ dynamic states (*Ready, Scanning, Working, Focused, Thinking, Excited, Celebrating, Guard*).
- **Interactive Dojo Audio**: Custom synthesized web-audio sound effects for slashes, katana draws, level ups, radar pings, and battle action.
- **Dynamic Guidance**: Context-aware tactical advice across every dashboard section.

### 🎮 Gamified Battle Mode — "Samurai Slash"
- **Interactive HTML5 Canvas Arcade**: Slice incoming social opportunities and high-engagement leads while avoiding spam / negative sentiment traps.
- **Combos & High Scores**: Earn Honor Points, level up your rank (from *Ronin* to *Shogun*), and climb the leaderboards.

### 📡 AI Opportunity Radar & Lead Scanner
- **Deep Social Intelligence**: Scans Twitter/X, LinkedIn, Reddit, and Product Hunt for keywords, high-intent conversations, and buying signals.
- **Smart Scoring**: Auto-scores opportunities based on engagement velocity, reach potential, and relevance.
- **Autonomous Radar Scanner**: Visual scanning simulation with real-time target discovery.

### ✍️ Intelligent Composer & AI Tone Shifter
- **Multi-Platform Adaptation**: Tailor messages specifically formatted for Twitter/X, LinkedIn, Reddit, Threads, and Bluesky.
- **Viral Hook Engine**: Generate high-converting hooks, threads, questions, and bold contrarian statements.
- **Tone Matrix**: Switch between *Disciplined Samurai, Thought Leader, Witty & Sharp, Casual Builder, and Provocative*.

### 📬 Unified Multi-Channel Inbox
- **Zero Inbox Discipline**: Centralize DMs, mentions, and thread replies across all connected accounts.
- **AI Suggested Fast-Replies**: Instant context-aware response generation with sentiment analysis.

### ⚡ Automation Playbooks
- **Autonomous Workflows**: Set trigger-action rules for auto-engaging VIP accounts, auto-thanking retweets/reposts, and monitoring competitor mentions.
- **Safety Safeguards**: Built-in daily rate limiters to protect account health and prevent spam flagging.

### 📅 Visual Calendar & Queue Management
- **Drag-and-Drop Scheduling**: Organize upcoming content by day, week, or month.
- **Optimal Time AI Recommendations**: Schedule when your audience is most active.

### 📊 Tactical Analytics & Growth Metrics
- **Audience Velocity**: Track follower momentum, impressions, click-through rates, and conversion metrics.
- **Engagement Breakdown**: Deep-dive analytics per channel and content category.

---

## 🚀 Tech Stack

- **Framework**: React 19 + TypeScript + Vite
- **Styling**: Vanilla CSS (Tailored Design System, Dark Mode Glassmorphism & Cyber-Japanese Dojo aesthetic)
- **Canvas Game**: Custom Canvas 2D Physics & Particle Engine
- **Audio**: Web Audio API Sound Synthesizer (Zero external audio asset dependencies)
- **Icons**: Lucide React + Custom SVG Sprite System

---

## 🛠️ Getting Started

### Prerequisites
- Node.js (v18.0.0 or higher)
- npm or yarn or pnpm

### Installation

```bash
# Clone the repository
git clone https://github.com/vkr9t/SocialSamurai1.git

# Navigate to project directory
cd SocialSamurai

# Install dependencies
npm install

# Start development server
npm run dev
```

The application will be running at `http://localhost:5173`.

### Discover: the conversation collector

`npm run dev` runs the site and the API together (`/api/discover`). The collector searches every source
that is switched on, drops duplicates (the same post found twice, or cross-posted), and scores what's
left. Copy `.env.example` to `.env.local` to switch on more sources — keys stay on the server, and
Settings → Connections shows which sources are on and how to switch on the rest.

| Source | Cost | Switch on with | Notes |
| --- | --- | --- | --- |
| Hacker News | free | always on | Algolia's HN search API |
| Stack Exchange | free | always on (`STACKEXCHANGE_KEY` optional) | Reads the newest questions on Software Recommendations, Web Applications and Super User (`STACKEXCHANGE_SITES`) and matches your phrases locally — 3 requests per search however many phrases. 300 requests a day without a key, 10,000 with a free one. |
| Reddit | free app | `REDDIT_CLIENT_ID` (+ `REDDIT_CLIENT_SECRET` for a "script" app) | Official OAuth API; Reddit no longer answers anonymous requests. Phrases are grouped into OR-searches. Commercial use needs Reddit's approval. |
| Bluesky | free | `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | Search needs a signed-in session; use an app password, never the account password. |
| X | paid | `X_BEARER_TOKEN` | Recent search is a paid X API plan; X has no search without signing in. Phrases are grouped into OR-queries to keep usage down. |

How it stays polite and reliable (`server/discover/http.ts`): one request queue per host with a
minimum gap, each site's rate-limit headers respected, retries with backoff on 429/5xx (honouring
Retry-After), a timeout on every request, and a short cache so overlapping searches don't repeat
calls. It only uses official APIs and public endpoints — nothing signs in as a person, disguises
itself as a browser, or gets around a block.

In the app, **Keep watch** searches again every 30 minutes while SocialSamurai is open (and when you
come back to the tab), and **High-score alerts** notify you about new conversations scoring 85+.
Both are in Automations.

Code: `server/discover/sources/*.ts` (one file per source), `server/discover/index.ts` (combining
and de-duplicating), `server/discover/score.ts` (rule-based scoring and the "why").

### Connecting accounts

Settings → Connections links the accounts approved replies are posted through, and shows whether each
one is still healthy (Check proves the sign-in works and refreshes the name and picture).

| Platform | How it connects | Server setup |
| --- | --- | --- |
| X | OAuth 2.0 with PKCE on X's own sign-in page (scopes: read, post, stay signed in) | `X_CLIENT_ID` (+ `X_CLIENT_SECRET`), callback `<site>/api/connect/x/callback` |
| Reddit | OAuth 2.0 on Reddit's sign-in page, permanent grant (identity, submit, edit to remove a reply, read) | `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` of a "web app", redirect `<site>/api/connect/reddit/callback` |
| Bluesky | An app password, checked by signing in; its session is stored and refreshed | none |

Every connection also needs `CONNECT_ENCRYPTION_KEY`: tokens are encrypted on the server
(AES-256-GCM) before they're stored in the `connections` table, where row-level security keeps each
user to their own rows. Each sealed secret names its key and is bound to its user and platform, so it
won't open anywhere else. To rotate the key, set the new one and list the old ones in
`CONNECT_ENCRYPTION_KEYS_OLD`: existing tokens keep working and are re-sealed with the new key as
they're used. The sign-in round trip is protected by a random `state` and a PKCE verifier carried in a
short-lived, encrypted, HttpOnly cookie, so a sign-in can't be completed for someone else.
Disconnecting deletes the row and revokes the token at the platform. Without accounts configured,
the preview simulates connections.

Tokens look after themselves: they're renewed shortly before they expire (and once more if a platform
refuses one early), one renewal at a time per account — X's refresh tokens only work once, so two
parallel renewals would break the connection — and when two servers race, the database decides who
wins. A platform that stops accepting the sign-in marks the account "Reconnect", with the reason.

### Posting replies

Approving a reply in Reply Studio sends it — with five seconds to undo:

| Platform | How the reply goes out |
| --- | --- |
| Reddit | Posted as a comment on the thread through your account. |
| Bluesky | Posted as a threaded reply (root + parent), with links, #tags and @mentions made clickable. |
| X | Posted through your account when the post's author mentioned you (or it's your own post). Since February 2026 X only accepts API replies like that, so for every other post X opens with your reply already written, and you press Reply. |
| Hacker News, Stack Exchange | No posting API: the reply is copied and the thread opens. |

Every reply is checked against the platform's limit the way the platform counts (X: links count 23,
emoji and CJK count 2), never posted twice (an idempotency key per reply survives double clicks,
retries and server races), never retried automatically (a timeout says the reply *may* have gone out),
and logged in `publications` — posted with its link, handed off, failed with the reason, or removed.
Replying twice to the same conversation needs a deliberate "post anyway". Posted replies can be taken
down again from Drafts → Sent. Limits: `RATE_PUBLISH_PER_MIN` (default 6) and `RATE_PUBLISH_PER_HOUR`
(default 60) per user.

### Scheduled posts

Posts written in Create go out from the connected account at the time you pick (or now): X posts,
Bluesky posts (links, #tags and @mentions clickable), and Reddit text posts with a title — in a
subreddit, or on your own profile. The calendar shows each one as scheduled, posting, posted (with
its link) or not posted (with the reason), and failed posts can be retried or moved.

Who posts them:

- **The server**, every 30 seconds, when `SUPABASE_SECRET_KEY` is set (Supabase dashboard → Project
  Settings → API keys → secret key; server only, never in a `VITE_` variable). Posts go out even with
  every browser closed.
- **Otherwise the app**: while SocialSamurai is open in a signed-in tab, it asks the server to post
  whatever is due. Without the secret key, a post due while no tab is open goes out the next time
  one is.
- **On Vercel** there's no long-running server, so a cron does the server's part: set `CRON_SECRET`
  and `SUPABASE_SECRET_KEY`, then have a scheduler call `GET /api/scheduled/cron` with
  `Authorization: Bearer <CRON_SECRET>` every minute or few (Vercel Cron on Pro, or any external
  cron). Until then posts go out while the app is open, as above.

Exactly one runner posts each post, however many servers and tabs are open: a post is taken by
moving it from `scheduled` to `posting` only if it's unchanged since it was read. A post is never
resent once it may have gone out (a timeout, or a server stopped mid-post): it's marked "not posted"
and says to check the platform first. Rate limits are waited out (up to 3 tries). A post more than
12 hours late isn't sent at all. Code: `server/connect/schedule.ts`; migration
`supabase/migrations/20261205000000_scheduled_posting.sql` (without it, scheduling stays a calendar note).

The health columns and the `publications` table come from
`supabase/migrations/20261204000000_publishing.sql`. Without it, posting still works (guarded in memory)
but the history isn't kept.

Code: `server/connect/` — `flow.ts` (connecting), `providers.ts` (each platform's sign-in),
`tokens.ts` (renewal), `post.ts` (posting and removal per platform), `publish.ts` (checks, idempotency,
the log), `crypto.ts`, `store.ts`; in the app, `src/lib/publishing.ts` decides how each reply goes out.

### Respond: AI reply drafts

Reply Studio asks Claude (`claude-opus-5-5`) for a reply in all six tones at once, using the thread and your brand profile, plus a one-line note on whether mentioning your product fits. Set `ANTHROPIC_API_KEY` in `.env.local`. Without it, Reply Studio says so and you write the reply yourself. Nothing is ever posted automatically.

Code: `server/respond/draft.ts` (prompt and the API call).

### API protection

Until real accounts exist, `server/security.ts` protects the API:

- **Access code:** set `ACCESS_CODE` and the app asks for it before searching or drafting (stored as an HttpOnly cookie for 30 days). `npm start` warns if it's not set.
- **Rate limits per IP:** `RATE_DISCOVER_PER_MIN` (default 6) and `RATE_DRAFT_PER_MIN` (default 10). Behind a proxy, set `TRUST_PROXY=1`.
- **Daily AI cap:** `DRAFT_DAILY_LIMIT` (default 200) drafts a day in total, so the Anthropic bill has a ceiling.
- Other websites can't call the API from a browser (same-origin and JSON-only checks), bodies are capped at 32 KB, and repeat searches within 5 minutes reuse the last result.

Limits live in memory, so they reset on restart and apply per server process.

### Accounts and data (Supabase)

Sign-up, sign-in and every user's workspace (profile, keywords, conversations and their status,
drafts, scheduled posts, notifications, automation toggles) live in Supabase. Each table has
row-level security, so users can only ever reach their own rows. Without the keys below the site
runs in demo mode: the preview works with sample data and nothing is saved.

1. Create a project at [supabase.com](https://supabase.com).
2. In `.env.local` set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (Project Settings → API) and
   `SUPABASE_DB_URL` (Connect → Session pooler).
3. `npm run db:migrate` applies `supabase/migrations/` (or paste them into the SQL editor).
4. Authentication → URL Configuration: set the Site URL to where the app runs (e.g. `http://localhost:5173`).

AI drafts need a signed-in user when accounts are on, capped by `DRAFT_USER_DAILY_LIMIT` per day.

### Production Build

```bash
# Build, then serve the site and API on http://localhost:8787
npm run build
npm start
```

### Deploying to Vercel

Push to `main` and Vercel builds it. On Vercel, `npm run build` also runs `scripts/vercel-output.mjs`,
which writes `.vercel/output`: the site as static files and the whole API (`server/vercel.ts` →
`handleApi`) as one Node function at `/api`. Add the server settings from `.env.example` under
Project Settings → Environment Variables (`TRUST_PROXY` is already on there), and add the site's URL
to Supabase's redirect URLs and to each platform app's callback URLs
(`https://<your-site>/api/connect/<x|reddit>/callback`).

### Tests

```bash
npm test
```

Covers the API's request checks (sign-in, access code, rate limits, AI caps, same-origin), the
production file server (caching, compression, 404s, path safety), the Arena's fight rules (hits,
combos, guard, parry, dodge, stamina, rounds, replaying a seed), connecting accounts, and posting —
token renewal and races, each platform's replies and refusals, the never-twice guarantees, key
rotation, and older databases without the latest migration. No network or keys needed.

---

## 📁 Project Architecture

```
SocialSamurai/
├── public/brand/            # Logo, the Ronin artwork, the six personality Ronins (ronins/)
├── src/
│   ├── components/
│   │   ├── Site/            # The marketing site; ronin/ is the 3D Ronin (three.js, lazy-loaded)
│   │   ├── Auth.tsx         # Sign in, sign up, password reset
│   │   ├── ErrorBoundary.tsx
│   │   └── Battle/          # The Arena game
│   ├── app/                 # The workspace: shell, onboarding, Reply Studio, views/
│   ├── context/AppContext.tsx  # App state, saving to Supabase, calls to the API
│   ├── lib/                 # Supabase client and per-user data access
│   ├── data/mockData.ts     # Sample data for the demo
│   ├── shared/scoring.ts    # Conversation scoring, shared by the browser and the server
│   └── types/
├── server/
│   ├── api.ts               # /api: discover, draft, unlock — and every request check
│   ├── auth.ts              # Verifies the signed-in user's Supabase token
│   ├── security.ts          # Access code, rate limits, daily AI caps, same-origin check
│   ├── static.ts            # Production file serving: caching, compression, 404s
│   ├── discover/            # The collector: sources, polite HTTP client, scoring
│   ├── respond/             # AI reply drafts (Claude)
│   └── index.ts             # Production server (npm start)
├── supabase/migrations/     # Database tables and row-level security
├── tests/                   # npm test
├── scripts/                 # db:migrate, image and font tools
├── docs/                    # The website and 3D Ronin, in detail
└── design/archive/          # Earlier artwork, kept out of the deployed site
```

---

## 📜 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.