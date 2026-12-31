# Professor Denny English Radio — project memory

> A free 24-hour internet radio, **100% in English**, for English learners worldwide, from beginner to advanced. It runs on Vercel, plays a fully programmed day, is always "on air", and sounds **identical for every listener at any moment**.
>
> **Resume a session with:** "read CLAUDE.md and PROGRESS.md, then continue from the first unchecked item".
> This file is the permanent memory. Read it once and trust it. Do not re-read the repo "to be safe".

---

## 1. Mission and owner

| Item | Value |
|---|---|
| Station name | **Professor Denny English Radio** |
| Owner | Professor Denny, an English teacher in Brazil (writes in Portuguese and English; reply in the language used) |
| Audience | English learners from all over the world, basic to advanced |
| Home page one-liner | "Free English radio for learners everywhere: beginner to advanced, 24 hours a day." |
| Content | The owner's own lesson audios and teacher-made segments only (see §7) |
| Promotion | Donations (PayPal + PIX card) and **paid lesson scripts, US$1.99 / R$9,90 each or 5 for US$5 / R$24,90** (§15), both approved by the owner on **Vercel Pro** (19 Dec 2026). Still no ads and no falaemcena.com links unless the owner asks. |
| Station timezone | America/Sao_Paulo (`STATION_TZ`). Store UTC, render in this zone. The listener page shows the next 24 hours in each listener's own zone. |
| Budget | **Free tiers only** (see §8). Claude Pro with strict limits (see §12). |

---

## 2. Stack (fixed: no substitutions, no additions without the owner's OK)

- **Next.js 15** App Router, **TypeScript strict** (`strict`, `noUncheckedIndexedAccess`, `allowImportingTsExtensions`).
- **Tailwind v4** + **shadcn/ui**, re-themed. **Framer Motion**, **lucide-react**.
- **Turso (libSQL/SQLite, free plan)** + **Drizzle ORM** (`drizzle-kit`, `@libsql/client`). Replaced Neon on 25 Dec 2026 (§26).
- **Vercel Blob** for audio (owner decision 19 Dec 2026). Free transfer is tiny (§8); Cloudflare R2 is the escape plan if it runs out.
- **Auth.js** credentials, single admin seeded from env. **music-metadata** for duration/ID3. **Vitest**. **pnpm**.
- **Runtime:** `export const runtime = "nodejs"` wherever DB or Blob is touched. **Never edge.**

---

## 3. Folder conventions

All paths are relative to the repo root (`D:\wave\wave`).

```
app/
  (listener)/            public station: / (player + today's schedule)
  studio/                admin (auth-gated): library, timeline
  api/now/route.ts       time sync + schedule version (reads the cache only; see §4)
  api/schedule/route.ts  the whole day for the player (CDN-cached when ?v= matches)
  api/upload/route.ts    Blob client-upload tokens (admin only)
  api/transcript/route.ts live window of a lesson's transcript, only while it airs (§18.4)
  studio/transcripts/    import a week's script PDFs, preview, approve sync, edit (§18, §21)
  studio/weeks/          the four weeks: Ready / Not Ready, manual start, sync preview (§19)
components/ ui/ player/ studio/
lib/
  scheduler.ts (+ test)  THE ONLY place with scheduling / date math (pure)
  timeline.ts (+ test)   pure timeline-builder helpers
  library.ts (+ test)    pure library helpers
  transcript.ts (+ test) pure transcript helpers: parse, timing estimate, clock sync, language modes (§18)
  weeks.ts (+ test)      pure 4-week rules: rotation, Monday advance, readiness (§19); week-state.ts stores them
  transcript-store.ts    saves prepared scripts and proves their sync (deploy + Studio)
  transcripts.ts         cached transcript reads (tag "transcripts")
  share.ts (+ test)      plain social share links (§18)
  transcript-import.ts (+ test) bulk script import: title matching, script text (§18.11)
  pdf-text.ts, script-split.ts, week-import.ts  PDF → lessons → report (§21, pure; tests in week-import.test.ts)
  script-translate.ts, translation-memory.ts    free Portuguese (§21)
  voice-align.ts, voice-id.ts, voice-id-model.ts  line starts from the audio (§21, pure, browser worker)
  sync-approval.ts, preview-lesson.ts           offset, line corrections, approval (§21)
  display-title.ts (+ test) clean titles for listeners, display only (§23)
  specials.ts (+ test)   special days by date (Christmas 2026), pure (§22)
  backup-station.ts      the day from data/backup/library.json while the database refuses requests (§25)
  db/client.ts, db-usage.ts, last-good.ts, rebuild-library.ts, old-database.ts, backup-refresh.ts  Turso, limits, saved copies, the move (§26)
  station.ts             cached day schedule (unstable_cache, tag "schedule")
  db/schema.ts, db/index.ts, auth.ts, blob.ts, env.ts, password.ts, audio/silent-wav.ts
drizzle-turso/           migrations (Turso); drizzle/ = the old Neon ones
scripts/seed.ts, hash-password.ts, setup-secrets.ts, deploy-setup.ts, prompt.ts, import-transcripts.ts
data/transcripts/         one JSON per level + weekday of lesson scripts (EN + PT), imported on deploy (§18.11)
```

- Server code reads env only through `lib/env.ts`. Components never do date logic. Tests sit next to their module.

---

## 4. Core problem and the free-tier rule for listener traffic

Vercel is serverless, so there is no Icecast. Every listener computes **the same position in the same programmed day** from the clock; the server only provides the day's segment list.

**Listener traffic must never hit the database directly** (Turso since 25 Dec 2026, §26). The day's segment list is built once and **cached** (Next.js data cache / CDN with long `s-maxage`, revalidated by tag when the admin saves, and at day rollover). `/api/now` and the home page read the cache, so the database wakes a few times per day, not once per listener. This is what keeps Neon inside 100 CU-hours (§8).

---

## 5. Scheduler (plain English) — `lib/scheduler.ts`

Pure functions: inputs in, values out, no DB, no `Date.now()` inside.

### 5.1 Day clock (unchanged, correct, stays)
- `dayIndex = floor((nowUTCms - EPOCH) / 86_400_000)`; `secondsOfDay` = the remainder in seconds (always 0 ≤ s < 86 400).
- `EPOCH` = midnight in `STATION_TZ` as UTC ms (`STATION_EPOCH_UTC_MS`). Brazil has no DST, so a station day is always 86 400 s.
- Current segment by binary search; `seekOffset = secondsOfDay - startSec`; `next` wraps into tomorrow's first segment.

### 5.2 Building a day and gap healing (unchanged)
- A template (reusable day) or a **today-only override** (replaces the whole day) → `buildDay(slots, assets, bed)` → contiguous segments covering exactly [0, 86 400).
- Missing audio → silent station bed. A short file leaves a hole → bed. A long file pushes later items back (`healed: "shifted"`). Past midnight → trimmed/dropped. End of day padded with bed. Invariant asserted in tests.
- Beds loop their file (`loop: true`, `audioOffsetSec()` wraps).

### 5.3 Client sync and seek rules (unchanged)
- Server renders the true state on first paint; a 250 ms tick follows the clock (rAF draws the line); re-syncs `/api/now` every 15 s while visible (so a saved day reaches listeners within seconds; `/api/now` reads the cache only) and on `visibilitychange`, correcting device-clock offset by half the round trip; audio drifting > 1.5 s is re-seeked. A new `version` or a new day fetches `/api/schedule`.
- `ALLOW_SEEK_FORWARD=false`. Catch-up into today's aired items is allowed; reaching live snaps back to live.

### 5.4 Programming blocks by level (NEW: replaces the music rotation)

Four learning levels, each a block of one full hour, **cycling every 4 hours**. Each level therefore airs 6 times a day, so a learner in any time zone meets every level within 4 hours.

| Hour (station time) | Level | Content |
|---|---|---|
| 00, 04, 08, 12, 16, 20 | **Beginner** | greetings, numbers, basic phrases, Listen and Repeat with long pauses |
| 01, 05, 09, 13, 17, 21 | **Elementary** | daily routines, food, family, simple dialogues |
| 02, 06, 10, 14, 18, 22 | **Intermediate** | conversations, phrasal verbs, pronunciation tips |
| 03, 07, 11, 15, 19, 23 | **Advanced** | news-style segments, idioms, exam phrases (TOEFL/IELTS style), storytelling |

**Hour clock (every hour):**
- **:00 and :30** live time announcement (§20), then at :00:
- station ID jingle "Professor Denny English Radio" (rotates through the station-ID pool).
- **right after** "Phrase of the Hour" (rotates through ONE pool in every hour; phrases have no level, owner rule 19 Dec 2026).
- **lesson segments** of the hour's level fill the rest of the hour.
- Windows close exactly on the anchors with a short transition (station ID/sting if one fits, else the silent bed). **Auto-program never produces gaps.**

**Repeat rules:** shuffle-bag rotation per pool. Fillers carry across days (§14); lessons follow the 12-hour cycle per level+weekday, repeated once (§17, permanent invariant). Lessons are booked per weekday: §16.

**Data model (built in L2, migration `0001_learning_levels`):** asset kinds are `lesson | station_id | phrase | promo | bed` (plus optional `music_bed` for royalty-free beds), and assets have a `level` column (`beginner | elementary | intermediate | advanced | null`; only lessons and phrases keep one). The migration maps old kinds: `music`/`talk`/`news` → `lesson`, `jingle` → `station_id`, `ad` → `promo`.

### 5.5 Levels and auto-program in code (as built, L1–L2)
`LEVELS`, `LEVEL_LABELS`, `levelAt(secondsOfDay)` (hour % 4), `nextLevelStartSec`, `upcomingHours(clock, epoch, n)` (absolute instants), `formatLocalTime(utcMs, zone?)` for the listener's own zone.
`autoProgramDayWithState({ dayIndex, lessons, stationIds, phrases, musicBeds?, bed, rotation?, keep?, fromSec? })` → `{ slots, rotation }` (`autoProgramDay` returns only the slots): per hour station ID at :00 → Phrase of the Hour (one level-free pool) → lessons of that level until the next hour; a level with no lessons keeps the station ID and phrase, then the silent bed to the end of the hour (see §13). `promo` exists only as a legacy kind for old "ad" rows and is never aired or offered on upload. Lessons of the hour's level only (never untagged, never another level); weight 0 never (any other weight = in the rotation). Lessons longer than `lessonCapacitySec` (an hour minus the longest station ID and phrase) are left out so every cycle can finish. Each hour closes with a station ID, then a music bed if uploaded, else alternating station IDs / phrases while any unplayed one fits; only a remainder shorter than one filler is silent. `isLoopingKind` = bed or music_bed (both loop and can be any length). `validateDay(day, assets?)` checks contiguity, back-to-back repeats and (with assets) strict level matching. Never the same lesson twice in a row, even when a level's pool is used up.

### 5.6 Time labels
Render in `STATION_TZ` via scheduler helpers (`formatStationTime`, `formatStationDate`, `formatClock`, `formatDuration`, `formatHours`), never in components.

---

## 6. Naming rules
- Files `kebab-case.ts(x)`; components `PascalCase`; hooks `useThing`.
- DB tables `snake_case` plural; TS types `PascalCase` singular.
- Time units in names: `startSec`, `durationSec`, `nowUTCms`.
- Env vars `SCREAMING_SNAKE_CASE`, all listed and commented in `.env.example`.
- Conventional Commits, one per phase minimum.
- User-facing station name is always the full "Professor Denny English Radio" (short form for tight spaces: "Prof. Denny Radio").

---

## 7. Copyright rule (read before uploading or programming anything)

> **Only audio the owner has the right to broadcast.** That means the owner's own lesson recordings, teacher-made segments, and royalty-free beds the owner uploads with a licence that allows streaming/broadcast. **No commercial or copyrighted music, ever**, not even short clips, intros or "background" songs. Royalty-free does not always mean "free to broadcast": keep each bed's licence (file or link) and note its source. Copyrighted audio can get the station taken down by the host (Vercel's terms allow removal) and can bring legal claims. Claude never adds, fetches or suggests third-party audio.

---

## 8. Free-tier reality (checked 18 Dec 2026; limits change, recheck before launch)

| Service (free plan) | Monthly allowance | What happens when exceeded | Source |
|---|---|---|---|
| **Vercel Hobby** | 100 GB Fast Data Transfer · 1,000,000 function invocations · 4 h Active CPU · 10 GB Fast Origin Transfer | Project can be **paused**; you wait **30 days**, and it does not resume by itself | [Hobby plan](https://vercel.com/docs/plans/hobby), [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) |
| **Vercel Blob (Hobby)** | 1 GB storage · **10 GB data transfer** · 10,000 simple ops · 2,000 advanced ops | Blob access **blocked for 30 days** (the audio stops) | [Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing) |
| **Turso Free** (the database since 25 Dec 2026, §26) | 5 GB · 500 M rows read · 10 M rows written | Requests are refused until the next month; the radio plays on from its saved copies | [Turso pricing](https://turso.tech/pricing) |
| *Before:* **Neon Free** | 100 CU-hours compute per project · 1 GB storage · 5 GB egress | Compute **suspended until next month**; writes fail over 1 GB | [Neon free-plan FAQ](https://neon.com/faqs/free-plan-limits-and-quotas) |
| *Escape:* **Cloudflare R2** | 10 GB storage · 1 M Class A · 10 M Class B ops · **egress free** | Pay-as-you-go beyond (~$0.015/GB-month) | [R2 pricing](https://developers.cloudflare.com/r2/pricing/) |

**Vercel Hobby is for personal, non-commercial use** ([Terms](https://vercel.com/legal/terms), [Plans](https://vercel.com/docs/plans)). **Update 19 Dec 2026:** the owner is now on **Vercel Pro** and approved a donation card (PayPal + PIX). Pro has higher limits than the Hobby figures in the table above; check Vercel → Usage for the real numbers.

**What breaks first as listeners grow** (audio at 48 kbps mono ≈ **21.6 MB per listener-hour**):
1. **Blob data transfer (10 GB).** About 460 listener-hours a month, **less than one listener 24/7**. Breaks first, and the station goes silent for 30 days. *Escape:* serve audio from **Cloudflare R2** (free egress; 10 GB holds ~460 h of audio at 48 kbps). Cost: a free Cloudflare account and one storage swap (an owner-approved stack change).
2. **Blob simple operations (10,000)** if every uncached audio read counts as one. *Escape:* same as 1 (R2 has 10 M free reads), plus long browser cache headers.
3. **Neon compute (100 CU-hours)** if listener requests touch the DB (a 24/7 awake 0.25 CU compute ≈ 182 CU-h). *Escape:* the §4 cache rule (DB wakes only on admin saves and daily rollover). Already part of the plan.
4. **Vercel function invocations (1 M).** Re-syncing every 30 s ≈ 120 calls per listener-hour → ~8,300 listener-hours a month. *Escape:* make the schedule a CDN-cached JSON (cache hits are not function invocations), re-sync every 60 s, and pause sync while the tab is hidden.
5. **Vercel Fast Data Transfer (100 GB)** only matters if audio is proxied through Vercel. *Rule:* never proxy audio; the browser fetches it from storage directly.

### Audio format rules (save bandwidth)
- Speech: **MP3 mono, 48 kbps, 44.1 kHz** (32 kbps acceptable for Listen-and-Repeat pauses). Royalty-free beds: mono 64 kbps.
- Normalise loudness (about −16 LUFS) so segments match; trim long silences except intentional repeat pauses.
- The studio warns after upload when a file is stereo or above 64 kbps. Uploads are served with a one-year browser cache (unique names), so returning listeners don't re-download.

---

## 9. Design brief and branding
- **Name everywhere:** "Professor Denny English Radio" (replaces "WAVE" in UI, metadata, manifest, README).
- **Home page one-liner (English):** who it is for: English learners, beginner to advanced, 24 hours.
- **Look (redesign 19 Dec 2026):** deep navy gradient `#050B1A → #0A1A3A`, glowing cyan `#22D3EE` accents and primary buttons, amber `#F5A524` for live elements (LIVE pill, play buttons), red `#EF4444` ON AIR badge with pulsing dot, glass cards (`glass` utility in `globals.css`), level colours A1 emerald / A2 cyan / B1–B2 violet / C1–C2 rose / Business amber (`lib/level-style.ts`). Hero: ON AIR badge + globe-and-mic motif with waveform bars (`components/listener/hero-visual.tsx`), tagline "Free English Radio — 24/7 — Beginner to Advanced". Player: glass Now Playing card, Next up preview, sticky mini-player when the card scrolls away (IntersectionObserver, design only). Keep: the frequency line (cyan, reacts to audio, doubles as progress), Geist UI + one expressive display face for the station name, 200–400 ms ease-out motion, `prefers-reduced-motion`, mobile-first thumb-reachable controls, skeletons + empty states, WCAG AA.
- **Next 24 hours** (27 Dec 2026): closed by default with 4 hours, "See full 24 hours" / "Show less" (`today-list.tsx`).
- The player shows the **current level** (Beginner/Elementary/Intermediate/Advanced) and when the next level starts.

---

## 10. Env and delivery
- `.env.example` lists every variable with a comment; never invent or commit secrets.
- Variables: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (§26), `DATABASE_URL` (old Neon, only until it is copied), `BLOB_READ_WRITE_TOKEN`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `STATION_TZ`, `STATION_EPOCH_UTC_MS`, `ALLOW_SEEK_FORWARD`. (Cron is cut; HLS mode is postponed and not in `.env.example`.)
- README: local setup, Neon + Blob provisioning, `vercel link`, env vars, deploy, free-tier notes.
- Lighthouse mobile performance ≥ 90, no layout shift.

---

## 11. Session discipline (Claude Pro: strict limits)
- Prefer **Sonnet**. Surgical edits. Never re-read the repo "to be safe".
- One phase per turn; state in 5 lines what will be created; stop and wait for "go".
- If a phase will exceed the session window, say so first and offer the smallest shippable slice.
- **Listener-facing work first; admin-only polish waits** (see the cut list in PROGRESS.md).
- End of each phase: `pnpm build`, `pnpm lint`, `pnpm test` (summary lines only, or the last 20 lines of a failure) → commit (conventional) → rewrite §12 → tick PROGRESS → `/compact` and remind the owner.
- No placeholders, TODOs or fake data on production paths. Never claim done without seeing the checks pass.

---

## 13. PERMANENT INVARIANTS: strict level matching and fresh schedules (owner rule, 19 Dec 2026)

> Added after a bug where the Beginner hour aired Elementary lessons and a retag + re-save kept airing the old day. **No future change may break these.** The tests named below must stay green; changing them to make a feature pass is not allowed.

1. **Strict level matching.** A `lesson` airs ONLY inside one hour whose level (`levelAt`) equals its `level`, and must not run past that hour's end. **No fallback, ever**: not to another level, not to untagged audio. **Only lessons (and quotes, §24) have a level** (owner rule, 19 Dec 2026): station IDs, Phrases of the Hour, music beds and the station bed are level-free and play in **every** hour at their fixed places: station ID at :00, Phrase of the Hour right after, a station ID or bed closing the hour. Migration `0002_levels_only_for_lessons` cleared old levels from non-lessons; the Library hides the level picker for them. Single source of truth: `levelFits()` in `lib/scheduler.ts`. It is enforced in every layer:
   - **Auto-program** (`autoProgramDay`): lessons from per-level pools only. A level with no lessons → station ID + Phrase of the Hour at their times, then ONE silent station-bed slot to the end of the hour (the whole hour is the bed if there are no IDs or phrases either).
   - **Airing** (`buildDay`, used by `lib/station.ts` for the listener page, `/api/now` and `/api/schedule`): a slot that fails `levelFits` airs the silent bed (`healed: "level"`), so a stale or hand-edited saved day can never air the wrong level. Segments carry `level` so the public schedule shows it.
   - **Saving** templates and today-only overrides (`sanitizeSlots` → `findLevelErrors` in `lib/timeline.ts`): refused with a clear message.
   - **Studio Timeline**: wrong-level slots are red, a red banner lists them with "Remove wrong-level items" / "Auto-program again", and Save is disabled until fixed.
   - **Library**: lessons must have a level (upload and edit refuse "no level"); each row shows a level chip, untagged rows say "No level · never airs", and changing the kind/level of scheduled audio asks for confirmation first.
2. **No stale schedules.** Editing an asset (level/kind) or deleting one runs `purgeLevelMismatches()` (`lib/level-guard.ts`), which deletes every saved segment, in all templates and overrides, that no longer matches; that time airs the bed until Auto-program is re-run. Every Library change (upload, edit, delete) and every Timeline save calls `revalidateTag("schedule")`. A save replaces ALL of a template's segments in one atomic batch (delete all, then insert): zero leftovers.
3. **Immediate reflection.** The schedule `version` is a hash of the airing day, so any change yields a new version; players poll `/api/now` every 15 s and refetch the day when the version changes. Unversioned `/api/schedule` is `no-store`. The cache key includes the deployment id (`VERCEL_DEPLOYMENT_ID`, else the commit SHA), because Vercel's data cache outlives deployments: every deploy rebuilds the day with its own rules (verified 19 Dec 2026, when a deploy kept serving the previous deploy's cached day). A today-only override airs instead of the default template; the Timeline warns about it and offers "Air the default template now".
4. **Tests that guard this** (`lib/scheduler.test.ts`, block "STRICT LEVEL MATCHING"): (a) every hour contains only matching-level assets, (b) retagging removes an asset from wrong-level hours (stale day airs the bed; re-programming places it only in its new level), (c) a level with no lessons gets no other level's lessons, only the hour clock then the silent bed; level-free kinds play in every hour at their fixed places; plus buildDay's wrong-hour/untagged/spill cases. `lib/timeline.test.ts` covers the save refusal; `lib/library.test.ts` covers "level required".

---

## 14. PERMANENT INVARIANT: shuffle-bag rotation across days (owner rule, 19 Dec 2026)

1. **Every pool is a shuffle bag:** each level's lessons (`lesson:beginner` … `lesson:advanced`), station IDs, Phrases of the Hour and music beds. Every item plays **once before any item repeats**; then a new cycle starts. A cycle starts only after the whole pool aired, never early (if unplayed items exist but none fits the time left, nothing from a new cycle is taken). Never the same item twice in a row. Code: `ShuffleBag`, `cycleOrder`, `autoProgramDayWithState` in `lib/scheduler.ts` (pure).
2. **Deterministic, identical for every listener:** a cycle's order is a seeded shuffle of (pool key, cycle number) (`cycleOrder`), never `Math.random()` or the time. Each cycle has a different order.
3. **Across midnight (fillers only since §17):** the rotation state (`RotationState`: per pool `{ cycle, played }`) at the end of a day starts the next day; a cycle is never restarted at midnight. Days nobody requested still advance it (`advanceRotation`, up to 60 days).
4. **Daily auto days** (`lib/auto-days.ts`, table `station_days`): with `station_settings.auto_daily` on (default), each day is programmed once (`ensureAutoDay`), stored as a hidden template plus its end-of-day rotation, and served to everyone. Priority on air: today-only override → auto day → default template. Turning auto mode on mid-day keeps what airs until the top of the next hour. **Days are programmed in order** (`ensureAutoDay(N)` first ensures N−1 when N is in the future), because the player requests today and tomorrow together; a tomorrow programmed before today was stored started fresh cycles (seen live 19 Dec 2026, fixed by migration `0004`). The Timeline shows an ON/OFF card ("Repeat the default template instead").
5. **Library changes** (`replanAutoDays`, called on upload, edit, delete): future auto days are dropped and re-programmed; today is re-planned from the next hour, keeping what aired and the current hour. New items join the current cycle's unplayed set (they air soon); deleted items drop out of the cycle and their old slots heal to the bed.
6. **Still strict levels (§13):** an hour plays only its own level. Hour ends are filled with station ID / phrase / music bed, never another level's lesson; silence only for a remainder shorter than one filler.
7. **Tests** (`lib/scheduler.test.ts`, "SHUFFLE-BAG ROTATION" and "ShuffleBag"): no lesson repeats within a cycle for any level across 5 chained days; a new cycle starts only after the full pool aired (first repeat exactly at pool size, new order); IDs and phrases follow the same bag; a new upload enters the unplayed pool and airs before any repeat; re-planning keeps the past; a deleted lesson leaves cleanly; hour ends never go to another level or long silence; `advanceRotation` equals chaining days; seeded order is input-order independent.

---

## 16. PERMANENT INVARIANT: weekdays per level (owner rule, 20 Dec 2026)

> **Items 2–3 are replaced by §17** (one pool per level+weekday, all-7-day lessons included, fresh every day). The rest stands.

> Sits on top of §13 and §14; it never relaxes them. The tests named below must stay green.

1. **Each lesson has days:** `assets.days` (migration `0006_lesson_days`), a bitmask Monday = 1 … Sunday = 64, **127 = Every day** (the default, so every lesson that existed before keeps playing daily). Station IDs, Phrases of the Hour and beds have days too since §19 (default: every day). Helpers in `lib/scheduler.ts`: `WEEKDAYS`, `weekdayOf(dayIndex, epoch)` (taken at midday), `dayFits`, `daysLabel`, `lessonsForDay`.
2. **Separate pools per level + weekday:** `lesson:<level>:<mon…sun>` holds the lessons booked for that weekday (not Every day); `lesson:<level>` stays the Every day pool (same key as before, so its rotation continued). Every pool is a §14 shuffle bag, deterministic and carried across weeks (a weekday pool's state waits untouched until its next weekday).
3. **Order inside an hour of level L on weekday W:** W's pool first until its current cycle has aired (a finished cycle starts fresh at the start of the next W, so each lesson airs once per cycle, never early) → then L's Every day lessons → only if L has no Every day lessons, W's pool starts a new cycle → else the hour-clock fillers (station ID / phrase / music bed, §14.6). **Never another level, never a lesson on a weekday it isn't booked for.**
4. **Airing guard:** `buildDay(…, weekday)` (from `lib/station.ts`) airs the bed (`healed: "day"`) for a lesson booked for other weekdays, even in a hand-made template. `validateDay(day, assets, weekday)` reports it. Timeline "Auto-program" for a reusable template uses Every day lessons only (templates repeat on any weekday); "Today only" also uses today's weekday lessons.
5. **No clicks needed:** uploads and edits save the days and call `replanAutoDays` like before (§14.5): the lesson joins its level+weekday rotation by itself. "Auto-program every day" stays ON.
6. **Studio:** Library upload panel and edit form have an "Airs on" picker (`components/studio/day-picker.tsx`: Mon–Sun only). **No "Every day" button (owner request, 20 Dec 2026):** a lesson must have at least one day picked; uploads start with none picked and the drop zone stays locked until a day is chosen; `parseDays` refuses a missing/0 mask for lessons (server side too). A lesson for the whole week has all 7 ticked (mask 127, shown "All 7 days"); internally those still form the level's all-week pool (`lesson:<level>`) that follows a day's own lessons. Each lesson row shows its days. **Removing and adding per day (owner request, 20 Dec 2026):** in a day view the lesson row's button is "Remove from <day>" (`removeFromDay`: clears only that day's bit; the file and its other days stay) and "Remove all lessons from <day>" (`ClearDayButton` → `clearDay`, with a confirmation) does it for every lesson of that day; full deletion (🗑️) only under All days. A lesson taken off its last day keeps `days = 0` = **No day, never airs** (`normalizeDays` keeps 0; `dayFits` refuses it; red chip and a Library banner). In a day view a lesson's chip shows only that day (its full list of days only under All days and in its editor). The upload picker is preset to the day tab being viewed, so new lessons go to that day only. **The Library list shows only what airs on one day**: by default today (station time), with Mon–Sun tabs and "All days" (`?day=`, `itemsForDay` / `parseDayFilter` in `lib/library.ts`): that day's lessons grouped Beginner → Advanced, then the level-free items; ticking a single day in the upload picker switches the list to that day. Timeline shows "Lessons by weekday" (`components/studio/week-plan.tsx`): Mon–Sun tabs, each level's booked lessons and Every day backup, **red** when a level has no lesson at all that day (red dot on the tab).
7. **Owner's split (20 Dec 2026, migration `0007_split_lessons_into_weekdays`):** every existing lesson was booked onto 4 weekdays, overlapping: within a level, title order → group `position % 7`, group g airs on weekdays g, g+2, g+4, g+6 (mod 7). Each day holds about 4/7 of each level and two days in a row share only one group. The owner chose this over "one day per lesson", which would have left 1–2 lessons per level per day. Lessons uploaded later default to Every day (the fallback pool) unless days are picked.
8. **Tests** (`lib/scheduler.test.ts`, "WEEKDAYS PER LEVEL"): a Monday-only lesson never airs Tue–Sun over 3 weeks and airs every Monday; each level+day pool and the Every day pool have no early repeats across 4 weeks; Monday and Tuesday open with their own lessons; Every day lessons play daily; a level with no lessons that day gets only fillers, never another level; the buildDay guard; other weekdays' state survives; lessons with no days behave exactly as before. Every chained day is also checked with `validateDay` (strict level + weekday). `lib/library.test.ts` covers `parseDays`.

---

## 17. PERMANENT INVARIANT: 12-hour cycle, repeated once (owner rule, 20 Dec 2026)

> Replaces the cross-day lesson rotation of §14 (lessons only) and §16.2–3. §13 strict levels and §16 weekday booking stay. The tests named below must stay green.

1. **Plan:** each weekday has about **15 lessons per level** (`LESSONS_PER_LEVEL_DAY`); each level has 3 one-hour blocks per 12 hours (hour % 4, unchanged: Beginner 00/04/08/12/16/20, Elementary 01/05/…, Intermediate 02/06/…, Advanced 03/07/…).
2. **One pool per level + weekday + day:** every lesson booked for that weekday ("Airs on"), all-7-day lessons included. Key `lesson:<level>:<weekday>:d<dayIndex>`: a seeded shuffle (`cycleOrder`) of that day, so **identical for every listener** and different from last week. Lesson pools are **not** carried across days and ignore any stored rotation (`autoProgramDayWithState` drops `lesson:*` keys from the end rotation).
3. **00:00–11:59:** every lesson of the pool plays **exactly once** before any repeat.
4. **12:00–23:59:** the same pool once more in a **new shuffled order** (`ShuffleBag.newCycle()` at noon, `HALF_DAY_SEC`). Each lesson airs exactly twice a day. If the first cycle is still unfinished at noon (more lessons than 3 hours hold) it runs on instead, so no lesson repeats before all aired.
   - **No quick repeat (owner rule, 24 Dec 2026):** a new round must not open with lessons heard in the last 11 hours, else 7 hours (`REPEAT_GAPS_SEC`, `takeBest`); the looser limit is used only when the stricter one would leave 5 more minutes without a lesson. Found by auditing every week, day and level: Week 2 could repeat a lesson after 20–40 minutes, Week 1 after 4 hours. `auditRepeats` checks a day; the deploy log prints it for every week and day of the live Library (`Repeats, Week …`), and `lib/specials.test.ts` ("REPEATS IN THE NORMAL WEEKS") for every week that has scripts.
   - **Uploads during the day (24 Dec 2026):** a lesson added in the afternoon plays before any other lesson of its level airs again (`ShuffleBag.catchUp`, always the lessons aired the fewest times today). Planning a day again (deploy, upload, transcript import) counts what aired and never starts the list over. Tests: `lib/no-repeat.test.ts` (24 and 25 December and one normal day per week, all titles in order, planned again hour after hour, uploads at 14:00; `SHOW_DAYS=1` prints the lists).
5. **Too few lessons:** they repeat only after all of them aired (a new cycle inside the half). The Studio Timeline "Lessons by weekday" card is **red** for a level+day whose lessons don't fill 3 level hours (`halfDayFit(durations, lessonCapacitySec)`), with "n of 15 lessons · time of time" and how much to add; also red with no lessons at all.
6. **Fillers** (of the active week and day, §19): station IDs, Phrases of the Hour and music beds fill between lessons and keep their own shuffle bags across days (§14), never repeating early.
7. **Never** another level's lesson (§13) or another weekday's lesson (§16 guard in `buildDay`/`validateDay`).
8. **Rollout:** migration `0009_twelve_hour_cycle` dropped stored auto days from station day 354 (Mon 21 Dec 2026) so they re-program with this rule.
9. **Tests** (`lib/scheduler.test.ts`, "12-HOUR CYCLE, REPEATED ONCE"): every lesson once in 00–12 for all 7 days and 4 levels; the second half = same set, new order, each lesson exactly twice; strict level + weekday over 2 weeks; deterministic (library order and stored rotation don't matter; next week's order differs); fillers never repeat early; a short pool repeats only after all aired and `halfDayFit` flags it; a long pool runs past noon without early repeats; re-planning from 14:00 keeps the morning and the exactly-twice rule.

---

## 15. Request a Script, added 19 Dec 2026

> **Prices since 27 Dec 2026 (owner):** one script US$1.99 / R$9,90, five scripts US$5 / R$24,90. They live ONLY in `SCRIPT_OFFERS` (`lib/script-requests.ts`); older mentions of US$5 per script are history. PIX shows the price in reais. A pack is one request with five different lessons: `lesson_id` = the first, `lesson_title` = all five, one per line (`splitTitles`), payment note `5 scripts (SR-XXXXX)`.
> **The announcement at the start and end of every lesson** is shown with the new price in the live text only (`withCurrentPrice` in `/api/transcript`). The recordings still say "five dollars", so stored transcripts and `data/transcripts` keep the recorded words: times, versions and sync proof belong to that audio. New recordings with the new sentence need nothing.

- **Listener side:** "Request a Script — US$5" card next to the donation card, plus a button in the Now Playing card ("Get this lesson's script" pre-selects the lesson on air). One `<dialog>` per page (`components/listener/script-request.tsx`, opened with the `script-request:open` window event): lesson picker grouped by level (cached catalog `lib/lesson-catalog.ts`, tag `schedule`), name, email, PayPal or PIX, hidden honeypot field. Step 2 shows the payment: amount, a payment note `Script: <lesson> (SR-XXXXX)`, then a PayPal button or the PIX key (+ "send the equivalent in BRL", since PIX is reais only).
- **Payment details live ONLY in `lib/payment-config.ts`** (shared with the donation card); never hardcode them elsewhere and never show more than the donation card does. PayPal uses a "Buy Now" link (`cmd=_xclick`, US$5.00, item = the note) to the same account, because PayPal's Donate links are for donations, not sales.
- **Data:** table `script_requests` (migration `0005`): reference (unique), name, email, lesson id (set null if deleted) + title/level snapshot, payment method, price, status `pending_payment → paid → sent` (+ one-step undo; never sent before paid: `nextStatus` in `lib/script-requests.ts`), timestamps. Max 5 unpaid requests per email per 24 h. Nothing is ever sent automatically. Listener name/email are personal data: shown only in the Studio.
- **Studio:** `/studio/requests` ("Script Requests" in the nav): filter by status, Paid / Sent / Undo buttons, and an Email button (mailto with address, subject and a short message; the owner attaches the PDF).
- **Owner notifications by email: NOT enabled** (no email service configured). To enable: create a free Resend account, verify a sending domain, add `RESEND_API_KEY` and `NOTIFY_EMAIL` on Vercel, then add a send call in `createScriptRequest` (owner OK needed: it's a new service).
- **Tests:** `lib/script-requests.test.ts` (validation, honeypot, reference codes, payment note, PayPal link, status changes).

## 18. Live transcript, language toggle and sharing (owner request, 21 Dec 2026)

> **Free only and never breaks playback.** No translation APIs (one exception: the free translator inside the owner's own browser, during a Studio import, §21), no runtime AI, no paid service, no share SDKs. The transcript is display-only: it never touches the audio element, and every failure path just hides it.

1. **Data:** table `lesson_transcripts` (migration `0010_lesson_transcripts`): `asset_id` (PK, FK cascade: deleting the lesson deletes its script), `lines` jsonb `[{ startSec, endSec, speaker, en, pt }]` (seconds into the lesson's audio file), `source` (the pasted text, shown again in the editor), `version` (FNV hash of `lines`), `has_portuguese`, `estimated_lines`, `updated_at`.
2. **Script format** (`parseScript` in `lib/transcript.ts`): one spoken line per line: `[0:12.5 - 0:15] Denny: Good morning! | Bom dia!`. Timestamps (square brackets, m:ss / h:mm:ss / seconds, end optional), `Speaker:` and the Portuguese (after `|`, or on the next line starting with `PT:`) are optional; `#` lines and blank lines are ignored; a JSON list of `{ start, end, speaker, en, pt }` also works. Limits: 200 000 characters, 2 000 lines.
3. **Timing** (`timeLines`): exact timestamps are kept; lines without a start share the time between the nearest timestamps (or 0 / the audio's end) **in proportion to their English length** (floor 12 characters). Times must go forward, start before the audio ends, and end after they start, else a clear error with the line number. The server re-times on save from the asset's real `durationSec` (never trusts the browser). "Write times into the script" (`formatScript`) puts the estimates into the text for hand correction.
4. **Delivery (§4 rule kept):** the cached day (`lib/station.ts`, key `day-schedule-v5-transcripts`) carries only `transcripts: { assetId → version }` (`attachTranscripts`, which returns segments and audio untouched); `transcriptVersions()` returns `{}` on any error (e.g. table not migrated), so the day still builds. The lines come from `/api/transcript?id=&v=&chunk=k` (data cache tag `transcripts`): **never the whole script** (complete scripts are sold for US$5, §15; owner rule 21 Dec 2026). A chunk is the lines overlapping [(k−1)·60 s, (k+2)·60 s) (`transcriptChunk`) and is served only while that lesson is on air and k is within one chunk of the live position (`liveOffsetForAsset` on the cached day + `chunkAllowed`), else 403; `s-maxage=30` so listeners share chunks. The player asks for the live chunk each minute and merges them (`mergeLines`). No full-transcript download exists anywhere outside the admin-only Studio. Saving or removing a script revalidates `transcripts` and `schedule`, so players see it within one 15 s sync.
5. **Sync: a line lights up when its voice starts, never before, never after (owner rule, 21 Dec 2026).** First live check: highlight one sentence ahead (it followed the day clock; starts were text-length estimates). The voice-onset fix (b998c65) then ran a line behind (second live check, Elementary-Monday-Routine 0:57–2:04, 3–6 s late). Measuring the real audio showed why no delay setting can work: estimated starts are off by −11 s to +30 s inside one lesson, early in some parts and late in others, and onset snapping only reaches 1.5 s before / 2.5 s after an estimate. **Fix: exact starts measured from the audio**, not a delay:
   - **Measured starts** (`startSec` on every line of `data/transcripts/*.json`, plus `audioDurationSec` per lesson): each lesson's MP3 was decoded (Web Audio, 40 ms RMS frames; the files have true digital silence between lines), speech runs split by ≥ 0.3 s of silence, then the script lines aligned to the runs by dynamic programming (spoken length ∝ text length, internal gaps short, gaps between lines ≥ 0.45 s). Start = first loud frame + 40 ms, rounded **up** to 0.1 s (never before the voice). All 120 Monday/Tuesday lessons; spot checks matched the Listen-and-Repeat rhythm, and replaying the old logic over the real audio reproduces the owner's "one line behind" finding (318 of 335 samples wrong at 0:57–2:04). Starts are written as `[m:ss.s]` timestamps into the import text, so `prepareTranscript` keeps them exactly (`estimated_lines = 0`).
   - **Only for the same audio:** `measuredTimesFit` uses the measured starts only when the Library's `durationSec` is within 1 s of `audioDurationSec`; a replaced file falls back to estimates. `importFileErrors` refuses partial or non-increasing starts.
   - **Re-timing what is already stored:** the deploy import replaces a transcript only when its stored `source` is exactly the old estimated import text (`importScriptText(…, { times: false })`), i.e. untouched since import; Studio-edited scripts are never touched. Log line: `↻ … re-timed from the audio`.
   - **Player:** `/api/transcript` says `exact: true` when the transcript has no estimated lines; `liveHighlightIndex` then lights each line at its start (no delay, no voice guessing): at most one 100 ms tick after the voice starts. Transcripts with estimated times (pasted in Studio without timestamps) keep the voice-onset logic below.
   - **Other days:** all seven are imported with measured starts (Wednesday–Sunday measured from the owner's local MP3s in `D:\0. RADIO LESSONS\1. WEEK 1\<day>\<level>`, read-only, strict match: same normalized title, weekday folder and level folder; each lesson's `audio` names its MP3, so the deploy matcher finds it exactly). Any new or replaced lesson file needs its starts measured the same way before import.
   - **Position:** `heardPosition` uses `audio.currentTime` minus the AudioContext output latency while the audio plays this segment, else the day clock (`liveAudioPosition`: paused, loading, reload), so a paused player still follows the clock and every listener sees the same line at the same second.
   - **Voice onsets:** `VoiceOnsets` turns analyser levels (RMS, sampled every 40 ms) into spoken-line starts: sound after ≥ 0.3 s of silence (`VOICE_MIN_SILENCE_SEC`, level < 0.02). Positions are in the file, so they survive pause/seek/re-sync; a jump never creates an onset.
   - **When a line lights (estimated transcripts only):** `highlightTimes` / `highlightIndexAt`: with a working analyser, line i lights at the first onset from 1.5 s before its estimate (`VOICE_EARLY_SEC`) and after line i−1 lit, else 2.5 s after its estimate (`VOICE_WAIT_SEC`, never waits for ever). Without an analyser (no CORS, all-zero levels), while paused, or after 20 s of sound with no silence (music under the voice, `VOICE_CONTINUOUS_SEC`): estimate + `HIGHLIGHT_DELAY_SEC` (0.4 s). The component never steps back while time moves forward.
   - **Per-lesson offset:** a `# sync: +0.8` line in the script (or `syncOffsetSec` in JSON, ±10 s) moves every line of that lesson later (minus = earlier); applied on save by `shiftLines` inside `prepareTranscript`, so the stored times, the version and every player change with it. The Studio preview shows it.
   - Station IDs and phrases are separate segments, so they never shift a lesson's times (offsets are seconds into the lesson's own file). Repeat/answer pauses stay in the estimate (`weightOf`); an intro inside a lesson file is handled by the voice onsets or a `# sync` line.
   - Tests ("HIGHLIGHT FOLLOWS THE VOICE" in `lib/transcript.test.ts`) simulate playback against the highlighted line: never before the voice with estimates 0.5–2 s early, within one tick of the voice with estimates early or late, Portuguese shown with the spoken line, breaths inside a sentence ignored, music fallback, the `# sync` offset, audio behind the clock, pause (clock, deterministic), resume (no fake onsets) and reload (two listeners agree). "EXACT TIMES FROM THE AUDIO" in `lib/transcript-import.test.ts` uses speech runs measured from four live lessons (`lib/fixtures/voice-runs.json`: Beginner-Weekend-Family, Elementary-Monday-Routine, Beginner-At-the-Airport, Elementary-Day-at-the-Beach): every line starts on a real voice start (0.04–0.15 s after it), playback at the start, middle and end always highlights the line being spoken and never early, the old estimates reproduce the owner's finding, replaced audio falls back to estimates, untouched old imports are recognised for re-timing, bad starts are refused. "EXACT TIMES" in `lib/transcript.test.ts` covers `liveHighlightIndex`.
6. **Player** (`components/player/live-transcript.tsx`, directly under the "Now playing" title, since the card has no cover art): previous line faded, current highlighted (`aria-current`), next visible, inside a box that grows with the line, see "Karaoke display" below (never scrolls the page; reduced motion = instant). Renders nothing for an asset without a transcript, while loading, or if the fetch fails. While a quote, phrase, station ID or time announcement airs, the player says when the text returns (`nextLessonWithTranscript`); a failed load is tried again after 2 to 30 s, never given up (24 Dec 2026).
   - **Karaoke display (owner request, 25 Dec 2026):** nothing is ever cut. The current line stands large in the middle with a cyan background, the previous and next dimmed; English bold, its Portuguese right under it. `transcriptBoxHeight` sizes the box from the measured lines (it grows two lines ahead, up to 84% of the screen); a line taller than that is scrolled from first to last word while the voice speaks it (`transcriptScrollTop`: position inside the line is even, the highlight itself stays exact). Lines over 160 letters are shown as English/Portuguese sentence pairs only when both have the same number of sentences (`textPairs`); the stored text never changes. Text size by length (`textSizeOf`, never under 15 px). Scrolling by hand pauses for 5 s (`READING_PAUSE_MS`), at most 8 sentences around the current one are readable (scripts are sold). The movement is timed in the component, not by the browser's smooth scroll. Also used by the Studio preview.
   - **Measured in a browser (1,276 lines, the 25 longest of the Library first):** no sideways overflow anywhere; whole line + translation fits in 99.8% of lines at 390×844, 96.5% at 360×640, 88% at 320×568, and in EN or PT alone in at least 99.8% everywhere; the longest (667 + 723 letters) scrolls with the voice. Tests: "TRANSCRIPT DISPLAY" in `lib/transcript-display.test.ts`.
7. **Language toggle:** EN / EN + PT / PT (`TRANSCRIPT_MODES`). Default from `navigator.language`: Portuguese (`pt*`) → EN + PT, others → EN; a choice is saved in `localStorage` (`pdr.transcriptMode`). Portuguese comes **only** from the stored `pt` lines; a PT-only view shows English for an untranslated line. A lesson with **no Portuguese lines** shows English only and hides the toggle (`effectiveMode`).
8. **Sharing** (`components/listener/share-buttons.tsx`, `lib/share.ts`): WhatsApp (`wa.me/?text=`), Facebook (`facebook.com/sharer/sharer.php?u=`), X (`x.com/intent/tweet?text=&url=`), Copy link. Shares the station URL (`location.origin/`) with the lesson on air and its level, e.g. `"Greetings" · Beginner (A1)`; between lessons, the station only.
9. **Studio → Transcripts** (`app/studio/transcripts`, `components/studio/transcript-editor.tsx`): lessons grouped by level with a status chip (lines, EN / EN + PT, how many estimated); per lesson: paste or upload `.txt` / `.json`, live preview with times, Save (server action `saveTranscript`, `requireAdmin`), Remove (with confirmation).
10. **Tests:** `lib/transcript.test.ts` (live window: chunk size, only near the live moment, only on air; pause markers and their timing; sync: same line for everyone, pause/resume/reload, equals the player's seek math, looping beds; language defaults, saved choice, fallbacks; missing transcript leaves segments/audio untouched; parsing, timing estimates, errors, round trip, versions) and `lib/share.test.ts` (links, encoding, level labels), `lib/transcript-import.test.ts` (the data file: every line has speaker, EN and PT, pauses kept; matching exact / fuzzy / ambiguous / unmatched / other level / other weekday; every matched lesson timed inside its audio with translations; Studio re-save gives identical lines; attaching transcripts leaves the aired day unchanged).
11. **Bulk import (owner request, 21 Dec 2026):** the owner sends one merged PDF per level + weekday. Claude splits it by lesson (`pdftotext -layout`, speaker lines "Professor Denny:" / "Teacher Anna:", page headers/footers, the "How to use" box and the closing paragraph dropped), writes the Portuguese for every line **once, as stored data** (no runtime translation), and commits `data/transcripts/<weekday>-<level>.json` (`{ source, level, weekday, confirmed, lessons: [{ pdfTitle, audio, lines: [{ speaker, en, pt, pause }] }] }`; never under `public/`, never served). `scripts/import-transcripts.ts` runs on every deploy (from `deploy-setup.ts`, after migrations; a failure never blocks the deploy): it matches each script (`matchLessons` in `lib/transcript-import.ts`) to the ONE Library lesson of that level whose days include that weekday: exact (Library title = the PDF's MP3 name, or same words) → fuzzy (word overlap ≥ 0.6, plural "s" ignored, clear winner) → owner-confirmed (`confirmed`: PDF title → Library title). **Ambiguous and unmatched titles are logged and never saved.** It **never overwrites** an existing transcript (Studio edits win; Remove in Studio, then redeploy, to re-import) and only reads `assets` / writes `lesson_transcripts`: audio is never touched. Timing goes through the same path as a Studio save (`importScriptText` → `prepareTranscript` with the asset's real `durationSec`); pause markers in scripts: `[repeat]` / `[pause to repeat]` (line weight ×2 + ~1 s) and `[pause to answer]` / `[pause: answer out loud]` (+6 s, `ANSWER_PAUSE_SEC`). One more exception (23 Dec 2026): stored lines with a lost accented letter (�) get the letter back from the corrected file (`repairBrokenLetters`); times, owner edits and a proven sync stay. Check the import in the Vercel build log (`[transcripts] ✓ …`). The script runs under plain Node type stripping, so `lib/transcript*.ts` must avoid TS-only syntax (constructor parameter properties, enums, namespaces); a test loads the module the same way. The Library has several copies of some titles (one per weekday booked); each copy needs its own weekday's file.

---

## 19. PERMANENT INVARIANT: four weeks, one active (owner rule, 22 Dec 2026)

> Sits on top of §13–§18 and never relaxes them: levels stay strict, days stay booked, each lesson airs once per 12-hour half. The tests named below must stay green.

1. **Weeks:** `assets.week` (migration `0011_four_weeks`) is 1–4, or null = **No week**: kept in the Library, never airs. The station bed has no week and always may air. Each week has its own Mon–Sun lessons per level, station IDs, phrases ("Phrase of the Day") and music beds; since then **fillers have days too** (all seven = every day). Nothing is ever deleted automatically.
2. **Week 1** = the 420 lessons that had a transcript on 22 Dec 2026, plus all station IDs, phrases and music beds of that date. The 110 other lessons (second copies, older titles, 30 Advanced lessons filed as Beginner) are in No week.
3. **One active week.** `station_weeks` stores every change `{ day, second, week, source, reason }`; `weeksOfDay` gives the active week through a day. Rules are pure in `lib/weeks.ts`; storage in `lib/week-state.ts`. Station day 354 (Mon 21 Dec 2026) = Week 1.
4. **Monday 00:00 (station time):** 1 → 2 → 3 → 4 → 1, only if the next week is **Ready**. If not, the current week plays again (`source: "held"`, reason stored), the red warning stays, and the same next week is tried again the Monday after. No cron: the decision is stored when that Monday is first programmed (players ask for tomorrow, so on Sunday), and made again after any Library, transcript, proof or week change (`dropFutureDecisions` inside `replanAutoDays`) until Monday starts. Then it is final and the same for everyone. With "Auto-program every day" off, weeks don't advance.
5. **Ready = every one of the 28 day+level cells has ALL of** (`weekReadiness`): at least 15 lessons (`LESSONS_PER_LEVEL_DAY`); **at least 180 minutes** (`LEVEL_DAY_MIN_SEC`); station IDs and a phrase that day (music beds no longer count, §24); and for every lesson a transcript with Portuguese and **proven sync**. Anything missing = **Not Ready**, never only a warning. Minutes = the audio length of the different lessons booked for that week, day and level, each once (they air twice); No-week lessons, fillers and lessons too long for an hour don't count.
6. **Sync is proven in advance, without waiting for the owner:** each lesson in a later week's script file carries `syncProof { sha256, checkedLines, earliestSec, latestSec }`, made on the owner's MP3 with `checkSync` (every line start against the voice starts measured in the audio: never early, at most 0.2 s late). On upload or import the server hashes the uploaded file; the same bytes = proven (`syncProven`, stored as `sync_proven_version` + `sync_proof = 'audio'`). Another recording, estimated times or an edited transcript = not proven → Not Ready, in red. For those, the owner can listen in the Preview (Studio → Transcripts or Weeks) and press "Approve sync" (`'owner'`, §21). Week 1 is `'owner'` (confirmed in live playback).
   - **`checkSync` alone is not proof:** it only says a start sits on a sound. Before writing a `syncProof`, confirm that the sound is the right line's voice. Evidence used on every line: the free Windows speech recognizer, speaker pitch (Denny low, Anna high), the fixed silence between lines, and recordings that repeat across lessons. A recognizer miss is common and is not an error by itself.
   - **Fair recognizer rules (23 Dec 2026; tools in the git-ignored `.timing/t2`: `Rec6`, `fin.mjs`, `finr.mjs`, `prove2.mjs`):** adaptation OFF (otherwise the same job gives different answers from run to run), the right line hidden at a **random place** among its 6 neighbours (never always first), and **wrong-audio controls** in the same run. An earlier "97–99% heard" count broke these rules and was thrown away. Fair results: top-ups 12,185 of 14,016 lines heard at their time (wrong audio accepted 72 of 2,207), 207 more are the same recording as a heard line, and the other 1,624 sit between heard neighbours exactly where the pause structure puts them; first 420 lessons 21,488 of 25,032 heard (wrong audio accepted 62 of 3,794). Every lesson is confirmed at its beginning, middle and end. Known limit: about 50 of 39,000 lines may light up to 0.4 s after a very soft first sound (such as the "S" in "Spring"); none lights early.
   - **Tuesday top-ups** have the teacher's name (it was taken for a marker sound; silenced since 29 Dec 2026, §29) 0.6–1 s before nearly every line; word lines are marker, word, definition. The start is the voice after the marker.
   - **Sound effects:** lines with an `[SFX…]` or `[Foley…]` cue in the script have an effect before the voice; the line starts at the voice, not at the effect. Where the voice begins inside a longer sound, the corrected voice start was added to the measured voice starts used by `checkSync`.
7. **Manual override** (Studio → Weeks → "Start this week by hand"): starts at the next full hour; the current hour finishes. A week with an empty day+level is always refused; any other Not Ready week needs a second confirmation that lists what is missing. The Monday rotation continues from the chosen week.
8. **Airing guard:** `buildDay(…, weeks)` airs the bed (`healed: "week"`) for audio of another week or no week, even in a hand-made template; `validateDay` reports it. Lesson pools: `lesson:<level>:<weekday>:d<dayIndex>:w<week>`; filler bags `<kind>:w<week>` (or `…:<weekday>` when a week's fillers differ by day). A week change inside a day programs each part from its own week only (`programDay`).
9. **Studio:** week banner on every page (`week-banner.tsx`; red when the next week is Not Ready). **Weeks** page: per day and level: lessons, minutes, minutes missing, fillers, transcripts, sync, Ready / Not Ready; preview with the listeners' own transcript component (`/api/studio/transcript`, admin only). **Library:** tabs Week 1–4 + No week, then days; every upload has week, day(s) and, for lessons, level. **Label honesty:** a file named `Advanced-…`, `Station-ID-…`, etc. is refused under another level or kind (`nameMismatch`); the same title twice in one week+day+level is refused. **Player:** "Week N of 4".
10. **Transcripts per week:** files for later weeks are `data/transcripts/week-<n>-<weekday>-<level>.json` with `"week": n` (no number = Week 1). `matchLessons` only looks in that week, level and day. They are attached when a lesson is uploaded or edited, by "Import transcripts" on the Weeks page, and on every deploy (`lib/transcript-store.ts`; up to `PROOFS_AT_ONCE` = 8 uploaded MP3s are hashed at the same time). **Week 1 top-ups (23 Dec 2026):** 10 of 11 were added at the end of their Week 1 files (430 lessons; 431 with the 11th), with Portuguese and `syncProof` (849 of 947 lines heard at their time, wrong audio accepted 3 of 150, the rest confirmed by the pause structure; tools in `.timing/t3`). The 11th, Friday Intermediate "The Friday Night Market Electrician Who Lit the Whole Street Again", was added on 25 Dec 2026 when the owner supplied its MP3 (93 lines: 80 heard at their time, the other 13 agreed on by both timing methods; Friday Intermediate now 189.1 minutes). **Week 2 is prepared: 28 files, 563 lessons (15 per day and level + 143 top-ups added at the end of each file on 23 Dec 2026), all with Portuguese and `syncProof`.** **Week 3 is prepared (24 Dec 2026): 28 files, 420 lessons (15 per day and level, 185–210 minutes each), 40,338 lines, EN + PT with `syncProof`.** 34,783 lines were heard at their time by the recognizer and 698 are the same recording as a heard line (at least 64% of every beginning, middle and end third of every lesson); the other 4,857 follow the pause structure and the right teacher's voice. About 45 starts that skipped a short first word ("Now,", "Oh,", "Word 2") were found by a search over all lines and corrected; the recognizer alone does not notice those. Tools: `.timing/w3`. **Week 4 is prepared (25 Dec 2026): 28 files, 420 lessons (15 per day and level, 184–213 minutes each), 38,955 lines, EN + PT with `syncProof`.** 37,693 lines were heard at their time and 599 are the same recording as a heard line (at least 81% of every beginning, middle and end third of every lesson). The other 663 were checked one by one by where the previous line's last words end, where the line's own later words sound, and the change of teacher; 27 of them were wrong by 0.8 to 4.8 s although both timing methods agreed (a short phrase of the line before or after was taken for the start) and were corrected. Tools: `.timing/w4` (`tail.mjs`, `mid.mjs`, `wt.mjs`, `lat.mjs`). The deploy log prints each week's READY / NOT READY and minutes with the station's own rule (`weekReadiness` on the live Library). Before the lesson airs only the admin can read them.
11. **Known effect of 180 minutes:** three level hours hold a little under 180 minutes of lessons, so a full pool runs past noon before it repeats (§17.4). It never repeats early.
12. **Tests:** `lib/weeks.test.ts` ("FOUR WEEKS …": rotation, Monday 00:00, held week, manual override, minutes and Ready / Not Ready, level and week honesty over four weeks, same day for everyone, uploads, transcripts per week) and "SYNC PROVEN IN ADVANCE" in `lib/transcript-import.test.ts`.

---

## 20. PERMANENT INVARIANT: live time announcement at :00 and :30 (owner rule, 22 Dec 2026)

1. **What airs:** at every :00 and :30 station time, 48 times a day, a 15 s segment (`TIME_CHECK_SEC`): a soft chime, then "Coming to you live from Brazil, it is [time] Brasília Time, or [time] Eastern for our listeners in the States." Zones: `America/Sao_Paulo` and `America/New_York`, so US daylight saving is always right (`timeCheckAt`, `timeCheckOf` in `lib/scheduler.ts`).
2. **Never inside a lesson.** `programTimedHour` picks unplayed lessons that together end closest before the next half hour (`ShuffleBag.takeBest`, seeded order, no early repeats); a station ID and a music bed fill what is left. Hour: time, station ID, phrase, lessons, fill; :30: time, lessons, fill. With the real Week 1 lengths this keeps about 4 lessons an hour, as before. Only a lesson too long for half an hour crosses :30; then the announcement airs when it ends and says that time.
3. **Scheduled, not recorded:** slot kind `time` (migration `0012_time_announcement`), no Library asset. `buildDay` gives it the id `time-check`; it says the time of its own `startSec`, so everyone gets the same words at the same second. `timeCheck: true` is set for auto days and the Timeline's Auto-program; hand-made templates have it only after Auto-program. Tests of older rules run without it.
4. **Voice (owner rule, 31 Dec 2026):** two natural American voices taking turns, **every other announcement**: female ("Heart") in the first half of the hour (:00), male ("Michael") in the second (:30, or later after a long lesson). Same voices for every listener, no browser speech any more. `timeVoiceOf`, `timeVoiceUrl` in `lib/time-voice.ts`; tests prove they alternate day after day.
   - **Always the live time:** the player asks for `/audio/time-check/v1-1730-1530` (Brasília, Eastern), made from the same clock as the sentence on screen. `lib/audio/time-check-mp3.ts` joins chime + Brasília clip + Eastern clip + silence into exactly 15 s (MP3 frames, no re-encoding); the CDN keeps it. A minute without a clip gives 404: the player airs the chime and shows the times, **never another time**.
   - **Clips:** `data/time-voice/b-HHMM.mp3` and `e-HHMM.mp3` (24 h clock), 24 kHz mono 48 kbps, one loudness close to the lessons. Needed: every hour at :00, and every minute from :30 to :59 (where a long lesson can push the :30 announcement). Made with Kokoro-82M (Apache 2.0, free to broadcast); every clip checked with Whisper before it airs. How to make them again: `scripts/time-voice/`.
   - The audio is fetched 30 s ahead; a listener who joins in the middle hears the rest of it, in sync.
5. **Chime:** in front of the voice (`chime.mp3`); `/audio/time-chime?v=1` (`lib/audio/chime-wav.ts`) is the fallback. Raise `TIME_VOICE_VERSION` when a clip or the chime changes: the files are cached for a year.
6. **Player:** both times are always shown under the title; the sentence is shown while it airs.
7. **Rules version:** `RULES_VERSION` in `lib/auto-days.ts` is stored with each auto day; a day stored under older rules is programmed again from the next hour. Several servers may do that at the same second: slots and rules number are stored in one atomic batch, and if one server's re-plan fails it serves the stored day, so the station never goes off air (24 Dec 2026). Raise it whenever programming rules change (no more "drop future days" migrations).
8. **Tests:** `lib/time-check.test.ts` (exactly :00/:30 all week with real lesson lengths, no lesson cut or crossing, older rules still hold, both zones incl. both US clock changes, voice rules) and `lib/audio/chime-wav.test.ts`.

---

## 21. Transcripts by the owner in the Studio (owner request, 23 Dec 2026)

> Studio → Transcripts: the owner gives the script PDFs of a week, reads a report, imports, listens, approves. Free: everything heavy runs in the owner's browser; no paid service, no new package. Sits on top of §13–§20 and relaxes none of them.

### Guia do Professor Denny (passo a passo)

**Antes de começar**
1. Use um **computador** com **Microsoft Edge** ou **Google Chrome** atualizado. No celular a tradução não funciona.
2. Em **Studio → Library**, envie os MP3s da semana: escolha a semana, o dia e o nível. O título do MP3 deve ser igual ao título do roteiro. Envie também Station IDs, Phrase of the Day e os 32 Quotes dessa semana.

**Importar os roteiros**
1. Clique em **Studio → Transcripts**.
2. Clique na semana (**Week 1, 2, 3 ou 4**).
3. Clique em **Choose script PDFs** e escolha o PDF da semana inteira, ou vários PDFs juntos (um por dia ou um por aula).
4. Leia o **Report before saving**. Nada foi salvo ainda.
5. Se aparecer **Choose** em vermelho, abra a lista ao lado e escolha a aula certa (★ = as mais parecidas), ou **Skip** para não importar esse roteiro.
6. Clique em **Import transcripts**. Na primeira vez o navegador baixa o pacote de português (grátis, uma vez só).
7. **Deixe a página aberta** até terminar. Se fechar, nada se perde: escolha os PDFs de novo e clique em Import; as aulas já salvas são mantidas.

**Ouvir e aprovar**
1. Na lista de aulas, clique em **Preview** em uma aula com **Needs your approval**.
2. Clique em **Play** em cada linha da lista "Listen to these lines first". A linha deve acender quando a voz começa.
3. Se uma linha acende na hora errada, clique no horário certo em **It really starts at**.
4. Se a aula inteira está adiantada ou atrasada, use **Later 0.1 s** (o texto acende cedo demais) ou **Earlier 0.1 s** (acende tarde demais).
5. Ouça também um pouco do começo, do meio e do fim. Clique em **Approve sync**, ou **Approve and open the next one** para ir à próxima.
6. Para corrigir uma palavra ou a tradução, clique em **Correct the text or the Portuguese**. Depois de salvar, aprove de novo.
7. Quando tudo estiver **Ready**, a semana entra no ar sozinha na segunda-feira dela, às 00:00.

**O que cada mensagem significa**

| Mensagem | Significado | O que fazer |
|---|---|---|
| **Matched** | O roteiro encontrou a aula certa. | Nada. |
| **Choose** | Há mais de uma aula possível, ou o título não é igual. | Escolha na lista ou **Skip**. Nada é salvo antes disso. |
| **Not in the Library** | Não há MP3 com esse título nessa semana, dia e nível. | Envie o MP3 na Library, ou escolha a aula na lista. |
| **Other week** | O PDF diz que é de outra semana. | Clique na semana certa no alto da página. |
| **Lessons without a script** | Há MP3s sem roteiro nos PDFs. | Escolha também o PDF que falta. |
| **Already has a transcript** | A aula já tem roteiro; ele é mantido. | Marque a caixa só se quiser refazer. |
| **min missing (of 180)** | Faltam minutos nesse dia e nível. | Envie mais aulas. Com menos de 180 minutos fica **Not Ready**. |
| **Saved, N lines to check** | Salvo. N linhas pedem a sua atenção. | Abra o **Preview**. |
| **Not saved: …** | Essa aula não foi salva; o motivo vem escrito. | Corrija e importe de novo. |
| **check that this is the right MP3** | O áudio não combina bem com o texto. | Ouça a aula; talvez o MP3 seja outro. |
| **Needs your approval** | O roteiro está salvo, mas você ainda não aprovou. | Abra o **Preview** e aprove. |
| **Ready** | Pronto. | Nada. |
| **Not Ready** | Falta algo para a semana começar. A semana atual toca de novo. | Veja o que falta em **Studio → Weeks**. |
| **This browser can't translate** | O navegador não tem o tradutor. | Abra no Edge ou no Chrome, no computador. |
| **no lesson scripts in it** | O PDF não tem roteiros (um catálogo, por exemplo). | Nada; ele é ignorado. |

**Limites**
- A tradução do navegador é grátis, mas mais simples que a tradução feita à mão. As frases que a rádio já tem traduzidas são reaproveitadas.
- O computador acerta o tempo de cerca de 98–99% das linhas e avisa onde tem dúvida, mas não encontra todos os erros. Por isso nenhuma aula fica pronta sem a sua aprovação.
- Cada semana importada baixa todos os MP3s uma vez (cerca de 2 a 3 GB do Vercel Blob).

### How it works
1. **PDF** (`lib/pdf-text.ts`, own reader, no package; `lib/script-split.ts`): read in the browser's worker (`components/studio/import.worker.ts`), never uploaded. Whole week, per day or per lesson; the same script twice counts once. Checked on all 1,563 script PDFs of the owner; Week 3: 420 of 420 lessons found.
2. **Matching** (`lib/week-import.ts`, on top of `matchLessons`): same title, level, day and week only. A similar title, several lessons, or two scripts for one lesson = `choose`, and the Import button stays locked until each is answered or skipped. A PDF of another week is refused.
3. **Report:** computed with the station's own `weekReadiness` (`readinessAfter` = if all these lessons were imported and approved). No own copy of the 180-minute rule.
4. **Portuguese** (`lib/script-translate.ts`, `lib/translation-memory.ts`): sentences already translated in `lesson_transcripts` are reused (looked up by hash); the rest goes to the browser's built-in `Translator` (Edge/Chrome desktop, on the device). This is the only machine translation allowed (§18 still forbids paid or server translation and any translation while a lesson airs). Teaching lines keep their English (`teachingParts`).
5. **Timing** (`lib/voice-align.ts`, `lib/voice-id.ts` + `voice-id-model.ts`): the MP3 is decoded in the browser at 16 kHz; runs of sound are labelled Denny / Anna / other sound by a small table learned from the other 286 proven lessons; dynamic programming gives every line its run (length of the text, teacher, usual silence, repeat and answer pauses; effects skipped); the start is the voice's first frame, rounded up to 0.1 s.
   - **Measured on 287 lessons it never saw (20,050 lines):** 98.7% within 0.25 s of the proven start; 257 wrong, of which 205 were flagged; 6.6 flagged lines per lesson. 52 wrong lines were not flagged (about one in every 5 or 6 lessons). So an import is **never** proven automatically: that stays reserved for `syncProof` files (§19.6).
   - Tuesday top-ups with a marker sound before every line are its weak spot (about 9 wrong lines per lesson; all others about 0.6).
   - `voice-id-model.ts` and `WEIGHTS` belong together: retrain both or neither, and measure again on lessons not used for training.
6. **Saving** (`app/studio/transcripts/import-actions.ts`): one lesson at a time, through `importedTranscript` like the deploy import; existing transcripts are kept unless the owner ticks "do it again"; the audio address must still be the one that was timed. `finishImport` re-plans and refreshes once at the end.
7. **Approval:** `lesson_transcripts.doubts` (migration `0013_transcript_doubts`) holds `{ line, why, options }`. `setLineStart` moves one line, `approveSync` saves the offset as a `# sync:` line and sets `sync_proof = 'owner'` for exactly the version that was heard (`retimeScript` in `lib/sync-approval.ts`). Editing the text makes a new version, which needs approval again. The Weeks page uses the same preview.
8. **Not tested:** the quality of the browser's Portuguese (its language pack was never downloaded during development). The embedded browser of the Claude app has no working translator.
9. **Tests:** `lib/week-import.test.ts` (PDF built in the test, splitting, matching and questions, translation with a stand-in translator, timing incl. four real lessons' sounds in `lib/fixtures/align-runs.json`, Ready / Not Ready at 179 and 180 minutes, offset preview = what is saved).

---

## 22. PERMANENT INVARIANT: special days by date (owner request, 24 Dec 2026)

> Christmas Eve (24 Dec 2026) and Christmas Day (25 Dec 2026). Sits on top of §13–§21 and relaxes none of them.

1. **One rule, no switch:** `SPECIALS` in `lib/specials.ts` lists each special's station date, label and greeting. `specialOfDay(dayIndex, epoch)` turns it on at 00:00 and off at the next 00:00. Nothing is stored and nothing is deleted, so 26 Dec 00:00 is normal programming by itself. For another special: add an entry and its title pattern.
2. **Which audio:** by file name (`specialOfTitle`): `Christmas-ChristmasEve-…`, `Station-ID-Christmas-ChristmasEve-…`, `Phrase-Christmas-…`, `Music-Bed-Christmas-…`, and the same for `ChristmasDay`. The week and day they are filed under in the Library don't matter. They air only on their own date, never in a normal week, never in another year, and they don't count for any week's readiness (§19.5). `buildDay` airs the bed for them on any other day.
3. **On the day** (`programDay` in `lib/weeks.ts`): same level hours, same live time at :00 and :30, only the special's audio. **15 lessons per level on both days** (4 + 11 top-ups the owner added on 24 December: at about 11:15 for the 24th, at about 12:20 for the 25th). Four to six lessons an hour; a phrase or station ID plays between lessons when the lessons still end on time.
   - **Strict rotation (owner rule, 24 Dec 2026, `planStrictRotation`):** one queue per level: next is always the lesson aired the fewest times today, then the one aired longest ago. So **nothing repeats before all 15 of its level have aired, and what already aired this morning counts**. On a day planned from midnight, all 14 others air between two plays of a lesson (8.5 hours or more). No new shuffle at noon, unlike §17. The first round's order is the seeded one (of 1,000 tried) that fills the half hours best.
   - **The four levels are planned together (owner report, 24 Dec 2026):** the same 15 carols exist at all four levels (`storyOfTitle`), so "Florida — Joy to the World" at Intermediate 10:30, Advanced 11:30 and Beginner 16:30 sounded like a repeat although each level had aired it once. The free choice (lessons not yet aired) now also keeps a carol just heard at one level away from the others: about 3 hours apart on a day planned from midnight. Rounds after the first stay strictly "aired longest ago", so a few pairs can be closer when a round ends.
   - 15 lessons (about 142 minutes) cannot fill a level's 6 hours a day, so each lesson airs 2 or 3 times in 24 hours. Before the top-ups there were only 4 per level, which is why some repeated in the same hour on the morning of the 24th.
   - **Quotes, never songs (owner rule, 24 Dec 2026, evening; replaces the gospel-song request of that afternoon):** the owner does not want the Christmas songs on air because of copyright. Both days play the active week's quotes of the hour's level (§24) between the lessons, at least one an hour, all 8 of a level before any repeats, in the special's own bags (`quote:<level>:christmas-eve`). No song and no music bed is ever planned on a special day, uploaded or not. `SPECIAL_SONGS` / `songOfTitle` stay only so that song files are recognized and never air as quotes. The 16 song files (the same 8, filed twice) and the 3 old Christmas Day beds stay in the Library until the owner says yes to deleting them. Tests: "CHRISTMAS QUOTES" in `lib/specials.test.ts`.
   - Uploading re-plans the day by itself from the next :00 or :30; the top-ups change nothing on the 25th or 26th.
4. **The weeks don't notice:** the special has its own rotation bags (`station_id:christmas-eve` …); the weeks' rotations pass through unchanged, Monday's advance is decided as always.
5. **Safety:** if one level has no lesson for the special, the normal week plays that day (never silence, never another level).
6. **Start mid-day:** a stored day with older rules is planned again from the next :00 or :30 (a lesson running past :30 is never cut: then from the hour).
7. **Shown:** player: label and "Merry Christmas" greeting in place of "Week N of 4"; Studio: banner on every page with the return date, and a chip on each special item in the Library.
8. **Transcripts:** `data/transcripts/christmas-<eve|day>-<level>.json`, with `"special"` instead of a week: 120 lessons (60 for each day), 8,542 lines, EN + PT, `syncProof` on every MP3. Matched by exact title only (never fuzzy). **How sync was proven, first 32 lessons:** two independent timing methods agree on 2,215 of 2,216 lines (the other one was checked by hand against the same recording in three lessons); 1,904 lines were heard at their time by the speech recognizer (wrong audio accepted 2 of 344), at least 61% of every beginning, middle and end third of every lesson; the other 312 are 44 short repeated sentences between heard lines. No line lights early, none more than 0.19 s late. Tools: `.timing/xm`. **The 44 top-ups (3,146 lines):** the two methods disagreed on 4 lines, settled by whose voice starts there; 2,675 lines were heard at their time and 43 are the same recording as a heard line (wrong audio accepted 7 of 479 in the 3-word pass, 0 in the longer ones), at least 58% of every beginning, middle and end third of every lesson; for the other 428 (mostly fixed sentences repeated in every lesson) both methods agree and the right teacher's voice starts there. Tools: `.timing/xt`. **The 44 Christmas Day top-ups (3,180 lines):** the two methods agree on every line; 2,715 lines were heard at their time and 41 are the same recording as a heard line (wrong audio accepted 5 of 495 in the 3-word pass, 0 in the longer ones), at least 58% of every beginning and 83% of every middle and end third of every lesson; for the other 424 both methods agree and the right teacher's voice starts there. Tools: `.timing/xd`.
9. **Deploy log:** prints what each special holds and a rehearsal of the special days and the first normal day after them on the live Library.
10. **Tests:** `lib/specials.test.ts` (only 24–25 Dec, right lessons per level, no wrong level, rotation, time announcements, start mid-day, 26 Dec identical to a day without a special, readiness unchanged, transcripts matched and proven).

---

## 23. Titles listeners see (owner request, 24 Dec 2026)

1. **One function, display only:** `displayTitle()` in `lib/display-title.ts` turns the stored title (the file name) into clean writing: `Christmas-ChristmasEve-Beginner-Texas-Away-in-a-Manger` → `Christmas Eve — Beginner — Texas — Away in a Manger`. It works from the name alone, so every future upload is covered without doing anything.
2. **Never save or compare its result.** Matching, transcripts, sync, scheduling, readiness and specials use the stored title. A test fails if any other file in `lib/` imports it.
3. **Used in:** the player (Now playing, Next up, mini-player, lock screen), share texts, and the lesson list and confirmation of Request a Script. The Studio keeps the file names, because the owner matches files there. The payment note also keeps the stored title, as saved with the request.
   - The choir's Christmas songs show exactly the owner's title, e.g. `God Rest Ye Merry Gentlemen (Joy) Professor Denny English Radio Choir` (`songOfTitle`, §22).
4. **Rules:** parts joined by ` — `; title case with small words lower case in the middle; Washington DC, New York City, Christmas Eve / Day; phrase codes opened up (`TX` → Texas). Left out because they mean nothing to listeners: `Week2`, `TopUp`, `R8`, the weekday next to them, running numbers, "Viral" on station IDs, phrases and music beds, and the old level at the end of a phrase (§13). Lessons keep "Viral".
5. **Limit:** a file name has no apostrophes, so "Grandmas Phone Call" stays without one unless the file is named with it.
6. **Never cut:** titles wrap (`break-words`, no `truncate`) on phone and computer; tested with the longest title (104 characters) at 360 px.
7. **Tests:** `lib/display-title.test.ts` (examples of every kind, all lessons with a script, future spellings, stored title untouched, no cutting in the player).

---

## 24. PERMANENT INVARIANT: Quote of the Hour replaces the week songs (owner request, 24 Dec 2026)

> Changes these older rules, by the owner's request: quotes have a level too (§13 "only lessons have a level"), songs and music beds no longer fill the weeks (§14.6, §17.6, §20.2), and **a week no longer needs music beds to be Ready** (§19.5). Everything else in §13–§23 stands.

1. **Kind `quote`** (migration `0014_quote_kind`): 32 per week, 8 per level, every day. The migration moved the 96 files uploaded as Music bed (found by their file name `Quote-<Level>-…`) to `quote`, gave them that level, and set them to every day (they were filed for Thursday only). Kinds offered in the Studio: Lesson, Station ID, Phrase of the Hour, Quote. `music_bed` stays in the database only for the choir's Christmas songs (§22), shown as "Song".
2. **Filing** (`filedAs` in `lib/library.ts`): a quote's level comes from its file name, else from the picker, so all 32 can be uploaded at once; choosing Quote presets all 7 days. A Christmas choir song uploaded as Quote is filed as a song by itself.
3. **Airing:** strict level, week and day like a lesson (`LEVEL_MATCHED_KINDS`). Never cut, never looped. Between the lessons of the half hour (lesson, quote, lesson, quote); station IDs and phrases fill the rest, then a few seconds of silence at most (up to about 24 s). **At least one quote every hour:** if the first half hour had no time for one, the second half keeps room, which in Week 2 costs about 2% of the lesson airings (at most 4% on one day, 4 of 96 airings in Week 4) and none in Weeks 1 and 3. Special days play them too (§22).
4. **Fair rotation:** one shuffle bag per week and level (`quote:<level>:w<week>`), carried over midnight: all 8 play before any repeats; a new round avoids those heard at the level's last hour.
5. **Never counts** for lesson minutes or Ready; the Weeks page only shows how many there are.
6. **Now Playing:** `quoteTitle()` in `lib/quotes.ts`: "Change How You Look — Wayne Dyer", nothing else. The files' own tags hold exactly that; a file without tags gets it from its name with the list of known authors (add new authors there). The words "Music bed" are never written on any page (test).
7. **Old songs:** a week with quotes never plays them. The 78 old songs of Weeks 1–3 (15, 42, 21) were deleted on 24 Dec 2026, 18:10, with the owner's yes, after the quotes were confirmed. `music_bed` now holds only the Christmas files (§22). Deleting is permanent: any other list needs the owner's yes.
8. **Known:** Week 1 and Week 2 hold the same 32 quotes. The PDF "Week 1 Quote Scripts" lists 32 others (Jung, Gandhi, Emerson …) whose MP3s were not in the owner's folder on 24 Dec 2026. Week 4's 32 quotes were uploaded on 24 Dec 2026 (8 per level). **Recounted on the live Library and in storage, 24 Dec 2026, 19:00:** 96 quotes; all 32 of Week 1 are byte-for-byte the Week 2 files; Week 1 Friday Intermediate has 177.1 minutes, 2 min 54 s short.
9. **Deploy log:** `Quotes, Week n: …` lists them, checks the files, and rehearses 7 days on the live Library. `Item:` lists every quote and song with its size (same size = a copy), and `Storage:` names any uploaded file that never reached the Library.
10. **Tests:** `lib/quotes.test.ts`.
11. **Zip files in the Library upload (24 Dec 2026):** the owner drops a week's zips (`radio-week4-sunday-viral-sfx-advanced.zip`) straight on the drop zone, no choices needed. `lib/week-zip.ts` (own reader, no package, in the browser) takes week and day from the zip's name (else from the panel) and kind and level from each file's name; music beds are left out; a name that says nothing is refused, never guessed. The same title already in that week and day is refused by the server, so an interrupted drop can simply be repeated. Checked on the owner's 42 Week 4 zips: 420 lessons (15 per day and level), 56 station IDs, 56 phrases, 2.0 GB. Tests: `lib/week-zip.test.ts`.

---

## 25. The station without its database (24 Dec 2026)

1. **What happened:** on 24 Dec 2026 at 21:50 Neon began refusing every request with HTTP 402 ("exceeded the quota"), during hundreds of Week 4 uploads. The station went off air and the Studio showed "Application error". Which limit ran out was not confirmed (most likely the monthly transfer: every saved file re-plans the day and reads the whole Library).
2. **Backup:** when the day can't be built from the database, `getDaySchedule` (`lib/station.ts`) uses `lib/backup-station.ts` with `data/backup/library.json`: same rules (`programDay` + `buildDay`), same day for everyone, never cached in place of the real one. After a failure the database is tried again every 60 s, so the normal programme returns by itself.
3. **It holds:** both Christmas days, all of Week 2 and Week 3, the 96 quotes of Weeks 1 to 3 and Week 1 without its Monday/Tuesday lessons (they aren't needed: 26 and 27 Dec are Week 1, Week 2 starts on 28 Dec, Week 3 on 4 Jan and then repeats). No songs. **Not in it:** Week 4, the Studio, uploads and script requests. Its week changes are fixed dates, not the Ready rule.
   - **Repeats (owner rule, 24 Dec 2026, 22:15):** no lesson repeats before every lesson of its level has aired that day, checked for 24 Dec to 10 Jan (only the morning of the 24th breaks it, before the top-ups). The owner heard "What Child Is This" 4 times on the 24th: it is one lesson per level (16:39, 19:00, 21:00, 22:10), and going to the backup at 22:11 started it again for people already listening. So both Christmas days are frozen in `aired` and stay on it even when the database is back (`heldDays`); the 25th was searched so that the same carol comes back within 2 hours only twice. When the database returns in the middle of another day, `ensureAutoDay` keeps what the backup aired (`backupSlots`). A day the database had already planned before it failed is not joined up like this.
   - **Transcripts:** every backup lesson carries the version of its prepared script; while the database is down `/api/transcript` reads the lines from `data/transcripts` (`lib/backup-transcripts.ts`), with the same live-window rule. After changing the library file run `.timing/w4/addver.mjs`.
4. **Not updated by itself:** lessons uploaded or deleted later are not in it. Make it again when weeks change (`.timing/w4/mkback.mjs`: file names and sizes of the owner's local MP3s matched to storage).
   - **Less database traffic (24 Dec 2026):** uploads re-plan and refresh once per group (`finishUploads`), not once per file; the deploy compares stored scripts by md5 and no longer downloads them all; the programmer reads only the columns it needs. Keep it so: the free plan allows 5 GB a month.
5. **Deploys** go on when the database answers 402 (no migrations, seed or import; storage is listed in the log as `[storage]`). Any other database error still stops them.
6. **Studio:** `app/studio/error.tsx` explains it in place of "Application error".
7. **Tests:** `lib/backup-station.test.ts` (24 Dec to 10 Jan: level, week, special, every file has an address, no long silence).

---

## 26. PERMANENT INVARIANT: Turso, saved copies first, free limits watched (owner request, 25 Dec 2026)

> Replaces Neon everywhere above. Where an older section says Neon, read Turso; §4's rule (no listener request reaches the database) is now stricter.

### Guia do Professor Denny: o Studio com o novo banco de dados

**Enviar áudios**
1. Abra **Studio → Library**.
2. Em **Upload as**, clique em **Lesson**, **Station ID**, **Phrase of the Hour** ou **Quote**.
3. Para Lesson, clique no nível em **Level**. O nível de cada Quote vem do nome do arquivo.
4. Em **Week**, clique na semana. Em **Airs on**, clique no dia (ou nos dias).
5. Arraste os MP3s para a caixa **Drop files here**. Também pode arrastar os arquivos .zip de uma semana: eles se organizam sozinhos pelo nome.
6. Deixe a página aberta até cada arquivo mostrar **Added**. Se a internet cair, arraste os mesmos arquivos de novo: os que já entraram são recusados, nada fica repetido.

**Importar e aprovar roteiros:** Studio → Transcripts, passo a passo em §21.

**Ver se a semana está pronta:** Studio → Weeks. **Ready** = entra no ar sozinha na segunda-feira dela, às 00:00. **Not Ready** = a página diz o que falta.

**Ver o uso do banco de dados:** Studio → Database.

| Aviso | Significado | O que fazer |
|---|---|---|
| Nenhum aviso | Uso abaixo de 50%. | Nada. |
| Amarelo: **50% of the free database is used** | Metade do limite grátis do mês. | A rádio está bem. Envie só o necessário neste mês. |
| Vermelho: **75% …** | Perto do limite. | Pare de enviar e importar até o mês virar. |
| **The Studio is waiting for its new database** | O Turso ainda não está ligado ao projeto na Vercel. | Ligue o Turso na Vercel. A rádio continua tocando. |
| **The Studio can't open right now** | O banco não respondeu. Nada foi apagado. | Espere um pouco e clique em **Try again**. |

**O banco antigo (Neon):** quando ele abrir de novo (provavelmente em 1º de janeiro de 2027), clique uma vez em **Studio → Database → Copy the old database now** e deixe a página aberta até aparecer **Done**. Isso traz os pedidos de roteiro antigos e as suas correções. Não apague o banco antigo na Vercel antes disso.

### How it works
1. **Database:** Turso free plan (libSQL), on the owner's account, connected through Vercel → Storage. Variables: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`. `lib/db/schema.ts` is SQLite; migrations in `drizzle-turso/` (the old `drizzle/` folder is history). `lib/db/client.ts` opens it; `file:…` works for tests. Two triggers at the end of `0000_turso_start.sql` (`templates_gone`, `assets_gone`) do what Postgres' cascades did: append them again if that file is ever regenerated.
2. **Limits (turso.tech/pricing, 25 Dec 2026):** 5 GB, 500 M rows read and 10 M rows written a month. The whole Library with 1,533 transcripts takes 69 MB. `lib/db/usage-meter.ts` counts the rows in Turso's own answers, `lib/db-usage.ts` adds them up per month; every Studio page warns at 50% and turns red at 75%.
3. **Listeners use saved copies:** schedule and transcript lines come from the CDN and the data cache. Each day built is also kept with all its transcripts as a last good copy (`lib/last-good.ts`). Database down = last good copy, then `data/backup` (§25); tried again every 60 s. Text and Portuguese show in all three cases.
4. **The backup renews itself:** every deploy with a working database writes `data/backup/library.json` and the owner's own transcripts into that deployment (`scripts/refresh-backup.ts`, `lib/backup-refresh.ts`), with the weeks as the Ready rule sees them. The copy in git is the fallback.
5. **The move:** Neon refused every request, so nothing could be exported from it. The Library was rebuilt from the storage list, the owner's local MP3s and the script files: `data/rebuild/library.json`, 2,696 files, the same ids as the backup, counts equal to the 24 December deploy log. `scripts/move-to-turso.ts` loads it once. Rows have `origin = 'rebuilt'` until the owner edits them.
6. **Neon later:** `lib/old-database.ts` first copies every table row by row, unchanged, into `old_database_copy` (compressed, goes on after an interruption), then adds only what Neon alone knew: script requests, owner's edits and approvals, templates. It never overwrites what the owner changed since the move, and never deletes. Deploys try it too.
7. **Deploy** (`scripts/deploy-setup.ts`): no Turso or no answer = the deploy goes on and the station plays from its copies.
8. **Login** checks `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` directly, so it works without a database.
9. **Week 4 is READY (25 Dec 2026, 12:14):** 420 lessons, all with transcript and proven sync. The last 74 (Sunday, Saturday Advanced) were uploaded through the Studio from the owner's folder. Due on air 11 Jan 2027. Week 1 got its missing Friday Intermediate lesson the same day (§19.10).
   - **Live since 25 Dec 2026, 10:46:** the owner connected Turso through Vercel; the deploy filled it in 12 s (2,696 items, 1,533 transcripts).
10. **Tests:** `lib/turso.test.ts` (counts, readiness, 26 Dec to 10 Jan, uploads during the day, copy and merge of Neon, limits, renewed backup) and `lib/studio-turso.test.ts` (every Studio action on a real SQLite database).

---

## 27. New Year special (owner request, 26 Dec 2026)

> 31 December 2026 (day 364) and 1 January 2027 (day 365). Everything in §22 holds; only what is new is written here.

1. **Same rule as Christmas:** two entries in `SPECIALS` (`new-years-eve`, `new-years-day`), chosen by station date and file name (`NewYear-DEC31-…`, `…-NewYearsEve-…`, `NewYear-JAN1-…`, `…-NewYearsDay-…`). Nothing is stored, switched or deleted. 2 January 00:00 is normal Week 2 programming by itself.
2. **Audio (owner's folder, measured):** 15 lessons per level and day, no top-ups. Dec 31: 202.3 / 214.8 / 206.6 / 229.9 minutes; Jan 1: 218.6 / 203.9 / 203.8 / 251.0. Eight station IDs and eight phrases a day.
3. **Whole hours (`byHour`, `programLongHour` in `lib/scheduler.ts`):** these lessons are 13 to 17 minutes long, so three of them never fit two half hours. The hour is planned as one piece: time at :00, then lessons with quotes, IDs and phrases between. The :30 announcement airs exactly at :30 when the lessons can split there, else at the first break after it (up to 7.7 minutes later in the rehearsal). A lesson is never interrupted (§20).
4. **Quotes:** a special with quotes of its own at all four levels plays only those; until they are uploaded the active week's play. A special's quotes never air on another day. The folders hold 20 and 17 quotes; the owner asked for 16 a day (4 per level), so five were left out: Eve *We Are What We Repeat*, *The Secret of Change*, *Write It Down*, *Courage to Start*; Day *Growth and Comfort*.
5. **Rotation:** as §22.3, one queue per level. Rehearsal: all 15 of a level air before any repeats, closest repeat 12.7 hours.
6. **Transcripts:** `data/transcripts/new-years-<eve|day>-<level>.json`, `syncProof` on every MP3. **How sync was proven:** two independent timing methods agree on all but 41 of 10,170 lines; those were settled by the recognizer or by hand. 9,460 lines were heard at their time by the speech recognizer, at least 76% of every beginning, middle and end third of every lesson. The other 710 lines (the recognizer misheard them) rest on both timing methods agreeing within 0.25 s (710 of 710), the right teacher speaking at that moment (709 of 710) and a heard line next to them (709 of 710). No line lights early, none more than 0.2 s late. Tools: `.timing/ny`.
7. **Upload order:** the code and the scripts of a day are deployed first, then its MP3s: the script attaches to each file as it arrives. The Studio's zip upload knows these names (`NewYear-DEC31-<Level>-…`, `lib/week-zip.ts`).
8. **`RULES_VERSION` stays 7:** normal days are programmed exactly as before, and each upload plans the coming days again (§22.3), so today is not disturbed by the deploy.
9. **Tests:** `lib/new-year.test.ts` (real names and lengths in `lib/fixtures/new-year-lengths.json`).

---

## 28. PERMANENT INVARIANT: one filler at a time (owner rule, 27 Dec 2026)

> Changes these older rules, by the owner's request: the station ID and the phrase no longer open the hour together (§5.4, §13.1, §20.2), hour ends are no longer filled with chains of fillers (§14.6), fillers rotate by day instead of in bags over midnight (§14.3, §17.6, §22.4, §24.4), and long gaps are no longer allowed to be filled at any price ("never gaps", §24.3). Lessons, levels, weeks, days, specials and the time announcement stay as they were.

1. **Fillers** = station ID, Phrase of the Hour, Quote of the Hour. **At most one between two lessons, never two in a row** (the time announcement between them doesn't count as a break), **never the same kind twice running**. Usually: time, station ID, lesson, quote, lesson · time, phrase, lesson, quote, lesson.
2. **Never at the same clock time two days running:** a filler never airs in a clock hour (or within half an hour of a time) where it aired the day before. Weeks 1 and 2 hold copies of the same 32 quotes: `fillerKey` knows a quote by its title and author, not its file.
3. **Never early within a day:** all of the day's station IDs, phrases, and quotes of the level air before any of them repeats; what already aired today counts. After that the longest possible time passes before one returns.
4. **How** (`lib/scheduler.ts`): lessons first; `chooseKinds` gives every gap its kind (the hour's missing kinds first); at the end of the day `settle` → `assignFillers` picks the items, seeded by kind, level, week, weekday and day (a matching, so a solution is found whenever one exists). `rotation["_fillers"]` keeps when each filler aired that day, for the next one; for a day stored before this rule `startRotation` reads its slots.
5. **A filler gives way before a lesson does.** With two very long lessons in both halves an hour may have no quote (a few hours a week in Weeks 3 and 4).
6. **Known cost: pauses.** One filler per lesson can't fill the hour, because the lessons are 8 to 17 minutes long. What is left is shared out as short pauses of the silent bed: about 40 to 105 minutes a day in Weeks 2 to 4 (up to 132 on one day), 115 to 165 in Week 1, 105 to 135 on the New Year days; the longest single pause is about 2 minutes. Before: about 3 minutes a day. "Next up" skips the pauses. **Soft sound (owner OK, 27 Dec 2026):** pauses of 8 s to 3 minutes play one calm chord made by code (`lib/audio/pause-wav.ts`, served static at `/audio/pause-sound?v=1`, no copyright), well under the voices, fading out before the next item (`lib/pause-sound.ts`; iPhones ignore the fade, not the sound). Swapped in when the day is served (`withPauseSound`), so the programme and its audits don't change.
7. **Songs:** none is scheduled on any day; the 19 Christmas files stay in the Library and never air (§22.3, §24.7).
8. **Tests:** `lib/fillers.test.ts` (real Library, 24 December to 24 January, day by day). `auditFillers` checks a day; the deploy log prints it for the next 15 days (`Fillers, day …`) and lists any song slot in a stored programme.

---

## 29. PERMANENT INVARIANT: teacher names (owner rule, 29 Dec 2026)

> The teacher's name is spoken only in a lesson's opening introduction and closing, never before each turn. The transcript shows a speaker's name only when the speaker changes, never the same one twice in a row.

1. **Transcript:** `startsSpeakerBlock` (`lib/transcript.ts`): lines that follow by the same teacher stand together under one name. The stored lines are unchanged (one line = one highlighted sentence, exact sync); this is display only, for every week and special.
2. **Audio:** the 21 Week 2 Tuesday top-ups (all four levels) were recorded with "Denny." / "Anna." alone before nearly every turn. §19 once called this a "marker sound"; it is the name (recognizer on the isolated sound against the line's speaker: 261 right, 0 wrong). All 2,074 prepared lessons were screened on their first quarter, and all 805 station IDs, phrases and quotes: no others. "See you tomorrow, Anna." and the like are dialogue and stay.
3. **No re-recording, no re-encoding:** `lib/mp3-mute.ts` sets the volume number of the MP3 frames inside a name to zero. Same size, same length; decoded, every sample outside those moments is identical, so all line times hold. The moments are in `data/spoken-names/*.json` with the SHA-256 before and after (1,922 names).
4. **Deploy:** `scripts/remove-spoken-names.ts` checks the owner's file by SHA-256, stores a clean copy under `audio/lesson/names-removed/` and points the lesson to it (same id, title, length, days, transcript: no re-planning). **The owner's files are never changed or deleted**; the deploy log lists them as "In storage, not in the Library". Uploading an original again is fine: the next deploy cleans it.
5. **For new recordings:** don't let the voice tool read the speaker labels ("Denny:", "Anna:").

---

## 12. Current state

> Rewrite this section at the end of every phase.

- **Phase:** L1–L3 done and **live since 19 Dec 2026** at https://english-radio.vercel.app (on air with the silent bed). **Next:** PROGRESS 3.3b: owner signs in, uploads lessons, auto-programs the first day. Then L4 only if wanted.
- **Deployment:** GitHub `professordannyg-glitch/english-radio` (private, `master` auto-deploys). Vercel project `english-radio`, team `professor-denny` (Hobby). Neon store `neon-erin-cloud` (Free; Production + Preview only, not Development). Blob store `english-radio-blob` (public, iad1). `vercel-build` runs `scripts/deploy-setup.ts` (migrations, then the idempotent seed once ADMIN_* exist) before `next build`. Secrets: `ADMIN_EMAIL` (Config), `AUTH_SECRET` + `ADMIN_PASSWORD_HASH` (Secret, Production only) set by the owner with `pnpm setup-secrets` (asks the password with * masking; plain ASCII only, because accents typed on the Brazilian keyboard reached the console differently from the browser and broke login; run it in a normal PowerShell window, since the app's terminal panel doesn't pass keys to the raw-mode prompt; then **redeploy**, because the seed copies the hash into the users table only at build time). Owner login verified on the live site 19 Dec 2026. This folder is `vercel link`ed (.vercel/ is git-ignored). The Vercel CLI refuses agent `env rm`; delete variables on the website.
- **Location / git:** repo root `D:\wave\wave` (external drive; `D:\wave` also holds unrelated Review 9 files, leave them alone). **All phases are on `master`** (fast-forwarded to f01e2af on 19 Dec 2026; the `feat/*` branches remain as history). Remote `origin` = GitHub (see Deployment).
- **Versions:** Next 15.5, React 19.1, Tailwind 4.3, TS 5.9, Vitest 5, ESLint 9, drizzle-orm 0.45 / drizzle-kit 0.31, next-auth 5.0.0-beta.32, @vercel/blob 3, @neondatabase/serverless 1.2, music-metadata 13.6. `package.json` has `"type": "module"`.
- **Listener side (L1):**
  - `lib/station.ts`: `getDaySchedule(dayIndex)` builds the day (override → default template → `buildDay` with the station bed) inside `unstable_cache` (tag `schedule`, 6 h revalidate); returns null when unprogrammed or the DB is unreachable. `getPlayerSchedule` adds tomorrow's first segment. Timeline saves and library edits/deletes call `revalidateTag("schedule")`.
  - `/` server-renders `StationPlayer` (or a "getting the studio ready" empty state) with the one-liner and a footer crediting Professor Denny (no link).
  - `components/player/station-player.tsx`: play/pause (always rejoins live), live pill, level pill, now/next, elapsed/remaining, drift correction, segment hand-off, retry with back-off, offline/reconnecting messages (only after a 2 s stall), "Tap to listen" overlay when autoplay is blocked, Media Session metadata + actions.
  - `frequency-line.tsx`: canvas line, amber = aired; waves with a Web Audio analyser when the audio host sends CORS headers (falls back to a flat moving line; reduced motion = flat).
  - `today-list.tsx`: next 24 hours by level in the listener's own time zone, rendered after mount.
  - `components/station-name.tsx`: the name in the display face (`compact` = "Prof. Denny Radio." for the studio header). Metadata, login and studio renamed.
- **Programming (L2):** asset kinds `lesson | station_id | phrase | promo | music_bed | bed` + `level` (migration `0001_learning_levels`, hand-edited to convert old rows before re-typing; not yet run against a real database). Library: level picker on upload and edit (lessons and phrases only), level totals on the library page, size warning after upload when a file is stereo or above 64 kbps (from music-metadata channels/bitrate). Timeline: level bands under the ruler, new kind colours, auto-program uses the hour clock (§5.5).
- **Launch (L3):** invitation removed everywhere (scheduler, upload kinds, home footer now credits Professor Denny without a link); one-year `cacheControlMaxAge` on uploads; `app/manifest.ts` + static icons (`app/icon.tsx`, `app/apple-icon.tsx`, `app/icons/[name]/route.tsx` force-static, drawn by `lib/brand-icon.tsx`); `StationName` gives screen readers the name in one piece; README rewritten for the owner; `.env.example` trimmed (no cron/HLS), `cronSecret` removed from `lib/env.ts`.
- **Installable app (PWA, 19 Dec 2026):** `public/sw.js` (service worker: offline fallback for page loads only; never caches audio, API or the schedule; served no-cache via `next.config.ts`), `app/offline/page.tsx`, `components/install-app.tsx` (registers the worker; "Install the app" button via `beforeinstallprompt` on Chrome/Edge/Android; Add to Home Screen steps on iPhone/iPad; hidden once installed), manifest `id` + portrait, `appleWebApp` metadata. No app-store apps (Apple $99/yr, Google $25): owner budget is free only.
- **Earlier work (P1–P5, still valid):** tokens + fonts, Drizzle schema + migration `0000`, scrypt + Auth.js `requireAdmin()`, seed + hash scripts, pure scheduler, Blob upload library, drag-drop timeline with templates and today-only override.
- **Strict levels (19 Dec 2026):** see §13. Live check before the fix showed Elementary lessons at 00:00 (Beginner) and a silent Elementary hour.
- **Shuffle-bag rotation (19 Dec 2026):** see §14; migration `0003_auto_days` (tables `station_days`, `station_settings`).
- **Script requests (19 Dec 2026):** see §15.
- **Weekdays per level (20 Dec 2026):** see §16; migration `0006_lesson_days`.
- **12-hour cycle (20 Dec 2026):** see §17; migration `0009_twelve_hour_cycle`.
- **Live transcript + sharing (21 Dec 2026):** see §18; migration `0010_lesson_transcripts`. **Bulk import (§18.11):** the full week, all four levels each (420 lessons, 28 files, EN + PT): `data/transcripts/<weekday>-<level>.json`. Monday and Tuesday checked against the live Library; Wednesday–Saturday (240) matched to the owner's local MP3s and imported 21 Dec 2026 after the owner confirmed live sync was exact (deploy 59c4730: 240 saved, 0 unmatched). **Sunday (60)** imported 22 Dec 2026 on the redeploy after the owner uploaded the Sunday MP3s (60 saved, all exact). Full week live: 420 of 420. Check the Vercel build log (`[transcripts]`) for any lesson the live Library didn't match.
- **Four weeks (22 Dec 2026):** see §19; migration `0011_four_weeks`. On that date Week 1 had 20 of 28 cells at 180 minutes; short: Monday (all four levels), Tuesday Beginner and Elementary, Friday Elementary and Intermediate. Week 1 keeps playing until Week 2 is Ready, but after Week 4 it only returns if it is complete itself. **Week 2 (23 Dec 2026):** 563 lessons (420 + 143 top-ups), 112 station IDs, 112 phrases and 42 music beds (half of them came with the top-ups); every day+level has 181–196 minutes, and all 563 transcripts are prepared with proven sync (§19.6). The live Library check in the build log of 72d6e1f says **Week 2 is READY**, with auto-program ON; it starts by itself on Mon 28 Dec 2026, 00:00 station time (day 361).
- **Week 3 (24 Dec 2026):** 420 lessons uploaded by the owner, all transcripts prepared (§19.10); its Monday is 4 Jan 2027 (day 368). Week 4 has no audio yet.
- **Live time announcement (22 Dec 2026):** see §20; migration `0012_time_announcement`.
- **Transcripts by the owner (23 Dec 2026):** see §21; migration `0013_transcript_doubts`.
- **Christmas special (24 Dec 2026):** see §22; no migration. 44 Christmas Eve and 44 Christmas Day top-ups added the same day (15 lessons per level on both days).
- **Clean titles for listeners (24 Dec 2026):** see §23; no migration.
- **Quotes (24 Dec 2026):** see §24; migration `0014_quote_kind`.
- **Repeats audit (24 Dec 2026):** strict rotation on special days (§22.3) and no quick repeat in the normal weeks (§17.4); the four levels planned together on special days and uploads caught up during the day (§17.4, §22.3); `RULES_VERSION` 7 (7 = quotes on special days), no migration.
- **Database over its limit (24 Dec 2026):** see §25. **Moved to Turso (25 Dec 2026):** see §26; live since that day.
- **New Year special (26 Dec 2026):** see §27; no migration. **Both days are uploaded (26 Dec 2026, 22:25):** 92 files each (60 lessons, 8 station IDs, 8 phrases, 16 quotes), 120 of 120 lessons with a proven transcript, filed under Week 2 Thursday and Friday.
- **Two natural voices for the live time (31 Dec 2026):** see §20.4; no migration, no `RULES_VERSION` change.
- **Fillers one at a time (27 Dec 2026):** see §28; `RULES_VERSION` 8, no migration.
- **Tests:** 602 passing (incl. exact measured line starts, §18.5, and the plain-Node load check for the deploy import) (transcript, import + share tests from §18; scheduler covers strict level matching (§13), the level cycle, local times and the learning-block auto-program; library covers levels and the size warning).
- **Verified in the browser (with a temporary page and test tone, deleted before commit):** playback in sync with the clock, seamless segment hand-off, pause/play rejoins live, level pill and Today list correct, mobile layout. L2: auto-program in the timeline with test data (hour order and level bands correct, no gaps). L3: production build checked in the browser (manifest + icons serve, no layout shift, contrast 10.1 and 6.7 : 1). **Not verified:** Lighthouse score (CLI couldn't launch Edge here), the analyser wave with real Blob audio (needs CORS on the storage), the autoplay overlay (the pane allows autoplay), Media Session on a phone, and upload and save on the live site (owner's step).
- **Known issues:** the Elements drive (D:) can disconnect; check `git status` after reconnecting. Dev server can't fetch Google Fonts on this PC (TLS inspection); fine on Vercel. Don't run `pnpm build` while the dev server is running (shared `.next`; stop it or delete `.next`). pnpm on D: can hit a transient `copyfile UNKNOWN`; rerun.
- **Owner decisions made (19 Dec 2026):** stay on Vercel Blob; moved to Vercel Pro; donation card approved (PayPal + PIX, `components/listener/donate-card.tsx`); CEFR badges (A1–C2 + Business English) under the headline (`components/listener/level-badges.tsx`) and CEFR chips per hour (`LEVEL_CEFR` / `cefrLabel` in `lib/scheduler.ts`: Beginner A1, Elementary A2, Intermediate B1–B2, Advanced C1–C2).
- **Known risk:** Blob's 10 GB/month transfer ≈ 460 listener-hours. Watch Vercel → Usage; R2 swap if it runs out.
