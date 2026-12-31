# Professor Denny English Radio — progress

> Resume: "read CLAUDE.md and PROGRESS.md, then continue from the first unchecked item".
> One phase per turn. Each phase closes with: build/lint/test green → commit → update CLAUDE.md "Current state" → tick boxes → /compact.
> **Direction changed on 18 Dec 2026** (from the generic "WAVE" music radio to an English-learning radio). The original P1–P5 are done and reused; the remaining work is re-planned below, simplest launch path first.

## Done (original WAVE plan)
- [x] Step 0 — project memory files
- [x] P1 — scaffold, design tokens, theme, empty routes (6375521)
- [x] P2 — Drizzle schema, migration, seed, Auth.js admin (56cdaf1)
- [x] P3 — pure scheduler: day clock, gap healing, seek rules, auto-program, tests (20f7e04)
- [x] P4 — Blob upload pipeline + library CRUD (7c31f99)
- [x] P5 — 24 h drag-drop timeline builder, templates, today-only overrides (308f51b)
- [x] Direction change — CLAUDE.md (mission, level blocks, copyright, free tiers, branding) and this plan rewritten

## L1 — Rebrand + listener player MVP (first: what listeners hear and see)
- [x] 1.1 Rename "WAVE" → "Professor Denny English Radio" everywhere (metadata, home, studio, login, manifest name); home one-liner for learners
- [x] 1.2 Cached day: `lib/station.ts` builds today's segments once (Next data cache, tag `schedule`, long TTL, rollover at station midnight); timeline saves call `revalidateTag`; listeners never hit Neon directly
- [x] 1.3 `/api/now` returns clock + cached segments with CDN caching (`s-maxage`), and server time for clock offset
- [x] 1.4 Home page server-renders the true state: hero player (play/pause), live pill, now/next, **current level** + when the next level starts
- [x] 1.5 Frequency line = segment progress (rAF) and reacts to the audio (Web Audio analyser, reduced-motion safe)
- [x] 1.6 Re-sync every 60 s + on `visibilitychange`; pause sync while hidden; never proxy audio (audio plays straight from storage)
- [x] 1.7 Autoplay-blocked overlay ("Tap to listen"), offline + reconnecting states
- [x] 1.8 Media Session API (lock-screen title, level, play/pause)
- [x] 1.9 Simple "Today" list by hour/level, shown in the listener's own time zone (scheduler helper, read-only)
- [x] 1.10 build / lint / test green → commit → CLAUDE.md current state → /compact

## L2 — Learning-block programming (makes the day sound like the new station)
- [x] 2.1 Migration: asset kinds `lesson | station_id | phrase | promo | bed` (+ optional `music_bed`), new `level` column; map old kinds (music/talk/news → lesson, jingle → station_id, ad → promo)
- [x] 2.2 Library: choose level on upload/edit; warn when a file is stereo or above 64 kbps (bandwidth rule)
- [x] 2.3 Rewrite `autoProgramDay`: 4-hour level cycle, hour clock (:00 station ID → Phrase of the Hour → lessons → ~:50 falaemcena.com invitation), lesson repeat rules; tests prove no gaps and correct levels per hour
- [x] 2.4 Timeline: level bands on the 24 h ruler; kind labels updated
- [x] 2.5 build / lint / test green → commit → CLAUDE.md current state → /compact

## L3 — Launch on free tiers
- [x] 3.0 Owner decisions (19 Dec 2026): **stay on Vercel Blob**; **remove the falaemcena.com invitation** so the station is clearly non-commercial on Vercel Hobby
- [x] 3.1 R2 storage swap: not needed (Blob chosen). Blob uploads now cached by browsers for a year to save transfer
- [x] 3.2 README: first launch step by step (Neon, Vercel, Blob, env, migrate, seed, first day), audio rules, free-tier limits, usage watching
- [x] 3.3a Live on the owner's accounts (19 Dec 2026): GitHub repo, Vercel project, Neon, Blob, secrets; migrations + seed run on deploy; station on air with the silent bed
- [ ] 3.3b Owner signs in at /studio, uploads first lessons, auto-programs and saves the first real day
- [x] 3.4 PWA manifest + static branded icons; accessibility checks (contrast, labels, heading name, lang); no layout shift. Lighthouse CLI could not launch Edge on this PC: run Lighthouse on the deployed site
- [x] 3.5 build / lint / test green → commit → CLAUDE.md current state

## L5 — Live transcript + sharing (21 Dec 2026, CLAUDE.md §18)
- [x] 5.1 `lesson_transcripts` table (migration `0010`), pure `lib/transcript.ts` (parse, estimate timing, clock sync, language modes)
- [x] 5.2 Player: scrolling transcript under "Now playing" (EN / EN + PT / PT, device-language default), share buttons (WhatsApp, Facebook, X, copy link)
- [x] 5.3 Studio → Transcripts: paste/upload script per lesson, preview, estimated times, save/remove
- [x] 5.4 Tests (sync, language toggle, missing transcript, sharing, no playback change); build / lint / test green
- [x] 5.6 Bulk import from one PDF per level + weekday: `data/transcripts/*.json` (split by lesson, Portuguese written in), matched by title + level + weekday, imported on deploy (`scripts/import-transcripts.ts`); Monday: all 4 levels, 60 of 60 lessons (Advanced, then Beginner, Elementary, Intermediate); Tuesday: all 4 levels, 60 of 60 lessons
- [x] 5.7 Live window only: `/api/transcript` serves ~3 min of lines while the lesson is on air (complete scripts are sold, §15)
- [x] 5.9 Exact sync: every Monday/Tuesday line start measured from its audio (`startSec` in the data files); deploy re-times untouched imports; player lights measured lines at their start
- [ ] 5.5 Owner: check the scroll on a phone during any Monday lesson
- [x] 5.8 Wednesday–Saturday scripts (240 lessons, EN + PT, starts measured from the local MP3s) imported 21 Dec 2026 after the owner confirmed live sync; 360 of 420 live
- [x] 5.9 Sunday: owner uploaded the 60 MP3s; redeploy imported all 60 (22 Dec 2026). Full week 420 of 420 live

## Cut or postponed (no harm to the listener experience at launch)
- **Cut:** `/api/cron/rollover` + `vercel.json` cron. The deterministic clock plus the cache rollover in 1.2 make it unnecessary.
- **Cut for now:** the per-listener analytics heartbeat. It writes to Neon for every listener and would burn the free compute; add a cheap aggregate counter later if wanted.
- **Removed (owner decision, 19 Dec 2026):** the hourly falaemcena.com invitation and the home-page link (Vercel Hobby is non-commercial).
- **Postponed (L4, only if budget allows):** Cloudflare R2 if Blob transfer runs out; catch-up playback of earlier segments; `LIVE_HLS_MODE` adapter; light theme; keyboard shortcuts; extra motion polish; studio-only polish (skeletons, timeline niceties); worldwide time-zone picker beyond the automatic local time.
- **Kept because listeners feel them:** Media Session, autoplay overlay, offline/reconnect states, PWA manifest, accessibility, reduced motion.

## L6 — Four weeks (22 Dec 2026, CLAUDE.md §19)
- [x] 6.1 Database, week rotation, Monday 00:00 advance, Week 1 move (nothing deleted)
- [x] 6.2 Studio: week tabs, uploads by week/day/level, Weeks page with Ready / Not Ready, red warnings, manual start
- [x] 6.3 Transcripts per week, sync proven in advance on the uploaded file, preview
- [x] 6.4 Tests and CLAUDE.md
- [x] 6.5 Week 2 top-ups: 143 lessons added, every day and level now has 181–196 minutes (needs 180)
- [x] 6.7 Live time announcement at :00 and :30 (CLAUDE.md §20)
- [x] 6.6 Week 2 scripts (420 of 420): translate, measure starts, write `syncProof`, commit as `week-2-<weekday>-<level>.json`
- [x] 6.8 Week 2 top-up scripts (143): translated, timed on the audio, sync proven, added to the same 28 files; all 563 rechecked with a fair listening test
- [x] 6.9 Weeks 3 and 4: scripts, translation, sync proof (Week 4 Ready 25 Dec 2026)
- [x] 6.10 Week 1 top-ups: all 11 scripts translated, timed, proven (Friday Intermediate "Night Market Electrician" added 25 Dec 2026)
- [x] 6.11 Studio → Transcripts: the owner imports a week's script PDFs, gets a report, previews and approves the sync (CLAUDE.md §21)
- [ ] 6.12 Owner: first import in Edge or Chrome on a computer (checks the quality of the browser's Portuguese)
- [x] 6.13 34 lines of old Week 1 transcripts with a broken character (�) corrected from the PDFs
- [x] 6.14 Christmas special, 24–25 Dec 2026 only (CLAUDE.md §22): programming, player and Studio labels, 32 transcripts with proven sync; 26 Dec returns to normal by date
- [x] 6.15 Christmas Eve top-ups: 44 lessons (15 per level), transcripts with proven sync, 24 Dec only
- [x] 6.16 Clean lesson titles for listeners, display only (CLAUDE.md §23)
- [x] 6.17 Christmas Day top-ups: 44 lessons (15 per level on the 25th), EN + PT, timed and proven; no lesson twice in one hour (CLAUDE.md §22)
- [x] 6.18 Repeats audit, every week, day and level: strict rotation on 24–25 Dec, at least 7 hours (now 11+) between two plays in the normal weeks (CLAUDE.md §17, §22)
- [x] 6.19 Christmas songs: 8 full gospel carols a day instead of music beds, 24–25 Dec only (CLAUDE.md §22)
- [x] 6.20 Lessons sounding repeated on 24 December: the four levels are planned together so the same carol stays apart, uploads during the day play before any repeat, 24-hour tests with every title (CLAUDE.md §17.4, §22.3)
- [x] 6.21 Week 3 transcripts: 420 lessons, EN + PT, timed and proven on the owner's MP3s (CLAUDE.md §19.10)
- [x] 6.22 Quote of the Hour replaces the week songs: Quote kind, level and week rotation, clean Now Playing titles (CLAUDE.md §24)
- [x] 6.23 Library upload takes a week's zip files and files every audio by its name (CLAUDE.md §24.11)
- [x] 6.24 Turso instead of Neon: schema, move, saved copies first, usage warning, Studio → Database (CLAUDE.md §26)
- [ ] 6.25 Turso connected (25 Dec 2026). Owner: one test upload; when Neon opens, "Copy the old database now"
- [x] 6.26 Fillers one at a time, never at the same clock time two days running (CLAUDE.md §28)
- [x] 6.27 Teacher names: shown only when the speaker changes; spoken names silenced in the 21 Week 2 Tuesday top-ups (CLAUDE.md §29)
- [x] 6.28 Live time: a natural American female and male voice taking turns, instead of the browser voice (CLAUDE.md §20.4)
