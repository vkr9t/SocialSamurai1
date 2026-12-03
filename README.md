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

Settings → Connections links the accounts approved replies will be published through.

| Platform | How it connects | Server setup |
| --- | --- | --- |
| X | OAuth 2.0 with PKCE on X's own sign-in page (scopes: read, post, stay signed in) | `X_CLIENT_ID` (+ `X_CLIENT_SECRET`), callback `<site>/api/connect/x/callback` |
| Reddit | OAuth 2.0 on Reddit's sign-in page, permanent grant (identity, submit, read) | `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` of a "web app", redirect `<site>/api/connect/reddit/callback` |
| Bluesky | An app password, checked by signing in | none |

Every connection also needs `CONNECT_ENCRYPTION_KEY`: tokens are encrypted on the server
(AES-256-GCM) before they're stored in the `connections` table (`supabase/migrations/…_connections.sql`),
where row-level security keeps each user to their own rows. The sign-in round trip is protected by a
random `state` and a PKCE verifier carried in a short-lived, encrypted, HttpOnly cookie, so a sign-in
can't be completed for someone else. Disconnecting deletes the row and revokes the token at the
platform. Without accounts configured, the preview simulates connections.

Code: `server/connect/` (`flow.ts` for the steps, `providers.ts` per platform, `crypto.ts`, `store.ts`).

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

### Tests

```bash
npm test
```

Covers the API's request checks (sign-in, access code, rate limits, AI caps, same-origin), the
production file server (caching, compression, 404s, path safety) and the Arena's fight rules (hits,
combos, guard, parry, dodge, stamina, rounds, replaying a seed). No network or keys needed.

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