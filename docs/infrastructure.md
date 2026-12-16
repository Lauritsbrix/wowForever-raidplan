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
5. Apply all 7 SQL migrations in exact order from `supabase/migrations/`:
   1. `202612150001_phase1_core_schema.sql`
   2. `202612150002_phase1_rls_and_rpcs.sql`
   3. `202612150003_phase1_permissions.sql`
   4. `202612150004_phase2_characters.sql`
   5. `202612150005_phase3_raids.sql`
   6. `202612160001_phase4_consumes_and_discord.sql`
   7. `202612160002_discord_consumes_records.sql`
6. No `pg_cron` or `pg_net` extensions are required (all reminders are manual officer-triggered actions).

## 2. Discord Developer Portal (Dev now, Prod in Phase 5)

Portal: `https://discord.com/developers/applications`

1. Create a Dev application (e.g., `WoW Forever Raid Manager (Dev)`).
2. Under **OAuth2 -> Redirects**, add `https://<dev-supabase-ref>.supabase.co/auth/v1/callback`.
3. Copy OAuth2 `Client ID` and `Client Secret` into Supabase Auth -> Discord.
4. **Phase 4 Bot & HTTP Interactions Setup:**
   - Under **General Information**, copy **Application ID** (`DISCORD_APPLICATION_ID`) and **Public Key** (`DISCORD_PUBLIC_KEY`).
   - Under **General Information -> Interactions Endpoint URL**, set:
     `https://project-7bj55.vercel.app/api/discord/interactions`
     *(Discord sends a signed `PING` immediately — verify `DISCORD_PUBLIC_KEY` is configured in Vercel first.)*
   - Under **Bot**, store `DISCORD_BOT_TOKEN` in server-only env vars. No Privileged Gateway Intents are required.
   - Least-privilege Bot Installation URL:
     `https://discord.com/oauth2/authorize?client_id=<DISCORD_APPLICATION_ID>&permissions=19456&scope=bot%20applications.commands`
     *(Permissions `19456` = View Channel `1024` + Send Messages `2048` + Embed Links `16384`.)*
   - Register slash commands (`/consumes` and `/remind`):
     ```bash
     DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... node scripts/register-discord-commands.mjs
     ```
5. **Restricted Discord Database Role (`discord_bot_runtime`, Decision 2B — NO `service_role`):**
   - After applying `supabase/migrations/202612160001_phase4_consumes_and_discord.sql`, assign a strong random password to `discord_bot_runtime` directly in Supabase SQL Editor (never commit the password):
     ```sql
     ALTER ROLE discord_bot_runtime WITH LOGIN PASSWORD '<STRONG_RANDOM_PASSWORD>';
     ```
   - Set server-only `DISCORD_DATABASE_URL` in Vercel using Supabase's Transaction Pooler (port `6543`):
     `postgresql://discord_bot_runtime.<project-ref>:<STRONG_RANDOM_PASSWORD>@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`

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
4. **Production Cutover (Phase 5 — after owner approval):**
   - Create a separate **Production** Supabase project (EU region) and separate **Production** Discord application/bot.
   - Apply all 7 migrations in order and set a fresh strong password on `discord_bot_runtime` in Production Supabase.
   - Configure Vercel **Production** environment variables pointing strictly to Production Supabase, Production Discord credentials, and the production `APP_URL`.
   - Register Production Discord slash commands and point Production Discord's Interactions Endpoint URL to `https://<production-domain>/api/discord/interactions`.
   - See [docs/operations.md](operations.md) for backup, rollback, and pilot launch steps.
