# Infrastructure Configuration Requirements

This document lists the exact external service setup managed by **ChatGPT** and the **Project Owner**. Never commit real credentials or `.env.local`.

## 1. Supabase (Dev now, Prod in Phase 5)

1. Create a **Dev** Supabase project (EU region recommended, e.g., Frankfurt/Ireland).
2. Enable **Discord** under *Authentication -> Providers -> Discord* using your Dev Discord App `Client ID` and `Client Secret`.
3. Under *Authentication -> URL Configuration*:
   - **Site URL:** `http://localhost:3000`
   - **Redirect URLs allowlist:**
     - `http://localhost:3000/auth/callback`
     - Approved Vercel Preview callback URLs (and production `https://<domain>/auth/callback` on the Prod project).
4. Copy `Project URL`, `Publishable Key` (or anon key), and `Service Role Key` into `.env.local` (and Vercel Preview/Dev env settings).
5. Apply SQL migrations in order from `supabase/migrations/`.
6. *(Phase 4, if on Vercel Hobby)* Confirm `pg_cron` and `pg_net` extensions are available under *Database -> Extensions*.

## 2. Discord Developer Portal (Dev now, Prod in Phase 5)

Portal: `https://discord.com/developers/applications`

1. Create a Dev application (e.g., `WoW Forever Raid Manager (Dev)`).
2. Under **OAuth2 -> Redirects**, add `https://<dev-supabase-ref>.supabase.co/auth/v1/callback`.
3. Copy OAuth2 `Client ID` and `Client Secret` into Supabase Auth -> Discord.
4. *(Phase 4)* Create the Bot user, store `DISCORD_BOT_TOKEN` and `DISCORD_APPLICATION_ID` in server-only env vars.
   - Least-privilege bot permission integer: **`19456`** (`View Channel` 1024 + `Send Messages` 2048 + `Embed Links` 16384).
   - No Privileged Gateway Intents required.
   - Prepare a test Discord server with two test accounts (DMs enabled vs. DMs disabled).

## 3. Blizzard Battle.net API (Verified for Phase 2)

Portal: `https://develop.battle.net/access/clients`

1. API client created and tested against a real EU PvP character; store `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` in server-only env vars.
2. Verified contract details:
   - Character lookup uses `first-name–surname` slugs without realms.
   - Specializations endpoint returns active and alternative talent groups via `is_active` and `spent_points`; derive specs from talent point distribution.
   - Do **not** implement equipment or item-level lookups.
3. Save anonymized JSON responses (no tokens) under `tests/fixtures/armory/` for Phase 2 unit tests.

## 4. Vercel

1. Connect `https://github.com/Lauritsbrix/wowForever-raidplan` with Framework Preset `Next.js` and Package Manager `pnpm`.
2. Separate Preview/Dev environment variables from Production environment variables.
3. **Cron Decision (before Phase 4):**
   - **Vercel Hobby** only supports once-per-day cron with +/-59 min jitter (cannot meet the 5-minute reminder SLA).
   - Use **Vercel Pro** (every 1-5 min cron) **or** **Vercel Hobby + Supabase `pg_cron` + `pg_net`** calling `/api/cron/reminders` with `Authorization: Bearer <CRON_SECRET>`.
