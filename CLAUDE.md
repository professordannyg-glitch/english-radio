# WAVE — project memory

> A personal internet radio station on Vercel. The owner uploads their own music and audio. The station plays a full 24-hour programmed day, stays "on air" all the time, and sounds the same for every listener at any moment.
>
> **Resume a session with:** "read CLAUDE.md and PROGRESS.md, then continue from the first unchecked item".
> This file is the permanent memory. Read it once and trust it. Do not re-read the repo "to be safe".

---

## 1. Owner context (fixed inputs)

| Item | Value | Consequence |
|---|---|---|
| Music library | **Over 24 hours** | Artist-level spacing rules (see §5.6), not track-level |
| Jingles / ad beds | **10 or more** | Full rotation; no jingle or ad bed repeats within its rotation window |
| Talk / news segments | **10 or more** | News bed at :00 rotates through the pool without close repeats |
| Station timezone | **America/Sao_Paulo** (`STATION_TZ`) | Store UTC, render in this zone |
| Owner | English teacher in Brazil, writes in Portuguese and English | Reply in the language they use; UI copy in English unless asked |
| Plan | Claude Pro (weekly limits) | Session discipline in §8 is mandatory |

---

## 2. Stack (fixed: no substitutions, no additions)

- **Next.js 15** App Router, **TypeScript strict** (`"strict": true`, `noUncheckedIndexedAccess: true`).
- **Tailwind v4** + **shadcn/ui**, re-themed with WAVE tokens. Never default-looking.
- **Framer Motion** for motion, **lucide-react** for icons.
- **Neon Postgres** + **Drizzle ORM** (`drizzle-kit` for migrations).
- **Vercel Blob** for audio files.
- **Auth.js** credentials provider: a single admin, seeded from env (`ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`).
- **music-metadata** to probe duration and ID3 tags.
- **Vitest** for tests. **pnpm** for packages.
- **hls.js**, only for the opt-in `LIVE_HLS_MODE` adapter (it is part of the spec, not an addition).
- **Runtime:** `export const runtime = "nodejs"` on every route or action that touches DB or Blob. **Never edge.**

Anything not listed above needs the owner's explicit approval first.

---

## 3. Folder conventions

All paths below are relative to the repo root, the `wave/` folder.

```
app/
  (listener)/            public station: / (player + today's schedule)
  studio/                admin (auth-gated): library, timeline, templates
  api/
    now/route.ts         GET current station state (server truth for re-sync)
    upload/route.ts      Blob upload handler
    heartbeat/route.ts   analytics heartbeat (P8)
    cron/rollover/route.ts  daily rollover (P8)
  layout.tsx, globals.css
components/
  ui/                    shadcn components (re-themed)
  player/                hero player, mini-player, frequency line
  studio/                library table, timeline builder
lib/
  scheduler.ts           THE ONLY place with scheduling / date math (pure)
  scheduler.test.ts      Vitest tests for it
  db/schema.ts           Drizzle schema
  db/index.ts            Neon + Drizzle client
  auth.ts                Auth.js config
  blob.ts                Blob helpers
  env.ts                 typed, validated env access
  hls/                   LIVE_HLS_MODE adapter (opt-in)
drizzle/                 generated migrations
scripts/seed.ts          admin user, demo template, silent bed
public/                  manifest.webmanifest, icons
```

- Server code reads env only through `lib/env.ts`.
- Components never do date logic. They receive already-computed values (seconds, labels) from `lib/scheduler.ts` or the server.
- Tests sit next to the module they test (`*.test.ts`).

---

## 4. Core problem and why

Vercel is serverless, so there is no Icecast/Shoutcast process to stream from. Instead every listener computes **the same position in the same programmed day** from the clock. The server is the source of truth for the day's segment list. The client only does arithmetic.

---

## 5. Scheduler algorithm (plain English) — `lib/scheduler.ts`

All of this is pure functions: inputs in, values out, no DB, no `Date.now()` inside (the current time is always passed in as `nowUTCms`). Everything is covered by Vitest tests before anything else consumes it (P3).

### 5.1 Day-clock math

- `EPOCH` is a fixed UTC millisecond constant: the start of the station day. It is midnight in `STATION_TZ` on a chosen date, expressed in UTC (for America/Sao_Paulo, UTC−3, that is 03:00 UTC). Brazil has no daylight saving time now, so a station day is always exactly 86 400 s.
- `dayIndex = floor((nowUTCms - EPOCH) / 86_400_000)` → which programmed day we are in.
- `secondsOfDay = ((nowUTCms - EPOCH) % 86_400_000) / 1000` → position within that day (0 ≤ s < 86 400).
- `currentSeg` = the segment where `startSec <= secondsOfDay < endSec`. Segments are sorted and contiguous, so use a binary search.
- `seekOffset = secondsOfDay - currentSeg.startSec` → where to start the audio file.
- `next` = the segment after `currentSeg` (wrapping into the next day's first segment at the end of the day).

### 5.2 The day's segment list

- A day is the list of segments `{ id, kind, assetId, startSec, endSec, durationSec }` where `kind ∈ music | jingle | ad | news | talk | bed`.
- It comes from a **template** (a reusable day) plus optional **today-only overrides** for a given `dayIndex`. Override wins.
- `buildDay(template, overrides, assets)` resolves it into an absolute, contiguous list covering exactly `[0, 86400)`.

### 5.3 Gap healing (never leave a gap)

After `buildDay` resolves assets:
1. **Missing audio** (asset deleted or Blob missing): replace that segment with the **silent station bed** for the same duration.
2. **Duration drift** (real probed duration ≠ planned duration):
   - if the file is **shorter**, fill the remainder with the station bed, *or* shift all later segments earlier, then pad the end of the day with the bed;
   - if the file is **longer**, shift later segments later and trim or drop whatever falls past 86 400 s (the last item is cut cleanly at midnight).
3. **Any hole** between two segments is filled with a bed segment. **Any overlap** is resolved by shifting later.
4. Final invariant, asserted in tests: segment 0 starts at 0, every `endSec` equals the next `startSec`, and the last `endSec` is 86 400.

**As built (P3):** planned starts stay anchored. A short file leaves a hole that is filled with bed (no shifting earlier). A long file pushes later items back (`healed: "shifted"`). Every healed segment carries `healed: "missing" | "gap" | "shifted" | "trimmed"` for the studio timeline. A non-bed segment plays its asset's real duration, while a bed plays its planned length with `loop: true`, and `audioOffsetSec()` wraps the seek point modulo the file length.

The silent station bed is a seeded, looping, very low-level audio asset (P2). It is the healing material, never a placeholder.

### 5.4 Client sync

- First paint: the server renders the true station state (current segment, offset, next) in the RSC payload. No loading flash for the "now" data.
- The client then advances locally with `requestAnimationFrame` (elapsed = `performance.now()` delta).
- It re-syncs with `GET /api/now` **every 30 s** and on **`visibilitychange`** (tab visible again). If drift is over ~1 s, it re-seeks the audio element.
- The server response includes `serverNowUTCms` so the client can measure its clock offset and never trusts the device clock alone.

### 5.5 Seek rules

- `ALLOW_SEEK_FORWARD = false`. A listener can never jump ahead of "live".
- **Backward seeking** into today's already-aired items is allowed as **catch-up**: clicking a past item in today's schedule plays that asset from its start (or a chosen point) as on-demand audio, clearly marked "Catch-up", with a "Back to live" button.
- Catch-up never moves past the live point: when catch-up playback would cross `secondsOfDay`, it snaps back to live.
- The scheduler exposes `canSeek(targetSecOfDay, nowSecOfDay)` → true only if `target <= now`.

### 5.6 Repeat rules (tuned to a library **over 24 h**)

Used by "auto-program the whole day" (P5) and checked by a `validateDay()` helper:
- **Artist spacing:** the same artist does not play twice within **60 minutes**.
- **Weighting:** every track has a `weight` (default 1.0; 0–2). Selection is weighted-random, seeded by `dayIndex`, so the same day always programs the same way. **Low-weight tracks are deprioritised** (picked only when higher-weight candidates are blocked by spacing).
- **Track spacing (safety net):** no track repeats within the same day while unplayed eligible tracks remain.
- **Jingles / ad beds / news (10+ each):** rotate through each pool in shuffled order, with no item repeating until the pool is used up (no back-to-back repeats across the pool boundary).
- If a rule cannot be met (pool too small), relax in this order: track spacing → artist window shrinks to 45 then 30 min → weight preference. Never relax into a gap.

**As built (P3):** relaxation levels are {no repeats, 60 min} → {repeats, 60} → {repeats, 45} → {repeats, 30} → {repeats, 0}. Within each level, tracks with `weight >= 0.5` are picked first, weighted-random; lower-weight tracks are used only if no high-weight track is eligible. `weight 0` is never auto-programmed. Artist spacing is measured start to start, and the artist key is the case-insensitive trimmed name (or the track id if the artist is empty). Each day stands alone: spacing does not carry over midnight. The PRNG is mulberry32, seeded from `dayIndex`.

### 5.7 Clock format for auto-programming

- A **jingle every 4 music tracks**.
- **Ad blocks at :15 and :45** of every hour.
- **News bed at :00** of every hour.
- Fixed points are anchored. Music fills between them: pick tracks that best fit the remaining window. The last fit is closed with the station bed (or a jingle when the remainder fits a jingle).
- **Auto-program must never produce a timeline with red gap blocks.** Its output passes the §5.3 invariant before it is shown.

### 5.8 Timezone

- Store everything in UTC (timestamps) or as `secondsOfDay` (template positions).
- Render in `STATION_TZ` (America/Sao_Paulo) with `Intl.DateTimeFormat`, through a scheduler helper (`formatStationTime(sec)`), never in components.

### 5.9 LIVE_HLS_MODE (opt-in)

- `LIVE_HLS_MODE=false` by default. When it is true, the player uses an hls.js adapter (`lib/hls/`) pointed at `LIVE_HLS_URL` instead of the day-clock file playback.
- It is documented in the README. The day clock stays the default and the tested path.

---

## 6. Naming rules

- Files: `kebab-case.ts(x)`. React components: `PascalCase` exports. Hooks: `useThing`.
- DB tables: `snake_case` plural (`assets`, `templates`, `template_segments`, `day_overrides`, `listen_heartbeats`, `users`). Columns: `snake_case`. TS types: `PascalCase` singular (`Asset`, `Segment`).
- Time units always in the name: `startSec`, `durationSec`, `nowUTCms`. Never a bare `time` or `duration`.
- Env vars: `SCREAMING_SNAKE_CASE`. Every one is listed and commented in `.env.example`.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`), one per phase minimum, e.g. `feat(p3): deterministic scheduler with tests`.

---

## 7. Design brief

- **Mood:** late-night FM meets modern product design.
- **Colors:** base `#0B0D10` charcoal · amber signal accent `#F5A524` · cool secondary `#5B8DEF`. A light theme is derived from the same tokens (P7).
- **Space:** generous negative space.
- **Type:** Geist (or Inter) for UI. One expressive display face for the station name only.
- **Signature element:** a horizontal **frequency line** that reacts to the audio (Web Audio AnalyserNode) and **doubles as segment progress**.
- **Motion:** 200–400 ms, ease-out. Respect `prefers-reduced-motion` (fall back to opacity only, or no motion).
- **Layout:** mobile-first with thumb-reachable controls. On mobile, a sticky mini-player.
- **States:** a skeleton and an empty state on every page. Offline and reconnecting states on the player.
- **Quality bars:** WCAG AA contrast, keyboard shortcuts (space play/pause, L back to live), Lighthouse mobile performance ≥ 90, CLS ≈ 0.
- shadcn components are restyled with these tokens. Nothing ships looking like the shadcn defaults.

---

## 8. Session discipline (Claude Pro: limited usage)

- Prefer **Sonnet**. Make **surgical edits**. Never re-read the whole repo "to be safe". This file plus PROGRESS.md are the context.
- **One phase per turn.** Stop at the end of each phase and wait for the owner's "go".
- Before coding a phase: **state in 5 lines** what will be created.
- If a phase will exceed the remaining session window, **say so first** and propose the smallest shippable slice.
- **P5 is the budget cut line.** If the weekly window looks tight, propose in one sentence a simpler vertical schedule list instead of drag-drop, *before* writing drag-drop code, and let the owner decide.
- At the end of each phase:
  1. run `pnpm build`, `pnpm lint`, `pnpm test`; report only the summary lines, or the last 20 lines of any failure;
  2. never claim a phase is done without seeing the checks pass;
  3. commit with a conventional message;
  4. rewrite **§10 Current state** below and tick the boxes in PROGRESS.md;
  5. run **/compact**, and remind the owner to do the same.
- Each phase ends with the app still building and running.
- **No placeholders, TODOs or fake data on production paths.** Seed or demo data lives only in `scripts/seed.ts`.

---

## 9. Env and delivery

- `.env.example` lists every variable with a comment. Real secrets are never invented or committed.
- Expected variables: `DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `STATION_TZ`, `STATION_EPOCH_UTC_MS`, `ALLOW_SEEK_FORWARD`, `LIVE_HLS_MODE`, `LIVE_HLS_URL`, `CRON_SECRET`.
- The README covers local setup, Neon + Blob provisioning, `vercel link`, env vars, deploy, and LIVE_HLS_MODE.
- `vercel.json` holds the cron entry for `/api/cron/rollover`.

---

## 10. Current state

> Rewrite this section at the end of every phase.

- **Phase:** P5 done (full drag-drop 24 h timeline builder; the owner chose drag-drop at the budget cut line). Build, lint and test (63 tests) green.
- **Next:** P6, the listener player (server-rendered state via the scheduler, rAF + 30 s re-sync, catch-up, Media Session, PWA, autoplay/offline states, LIVE_HLS_MODE adapter). Waiting for the owner's "go".
- **Location:** repo root is `D:\wave\wave` (D: is an external NTFS drive, "Elements"). `D:\wave` also holds the owner's unrelated Review 9 files; leave them alone. It moved here because the old session path broke the Windows 260-char limit.
- **Git:** `master` (create-next-app) → `feat/p1-scaffold` (P1, 6375521) → `feat/p2-database` (P2, 56cdaf1) → `feat/p3-scheduler` (P3, 20f7e04) → `feat/p4-library` (P4, 7c31f99) → `feat/p5-timeline` (P5). Not merged, no remote yet.
- **Versions:** Next 15.5, React 19.1, Tailwind 4.3, TS 5.9 (strict + `noUncheckedIndexedAccess` + `allowImportingTsExtensions`), Vitest 5 (`vitest.config.mts`), ESLint 9, drizzle-orm 0.45 + drizzle-kit 0.31, next-auth 5.0.0-beta.32, @vercel/blob 3, @neondatabase/serverless 1.2. `package.json` has `"type": "module"`.
- **P1 (UI shell):** WAVE tokens in `app/globals.css` (`@theme inline`, `font-display`, `ease-wave`); Geist + **Unbounded** display face; hand-written shadcn (`components.json`, `cn`, re-themed Button); `EmptyState`, static `FrequencyLine`; routes `/` (`app/(listener)`), `/studio`, `/studio/library`, `/studio/timeline` with empty states and a studio skeleton.
- **P2 (data + auth):**
  - `lib/db/schema.ts` (enum `asset_kind`; tables users, assets [weight, is_station_bed, blob_pathname unique], templates [is_default, is_override], template_segments [asset_id ON DELETE SET NULL → healed by scheduler], day_overrides [day_index unique → template], listen_heartbeats). Migration `drizzle/0000_confused_lizard.sql`.
  - `lib/db/index.ts`: lazy `getDb()` (neon-http). `drizzle.config.ts` loads `.env.local` itself.
  - `lib/password.ts`: Node scrypt, format `scrypt:N:r:p:salt:hash` (no `$`, safe in .env).
  - `lib/auth.ts`: Auth.js v5 credentials vs `users` table, JWT sessions, `requireAdmin()`. **Every studio server action / API route must call `requireAdmin()`**; pages are gated in `app/studio/layout.tsx` (Node runtime, no middleware). `/login` page with server action.
  - Scripts (plain Node type stripping, relative `.ts` imports): `pnpm hash-password "…"`, `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:seed` (admin upsert, 60 s silent WAV bed uploaded to Blob at `station/silent-bed.wav`, "Demo day" template = bed looped 0–86400 s, default if none). **Bed segments loop their asset.**
- **P3 (scheduler, `lib/scheduler.ts`, nothing consumes it yet):**
  - Clock: `dayClock(nowUTCms, epoch)`, `dayStartUTCms`, `findSegmentIndex` (binary search), `stationState(clock, day, nextDayFirst, assetDurations)` → current, seekOffsetSec, audioOffsetSec, remainingSec, next.
  - Day: `resolveDaySlots(template, override)` (override replaces the whole day), `buildDay(slots, assetsMap, bed)` (heals, see §5.3), `assertContiguous`.
  - Seek: `canSeek(target, now, allowForward=false)`, `resolvePlayback(day, target, now)` → `{mode:"live"}` or `{mode:"catchup", segment, offsetSec}`.
  - Programming: `autoProgramDay({dayIndex, music, jingles, ads, news, bed})` → `PlannedSlot[]` (news at :00, one ad at :15 and :45, jingle after 4 tracks, windows closed with a jingle or bed); `RotationPool`; `seededRandom`; `validateDay(day)` → violations.
  - Labels: `formatStationTime(dayIndex, sec, epoch, tz)`, `formatStationDate`, `formatDuration`.
  - Types: `AssetInfo`, `PlannedSlot`, `Segment`, `SegmentKind`, `HealReason`. P4–P6 map DB rows to these.
- **P4 (library):**
  - Upload flow: `components/studio/upload-panel.tsx` (client) → `@vercel/blob/client` `upload()` to `audio/<kind>/<slug>` (random suffix, multipart over 20 MB, 200 MB max) using tokens from `app/api/upload/route.ts` (admin only, checks kind/pathname/mime) → server action `registerUpload` in `app/studio/library/actions.ts`: `head()` proves the blob is ours, `probeAudio` (`lib/blob.ts`, music-metadata `parseWebStream`, duration: true) reads duration/title/artist, then inserts. Unreadable or foreign files are deleted from Blob.
  - `/studio/library` page (server): kind filter chips + search (`?kind=&q=`, ilike), totals line (`formatHours`), list of `AssetRow` (client: inline edit via `updateAsset`, two-step delete via `deleteAsset`; station bed locked: title only, no delete). Loading skeleton in `app/studio/library/loading.tsx`.
  - Pure helpers + tests: `lib/library.ts` (`UPLOAD_KINDS`, `KIND_LABELS`, mime list, `blobPathnameFor`, `assetFieldsFromProbe`, `parseAssetPatch`, `parseLibraryQuery`). Upload kinds exclude `bed` (seeded only).
- **P5 (timeline):**
  - `lib/timeline.ts` (pure, tested): `snapSec` (5 s), `placeAsset`, `moveSlot`, `removeSlot`, `findGaps`, `findOverlaps`, `totalGapSec`, `sanitizeSlots` (server-side; kind and length come from the DB, only beds keep the client length, missing assets stay `null`).
  - `app/studio/timeline/page.tsx` (`?t=today|<templateId>|new`; default = default template) → `components/studio/timeline-editor.tsx` (toolbar, target select with an unsaved-changes confirm, auto-program via `autoProgramDay` [news pool = news + talk], Clear, gap/overlap status, zoom 24 h/6 h/1.5 h/20 min, selection panel, save panel, library list) + `timeline-track.tsx` (overview strip that jumps on click, ruler with `hourLabels` from the server, lane with red dashed gap blocks, amber-striped overlaps, blocks moved with pointer events and snapped, HTML5 drop from the library with `ASSET_DRAG_TYPE`, tap-to-place when an item is armed, keys ←/→ 5 s, Shift 60 s, Delete, Esc).
  - `app/studio/timeline/actions.ts`: `saveTemplate` (create/update, rename, make default), `saveTodayOverride` (hidden `is_override` template + `day_overrides` row for today's `dayIndex`, computed server-side), `removeTodayOverride` (deletes the hidden template; cascades). Segments are replaced with `db.batch` (atomic), inserts in chunks of 1000.
  - Scheduler additions: `formatClock(sec)` for template positions, and `formatHours` shows "41 s" under a minute.
- **Verified:** build/lint/test; a throwaway page with sample data (deleted before commit) confirmed in the browser: empty day = one red gap, auto-program → "No gaps", zoom, pointer drag (gap + overlaps appear), Delete key, tap-to-place. Not exercised in the browser: HTML5 drag from the library (synthetic drags don't trigger it) and saving (needs the DB). `POST /api/upload` anonymous → 401; music-metadata reads the generated WAV as 60 s; `/studio` and `/studio/library` → 307 to `/login`; `/login` renders; `hash-password` runs; `db:seed` fails cleanly without env.
- **Not verified yet (needs owner credentials):** `db:migrate`, `db:seed`, a real login, and a real upload/edit/delete against Neon + Blob. A local `.env.local` exists with only a random dev `AUTH_SECRET` + station vars (git-ignored).
- **Known issues:** dev server can't fetch Google Fonts on this PC (TLS inspection: "unable to verify the first certificate"); falls back locally, fine on Vercel (`NODE_OPTIONS=--use-system-ca` may fix it). pnpm on D: can hit transient `copyfile UNKNOWN` errors; rerun the install. Peer warning: vitest wants @types/node ≥22 (we have 20); harmless.
