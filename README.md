# Professor Denny English Radio

A free 24-hour internet radio, 100% in English, for English learners everywhere, from beginner to advanced.
Every listener hears the same moment of the same programmed day. There is no streaming server: each browser
works out where the day is from the clock and plays the right lesson at the right second.

- **Listeners:** `/`: live player, current level, the next 24 hours in their own time zone. Can be installed on a phone (PWA).
- **Studio (you only):** `/studio`: upload audio, give lessons a level, auto-program a day, edit the 24-hour timeline.

Built with Next.js 15, Neon Postgres (Drizzle), Vercel Blob and Auth.js. It runs on the **free tiers** of Vercel, Neon and Vercel Blob.

---

## 1. What you need

- A computer with **Node.js 24 or newer** and **pnpm** (`npm install -g pnpm`).
- Free accounts at **[vercel.com](https://vercel.com)** (sign in with GitHub) and **[neon.com](https://neon.com)**.
- A **GitHub** account and this project in a GitHub repository (Vercel deploys from GitHub).

## 2. Audio rules (read before recording)

- **Only audio you own or have a licence to broadcast.** Your own lessons and segments, and royalty-free music beds with a licence that allows streaming. Never commercial songs, not even short clips. Keep each bed's licence.
- **Small files save the free bandwidth.** Export speech as **MP3, mono, 48 kbps** (32 kbps is fine for Listen and Repeat). Music beds: mono, 64 kbps. The studio warns you about heavier files.
- One hour of 48 kbps mono audio is about **21.6 MB**.

## 3. First launch, step by step

### 3.1 Create the database (Neon)
1. In Neon, create a project (any name, region close to Brazil, e.g. *AWS São Paulo* if offered, otherwise *US East*).
2. Open **Connection details**, choose **Pooled connection**, and copy the connection string (starts with `postgresql://`).

### 3.2 Create the Vercel project and the Blob store
1. Push this repository to GitHub.
2. In Vercel: **Add New → Project**, import the repository, and press **Deploy** (the first deploy may fail because settings are missing; that is fine).
3. In the project: **Storage → Create → Blob**, name it, and connect it to the project. Vercel adds `BLOB_READ_WRITE_TOKEN` for you.

### 3.3 Settings (environment variables)
In Vercel → your project → **Settings → Environment Variables**, add the values below (all environments).
Every variable is explained in [`.env.example`](.env.example).

| Name | Value |
|---|---|
| `DATABASE_URL` | the Neon connection string from 3.1 |
| `AUTH_SECRET` | a long random text, e.g. from `openssl rand -base64 32` or any password generator (40+ characters) |
| `ADMIN_EMAIL` | the email you will sign in with |
| `ADMIN_PASSWORD_HASH` | the line printed by `pnpm hash-password` (step 3.4; it asks for the password with hidden typing); never the plain password |
| `STATION_TZ` | `America/Sao_Paulo` |
| `STATION_EPOCH_UTC_MS` | `1767236400000` |
| `ALLOW_SEEK_FORWARD` | `false` |

### 3.4 Prepare the database from your computer
```bash
pnpm install
pnpm dlx vercel link          # choose the project you created
pnpm dlx vercel env pull .env.local
pnpm hash-password            # asks for your password (hidden); paste the printed value into Vercel as ADMIN_PASSWORD_HASH
pnpm db:migrate               # creates the tables
pnpm db:seed                  # admin account, silent station bed, an empty "Demo day"
```
Then in Vercel → **Deployments**, **Redeploy** the latest deployment so it picks up the settings.

### 3.5 Program the first day
1. Open `https://your-project.vercel.app/studio` and sign in.
2. **Library:** upload a few **Station IDs** ("You're listening to Professor Denny English Radio"), one **Phrase of the Hour** per level, and **lessons** for each level (choose the level before uploading).
3. **Timeline → Auto-program the whole day**, type a name, tick **Default day**, and save.
4. Open `/`: the station is on air.

Each hour plays: **station ID at :00 → Phrase of the Hour → lessons of the hour's level**. Levels rotate every hour (Beginner → Elementary → Intermediate → Advanced) and repeat 6 times a day.
A lesson does not repeat in a day until every lesson of that level has played. For a fresh day, upload more lessons and auto-program again.

## 4. Free-tier limits (checked December 2026, they change)

| Service | Free per month | What breaks first |
|---|---|---|
| Vercel Blob | 1 GB storage, **10 GB data transfer** | **Listening.** About 460 listener-hours a month at 48 kbps. When it runs out, audio stops for up to 30 days. |
| Neon | 100 compute-hours, 1 GB storage | Only your studio work uses it: listeners read a cached copy of the day. |
| Vercel Hobby | 100 GB transfer, 1 M function calls | Each listener checks the clock once a minute (≈ 60 calls per hour of listening). |

What already saves bandwidth: small mono files, browsers keep each audio file for a year (a returning listener doesn't download it again), and the schedule is cached, so listeners never wake the database.

**Watch your usage:** Vercel → your project → **Usage** (Blob data transfer) once a week. If listening grows past the free 10 GB, the cheapest move is to store audio on **Cloudflare R2** (free bandwidth). That is a code change: ask for it when you need it.

**Vercel Hobby is for non-commercial use.** The station has no ads or promotions. Keep it that way while on the free plan.

## 5. Everyday use
- **New audio:** Library → upload → Timeline → auto-program or drag items → save. Listeners get the new day within a minute.
- **Special day:** Timeline → *Today only*: replaces today only; remove it to go back to the default day.
- **Deleting audio** that is on the timeline: that slot plays silence until you re-program.

## 6. For developers
```bash
pnpm dev        # http://localhost:3000 (needs .env.local)
pnpm test       # unit tests (scheduler, timeline, library, env)
pnpm lint
pnpm build
```
Project memory and rules: [`CLAUDE.md`](CLAUDE.md). Plan and progress: [`PROGRESS.md`](PROGRESS.md).
Don't run `pnpm build` while `pnpm dev` is running (they share the `.next` folder).
