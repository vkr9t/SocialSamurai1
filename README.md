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

### Discover: live search sources

`npm run dev` runs the site and the API together (`/api/discover`). Copy `.env.example` to `.env.local` to turn on more sources. Keys stay on the server.

| Source | Keys needed | Notes |
| --- | --- | --- |
| Hacker News | none | Always on (Algolia HN Search API) |
| Reddit | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` | App-only OAuth; Reddit blocks unauthenticated search |
| X | `X_BEARER_TOKEN` | Recent search is a paid X API product |

Code: `server/discover/sources.ts` (search), `server/discover/score.ts` (rule-based scoring and the "why").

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

---

## 📁 Project Architecture

```
SocialSamurai/
├── public/
│   ├── mascot/             # Samurai Mascot transparent state expressions
│   ├── mascot_avatar.jpg   # Samurai avatar artwork
│   ├── favicon.svg         # App favicon
│   └── icons.svg           # Custom SVG glyphs
├── src/
│   ├── assets/             # Brand graphics & assets
│   ├── components/
│   │   ├── Analytics/      # Performance metrics & tactical charts
│   │   ├── Automation/     # Playbook workflow builder & rule engine
│   │   ├── Battle/         # Canvas arcade game & scoreboard
│   │   ├── Calendar/       # Content calendar & scheduling grid
│   │   ├── Common/         # Reusable modals, cards, and empty states
│   │   ├── Composer/       # AI-assisted content composer & reply dialogs
│   │   ├── Connections/    # Social platform OAuth connectors
│   │   ├── Dashboard/      # Main command center & priority feed
│   │   ├── Inbox/          # Unified cross-platform social inbox
│   │   ├── Layout/         # Header, Sidebar, and Mobile navigation
│   │   ├── Mascot/         # Reactive companion component
│   │   ├── Onboarding/     # Interactive onboarding walkthrough
│   │   ├── Opportunities/  # Lead finder, opportunity cards & scanner
│   │   ├── Settings/       # User profile, API keys, notifications & theme
│   │   └── Subscription/   # Tier plans & upgrade workflows
│   ├── context/
│   │   └── AppContext.tsx  # Central state management & sound dispatch
│   ├── data/
│   │   └── mockData.ts     # Curated initial opportunities, posts & metrics
│   ├── utils/
│   │   └── audio.ts        # Synthesized sound effects engine
│   ├── types/
│   │   └── index.ts        # TypeScript data definitions & models
│   ├── App.tsx             # Root component & route switcher
│   ├── App.css             # Main styling & animations
│   ├── index.css           # Global resets & typography tokens
│   └── main.tsx            # Application entry point
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 📜 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.