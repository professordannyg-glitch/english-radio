# WAVE — progress

> Resume: "read CLAUDE.md and PROGRESS.md, then continue from the first unchecked item".
> One phase per turn. Each phase closes with: build/lint/test green → commit → update CLAUDE.md §10 → tick boxes → /compact.

## Step 0 — Project memory
- [x] CLAUDE.md written (stack, folders, scheduler, naming, discipline, design, current state)
- [x] PROGRESS.md written
- [x] Owner context captured: library over 24 h, 10+ jingles/ads, 10+ talk/news, America/Sao_Paulo

## P1 — Scaffold + design tokens
- [x] 1.1 Next.js 15 App Router + TS strict + pnpm, git init
- [x] 1.2 Tailwind v4 + WAVE tokens (#0B0D10 / #F5A524 / #5B8DEF), fonts (Geist + display face)
- [x] 1.3 shadcn/ui installed and re-themed
- [x] 1.4 Empty routes render: `/`, `/studio`, `/studio/library`, `/studio/timeline`, `/api/now` stub returning real shape
- [x] 1.5 Vitest + ESLint configured, `lib/env.ts`, `.env.example` started
- [x] 1.6 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P2 — Database
- [x] 2.1 Drizzle schema: users, assets (kind, artist, weight, durationSec, blobUrl), templates, template_segments, day_overrides, listen_heartbeats
- [x] 2.2 Neon client (Node runtime) + first migration
- [x] 2.3 Seed script: admin user from env, demo template, silent station bed
- [x] 2.4 Auth.js credentials provider, /studio gated
- [x] 2.5 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P3 — Scheduler (pure) + tests
- [x] 3.1 Day-clock math: dayIndex, secondsOfDay, currentSeg (binary search), seekOffset, next (with day wrap)
- [x] 3.2 `buildDay` (template + today-only overrides)
- [x] 3.3 Gap healing: missing audio → bed, drift shorter/longer, holes, overlaps, midnight trim; invariant check
- [x] 3.4 Seek rules: `canSeek`, no forward, catch-up snap back to live
- [x] 3.5 Repeat rules: artist 60 min, weighted seeded picks, low-weight deprioritised, pool rotation, relaxation order
- [x] 3.6 Clock format helpers (jingle every 4, ads :15/:45, news :00) + `formatStationTime` in America/Sao_Paulo
- [x] 3.7 Vitest suite green, nothing else consumes the scheduler yet
- [x] 3.8 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P4 — Upload + library
- [x] 4.1 Blob upload route (Node runtime, auth-checked)
- [x] 4.2 music-metadata probe: duration, title, artist; store in `assets`
- [x] 4.3 /studio library: list, search, edit (kind, artist, weight), delete
- [x] 4.4 Empty state + skeleton for the library
- [x] 4.5 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P5 — 24-hour timeline builder  ⚠ budget cut line
- [ ] 5.0 Check weekly budget; if tight, propose a vertical schedule list instead of drag-drop and let the owner decide
- [ ] 5.1 24 h ruler, drag-drop from library, snap to 5 s
- [ ] 5.2 Red gap blocks shown for manual edits (healed before air)
- [ ] 5.3 "Auto-program the whole day" with repeat rules; output never has gaps
- [ ] 5.4 Jingle every 4 tracks, ads at :15/:45, news bed at :00
- [ ] 5.5 Save as template; today-only overrides
- [ ] 5.6 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P6 — Listener player
- [ ] 6.1 Server-rendered true state on first paint; rAF advance; re-sync every 30 s + visibilitychange
- [ ] 6.2 Hero player, live pill, frequency-line progress, now / next
- [ ] 6.3 Today's schedule with catch-up (backward only, "Back to live")
- [ ] 6.4 Media Session API, PWA manifest
- [ ] 6.5 Autoplay fallback overlay, offline + reconnect states
- [ ] 6.6 LIVE_HLS_MODE adapter (hls.js), default false
- [ ] 6.7 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P7 — Design polish
- [ ] 7.1 Motion 200–400 ms ease-out, prefers-reduced-motion
- [ ] 7.2 Dark / light themes
- [ ] 7.3 Mobile sticky mini-player, thumb-reachable controls
- [ ] 7.4 Empty states + skeletons on every page
- [ ] 7.5 WCAG AA pass, keyboard shortcuts
- [ ] 7.6 build / lint / test green → commit → CLAUDE.md §10 → /compact

## P8 — Ops + delivery
- [ ] 8.1 Analytics heartbeat (`/api/heartbeat`)
- [ ] 8.2 `/api/cron/rollover` (CRON_SECRET-protected) + `vercel.json` cron entry
- [ ] 8.3 `.env.example` complete and commented
- [ ] 8.4 README: local setup, Neon + Blob provisioning, `vercel link`, env vars, deploy, LIVE_HLS_MODE
- [ ] 8.5 Deploy walkthrough; Lighthouse mobile ≥ 90, no layout shift
- [ ] 8.6 build / lint / test green → commit → CLAUDE.md §10 → /compact
