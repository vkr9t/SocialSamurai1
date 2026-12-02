# SocialSamurai — front end

Two halves, one design system ("Steel & Ink"):

- **Marketing site** — `src/components/Site/`, rendered on the `landing` view.
- **Workspace (interactive preview)** — `src/app/`, lazy-loaded via `src/AppShell.tsx`.

`enterApp()` in `src/context/AppContext.tsx` moves between them (`signup` → onboarding,
`login`/`demo` → workspace, `arena` → Arena). The browser Back button returns to the site.

## Design system

- **Type:** Archivo Expanded for display (`.si-d`, `.si-d-med`), Geist for text, and
  Noto Serif JP 600 for kanji accents — subset to the glyphs used
  (`public/fonts/samurai-jp.woff2`). After adding Japanese text, re-run
  `python3 scripts/subset-jp-font.py`.
- **Color:** near-black page `#050505`, `#1A1A1A` surfaces, white/steel text, Samurai Purple
  `#7628FF` for active states and glow, Deep Purple `#32105F` for depth. Primary
  actions are white; purple is an accent, never a background wash.
- Tokens live in `@theme` in `src/index.css`. Don't introduce colors outside that set.

## Marketing site

The homepage tells one story around the Ronin, in this order:

| # | Section | File |
|---|---|---|
| 1 | **The Ronin**: the realistic artwork in a pinned 3D scene; scrolling sheathes a 3D katana (reverses when you scroll up) | `Hero.tsx`, `ronin/` |
| 2 | **The mission**: "Are you part of the conversation?", words light up, drifting thread fragments | `Discover.tsx` (`Manifesto`) |
| 3 | **The hunt**: live keyword demo with sample conversations | `Discover.tsx` (`Radar`) |
| 4 | **The strategy**: the five signals and their real weights on a holographic panel | `Story.tsx` (`Strategy`) |
| 5 | **The response**: "The AI draws. You decide." | `Command.tsx` (`Approval`) |
| 6 | **The command center**: the real workspace views rendered live (inert, sample data), then the five-step loop | `Story.tsx` (`CommandCenter`) |
| 7 | **Choose your Samurai**: six painted Ronins, one per personality (`public/brand/ronins/`) — the open card shows its Ronin beside the sample reply; then the capability spec sheet and the Arena teaser, a live AI-vs-AI duel from the real game engine with a 60 that counts down as you scroll | `Command.tsx`, `ronin/spirits.ts`, `Battle/ArenaPreview.tsx` |
| 8 | **Pricing** and FAQ | `Command.tsx` |
| 9 | **Back to the Ronin**: "Your next conversation starts here." Hovering or focusing "Enter the Dojo" lifts the katana back out of its scabbard | `Command.tsx` (`FinalCall`) |

`Header.tsx` (fixed header, mobile menu), `content.ts` (copy, prices, sample data) and `kit.tsx`
(wrapper, logo, section opener, tags) are shared.

### The 3D Ronin (`src/components/Site/ronin/`)

| File | Role |
|---|---|
| `timeline.ts` | The sequence as pure functions of progress: stages, body poses, camera shots, light. Deterministic, so scrolling back reverses it exactly. |
| `actor.ts` | The interface both Ronins implement. |
| `artRonin.ts` | Today's Ronin: the artwork on a gently curved plane in 3D space, floating slowly, with purple fire from his eyes and a 3D katana. Art landmarks (eyes, drawn blade, hip sword) are in `ART_POINTS`, measured from the image. |
| `eyeFire.ts` | The eye fire: a hot core on each slit, three flame tongues fanning from the outer corner (noise shader: licking edges, torn tips), a soft glow under them, and embers that float away. All GPU-animated. |
| `spirits.ts` | Each personality's glow colour, used for its card. |
| `swordPath.ts` | The katana's motion as pure math: a spline swing to a calm turn with the tip lined up, then a straight slide into the scabbard; monotone-cubic timing so it never jerks. The scene also smooths scroll input with a critically damped spring. |
| `katana.ts` | The 3D katana and saya: curved blade, purple energy shader, guard, wrapped handle. |
| `glb.ts` | Plays an artist's rigged GLB instead, if one is ever added, by scrubbing its `Hold`/`Sheath`/`Rest` clips. Spec: `docs/RONIN_MODEL.md`. |
| `scene.ts` | Renderer, lights, environment, particles, brand crescent, camera, adaptive render loop. Loaded on demand. |
| `capability.ts` | Picks a tier: `high`, `lite` (phones/tablets/modest laptops) or `static` (2D art). Force with `?ronin=high\|lite\|static`. |
| `RoninCanvas.tsx` | React wrapper: lazy-loads three.js, renders only while on screen, disposes on unmount, falls back to the art. |

**The hero is the artwork in 3D.** The realistic Ronin art is rendered in a three.js scene with a
real 3D katana; the camera, particles and sword give it depth. If `ART.roninModel` is set to a rigged
GLB, that character replaces the artwork. If anything fails to load, the plain artwork shows.

Performance rules for the 3D scene: three.js is a separate chunk loaded after first paint; nothing
renders while the canvas is off screen; `lite` uses no antialiasing, ≤1.25× resolution and fewer
particles; resolution drops automatically if frames run slow; `prefers-reduced-motion` gets one
still frame and no pinned scroll; Save-Data, no WebGL2 or very low memory get the artwork.

## Workspace

| File | What it is |
|---|---|
| `app/Shell.tsx` | Sidebar, top bar, mobile drawer, notifications, toasts, `Dialog`, pricing dialog |
| `app/ui.tsx` | Card, Btn, Tag, PageHeader, ScoreDial, Toggle, Empty, Field, platform glyphs |
| `app/ReplyStudio.tsx` | Draft editor: tone switch, regenerate, save, approve |
| `app/Onboarding.tsx` | Three steps — personality, brand, keywords |
| `app/views/Overview.tsx` | Greeting, connection notice, counts, top opportunities, upcoming |
| `app/views/Opportunities.tsx` | Ranked list, signal breakdown, why-it-was-picked, save/dismiss |
| `app/views/Drafts.tsx` | Awaiting approval / approved |
| `app/views/Create.tsx` | Idea → post options → schedule or save |
| `app/views/Inbox.tsx` | Mentions and replies with a suggested response |
| `app/views/Calendar.tsx` | Week view plus unscheduled drafts |
| `app/views/Analytics.tsx` | Honest empty state; sample charts behind a toggle |
| `app/views/Arena.tsx` | Lobby (opponents, controls, tips, best score) → `ArenaFight` → results (stats, credits) |
| `app/views/Setup.tsx` | Connections, Automations, Settings |

State is in `AppContext`; sample content is in `src/data/mockData.ts`. Nothing persists
between reloads — the preview is deliberately stateless.

## The Arena (`src/components/Battle/`)

A 60-second fight against three opponents: Spam Bot, Slop Titan, Bot Shogun.

| File | Role |
|---|---|
| `engine/moves.ts` | Frame data for every attack (wind-up, active, recovery, damage, reach, hitstop) and each fighter's stats and AI temperament. |
| `engine/sim.ts` | The rules as a pure 60 Hz step function: movement, the three-hit slash string, guard and parry (raise the guard just before a blow), dodges with invulnerable frames, stamina, Focus and the Moonlit Draw, knockdowns, the AI (which plays through the same input a person does), rounds and scoring. Deterministic per seed, so it is unit-tested (`tests/arena.test.ts`). |
| `engine/pose.ts` | Key poses for every state and attack; inverse kinematics places knees and elbows so feet stay planted and both hands stay on the hilt. |
| `engine/render.ts` | Canvas 2D: a moonlit courtyard in parallax layers, rim-lit fighters with tapered limbs and armour, cloth physics (scarf, cape), arc-shaped blade trails, reflections on wet stone, sparks, glints that warn of a blow, a red glow on unblockable attacks, and a camera that follows, zooms and shakes. |
| `ArenaFight.tsx` | The game screen: fixed-step loop with slow motion on knockouts, HUD (health with delayed damage, stamina, Focus, kunai, timer, rounds), round cards, pause (Esc, or leaving the tab), sound, full screen, touch controls. |
| `ArenaPreview.tsx` | The homepage teaser: the same engine with the AI on both sides, running only while visible. |

Motion on the site (`Site/kit.tsx`, `Site/motion.ts`): section headings brush and rise in as they
scroll into view, content reveals once, cards follow the pointer with a soft light and slight tilt,
the main buttons lean toward the pointer, and the header shows reading progress. All of it respects
`prefers-reduced-motion`.

## Honesty rules

These apply to both halves and are enforced by the QA suite:

1. No invented statistics, users, testimonials or partnerships.
2. Nothing is described as live unless it is. Connections show "Not connected" until
   simulated, and then read "Connected · simulated".
3. Analytics opens empty; sample charts only appear behind the toggle and stay labelled.
4. Approving a reply never publishes. Automations can never publish — that toggle is
   locked on and disabled.
5. Pricing is always marked proposed, and always shows both $19/month and $140/year.

## Assets

**Image pipeline.** The art was painted at ~530 px. `scripts/upscale-ronin.py` reconstructs it ×4
with Real-ESRGAN (ONNX, runs on CPU) into the 2120 px master `public/brand/samurai-hq.webp`. Re-run it if the artwork changes.

**Personality portraits.** `public/brand/ronins/<key>.webp` (1254 px), `<key>-640.webp` and
`<key>-192.webp` (a face crop for the small avatars in onboarding, Settings and on phones).

The hero's 3D scene uses the artwork below (`ART_POINTS` in `ronin/artRonin.ts` marks where his hand,
blade and hip sword are, so re-measure them if the art changes). An optional fully rigged model can
go in `public/models/ronin.glb` (see `docs/RONIN_MODEL.md`). `public/brand/samurai.webp` and `samurai-640.webp` come from the
brand-guidelines artwork, upscaled 2× from a 530px crop, and are the static fallback. Replacing them with a high-resolution export
needs no code changes. `samurai-helm.webp` is the avatar crop; `logo.*` and `mark.*`
are the approved logo with transparency restored.

## Open items

- Privacy policy and terms pages (the footer says they're coming).
- Footer social links.
- A demo video — "Watch the demo" currently opens the preview.
- Optional: a fully rigged Ronin GLB (`docs/RONIN_MODEL.md`) so his whole body moves, not just the sword.
- Real X and Reddit OAuth, replacing the simulated connection.
