# Operations, Release & Pilot Runbook — WoW Forever Raid Manager

This document defines production deployment requirements, migration order, backup/rollback procedures, observability, known limitations, and the real-guild pilot checklist.

> **Responsibility boundary:** **ChatGPT** and the **Project Owner** manage Supabase, Discord Developer Portal, Blizzard API credentials, and Vercel environment configuration. Never commit real credentials or `.env.local`.

---

## 1. Required Environment Variables (Names Only — No Secret Values)

| Variable | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public (Browser + Server) | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public (Browser + Server) | Supabase publishable/anon key (all user queries gated by RLS) |
| `APP_URL` | Server | Canonical base URL without trailing slash (e.g., `https://your-domain.com`) |
| `BLIZZARD_CLIENT_ID` | Server-only | Blizzard Battle.net OAuth2 client ID (WoW Forever Armory) |
| `BLIZZARD_CLIENT_SECRET` | Server-only | Blizzard Battle.net OAuth2 client secret |
| `DISCORD_APPLICATION_ID` | Server-only | Discord Application ID (bot install URL + interaction follow-ups) |
| `DISCORD_PUBLIC_KEY` | Server-only | Discord Ed25519 public key for `/api/discord/interactions` signature verification |
| `DISCORD_BOT_TOKEN` | Server-only | Discord Bot token for server verification, announcements, roster posts, and DMs |
| `DISCORD_DATABASE_URL` | Server-only | Transaction Pooler (`:6543`) connection string for restricted `discord_bot_runtime` role |
| `SUPABASE_SERVICE_ROLE_KEY` | CI / Local integration test ONLY | Used **only** by `tests/integration/rls-two-guild-isolation.test.ts`; **never** needed in Vercel runtime |

> **No `CRON_SECRET`:** All reminders are manual officer-triggered actions via the website or `/remind`.

---

## 2. Database Migration Order (Strict Sequential Order)

Apply all 10 migrations from `supabase/migrations/` in exact filename order:

1. `202612150001_phase1_core_schema.sql` — Core tables (`profiles`, `guilds`, `guild_members`, `guild_invites`, `audit_log`), single-owner index.
2. `202612150002_phase1_rls_and_rpcs.sql` — Forced RLS policies & Phase 1 atomic `SECURITY DEFINER` RPCs.
3. `202612150003_phase1_permissions.sql` — Explicit least-privilege `authenticated` grants, zero `anon`/`PUBLIC` grants, `search_path` hardening.
4. `202612150004_phase2_characters.sql` — `characters` & `character_snapshots` (zero `ilvl`), forced RLS, 6 character RPCs.
5. `202612150005_phase3_raids.sql` — Seeded `raid_types` (10/20/40), `raid_templates`, `raids`, `raid_signups`, `raid_roster_versions`, `raid_slots`, forced RLS, 8 raid RPCs.
6. `202612160001_phase4_consumes_and_discord.sql` — Consume tables, strict 1:1 `discord_integrations`, `guild_reminder_templates`, `discord_interaction_receipts`, restricted `discord_bot_runtime` role with `EXECUTE` strictly on 9 `public.discord_*` RPCs.
7. `202612160002_discord_consumes_records.sql` — Initializes `v_slot` / `v_signup` records safely inside `discord_get_personal_consumes_context`.
8. `202612170001_phase6_guild_sync_ownership_roles.sql` — Phase 6 Slice 1: Blizzard guild link/ranks/roster cache (OD-8 C, OD-9 A), 1-main-per-user claim/main-change ownership, OD-10 B ownership release on rank loss, manual main/off roles, immutable signup role snapshots, OD-4 B raid-start signup lock, and `guild_notifications`.
9. `202612170002_phase6_audit_actor.sql` — Corrects ten audit writes in eight Slice 1 functions to use `audit_log.actor_id`. Apply before linking a guild or changing roles.
10. `202612170003_phase6_slice2_builder_consumes_and_claims.sql` — Phase 6 Slice 2: hardens legacy `register_guild_character` (never auto-approves staff), blocks self-approval in `review_character_claim` and self-assignment in `officer_release_or_reassign_character`, adds `raid_slots.placement_source`, forced-RLS `raid_group_blueprints` + `upsert_raid_group_blueprint` (OD-1 A), and transactional `update_consume_template`.

### Post-Migration Mandatory Step (Database Role Password)
In Supabase SQL Editor (never commit the password):
```sql
ALTER ROLE discord_bot_runtime WITH LOGIN PASSWORD '<STRONG_RANDOM_PASSWORD>';
```

---

## 3. Production Deployment Requirements (ChatGPT + Project Owner)

1. **Separate Production Supabase project** (EU region) with all 7 migrations applied and verified:
   - Verify RLS forced on all tables.
   - Verify `authenticated` has least-privilege grants and `anon` has zero table grants.
   - Verify `discord_bot_runtime` has zero table grants and `EXECUTE` only on the 9 `public.discord_*` RPCs.
2. **Separate Production Discord Application & Bot**:
   - Configure OAuth2 redirect `https://<prod-supabase-ref>.supabase.co/auth/v1/callback`.
   - Configure Supabase Auth → Discord provider with Production Client ID & Secret.
   - Configure Supabase Auth → URL Configuration with Production Site URL and `https://<prod-domain>/auth/callback`.
   - Set Vercel Production env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `APP_URL`, `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_DATABASE_URL`).
   - Deploy production build on Vercel, then set Discord Interactions Endpoint URL to `https://<prod-domain>/api/discord/interactions` and verify Discord `PING` succeeds.
   - Register Production slash commands:
     ```bash
     DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... node scripts/register-discord-commands.mjs
     ```
   - Install Production bot on the guild Discord server with least-privilege permissions (`permissions=19456`).

---

## 4. Backup & Rollback Procedures

### Application Rollback (Vercel)
1. Open Vercel Dashboard → **Deployments** → select the last known-good Production deployment → click **Promote to Production** (instant rollback, typically < 15 seconds).
2. Revert the offending commit on `main` via `git revert <commit>` rather than force-pushing.

### Database Backups & Rollback (Supabase)
1. **Scheduled backups:** Supabase automated daily backups (or Point-in-Time Recovery if on Pro tier) protect against accidental data corruption. Take a manual `pg_dump --schema-only` / logical snapshot before applying any future migration.
2. **Forward-only migrations:** Never edit already-applied migrations (`202612150001`–`202612160002`). If a schema change causes issues, apply a new forward compensating migration or restore the pre-release Supabase backup.
3. **Discord emergency disconnect:** If a bot token is compromised, rotate `DISCORD_BOT_TOKEN` in the Discord Developer Portal immediately and update Vercel Production env vars; unlink any affected guild via `/g/[slug]/settings`.

---

## 5. Logging, Observability & Failure Handling

- **Vercel Runtime Logs:** Monitor `POST /api/discord/interactions`, Server Actions, and `/auth/callback` for HTTP 4xx/5xx spikes. Secrets, tokens, and raw invite strings are never logged.
- **Supabase API & Postgres Logs:** Monitor PostgREST errors (e.g., `401`, `403`, `300`, `42501`) and pooler connection counts (`discord_bot_runtime` uses `max: 3` per serverless instance with `idleTimeoutMillis: 10000`).
- **Audit Log:** Every guild creation, settings change, role change, member removal, invite creation/revocation, ownership transfer, guild deletion, character claim review, raid publish, Discord link/unlink, and Discord `/remind` dispatch writes a guild-scoped entry to `audit_log` (viewable by Officers/Admins/Owner in `/g/[slug]/settings`).
- **Armory Outage Recovery:** Failed Blizzard Armory refreshes preserve the last successful character snapshot and surface a non-destructive warning badge.

---

## 6. Known Limitations

1. **Verified WoW Forever Class/Spec Catalog vs. Live Role Verification:** All 9 classes, 27 specialization IDs/names, and 36 official 56×56 icons are verified against `static-forever-eu` (`4d4cc49`) and integrated in `lib/wow/forever-catalog.ts`. Because Blizzard's static endpoints do not expose raid roles, only **Paladin** (`Holy` `594`, `Protection` `267`, `Retribution` `184`) currently has live-character-verified automatic role detection; remaining classes safely return `null` until live character specialization fixtures and Phase 6A manual role selection are completed.
2. **In-Memory Rate Limiting:** `lib/auth/rate-limit.ts` uses per-instance memory, which resets across Vercel serverless cold starts or concurrent instances. Suitable as a lightweight abuse guard on Hobby tier; move to Postgres/Upstash if global strict rate limiting is needed later.
3. **Website Manual Reminder Audit Logging:** Discord `/remind` writes to `audit_log` via `discord_record_reminder_audit`, whereas website-triggered manual reminders (`sendWebsiteSignupReminderAction` / `sendWebsiteRaidReminderAction`) do not currently write an `audit_log` row (adding an RPC requires an approved schema migration).
4. **Single-Officer Guild Claim Bootstrapping:** Because `review_character_claim` strictly forbids self-approval and `register_guild_character` never auto-approves staff, a brand-new guild with only one authorized staff member (e.g., solo Owner) must promote a second member to Officer or Admin before the Owner can have a new initial claim or main-character change approved. Existing approved characters remain unaffected.
5. **Discord `/consumes` Quick Buttons Cap:** Discord limits messages to 5 ActionRows × 5 buttons; `/consumes` shows quick-toggle buttons for the first 20 applicable items and links to the website checklist for 21+ items.
6. **Deferred Live Tests:**
   - Real blocked-DM live test (verified via automated simulation only).
   - Second-account character claim approval flow (Approve/Reject).
   - Multi-player swaps and full 40-player Onyxia's Lair live UI/Discord roster test.

---

## 7. Real Guild Pilot Checklist (Before General Production Launch)

- [ ] **Auth & Isolation:** Two separate Discord accounts log in, create/join separate guilds, and verify cross-guild URL access returns `404`.
- [ ] **Invite Role Invariant:** Second account redeems an invite link and joins strictly as `raider` (D-13); verify expired/revoked invites are rejected.
- [ ] **Character Claim Workflow:** Second account imports a character, officer sees pending claim queue and approves it, and Armory refresh preserves confirmed manual specs.
- [ ] **Raid Sizing & Drafting:** Create a 10-, 20-, and 40-player raid; verify automatic group count (2/4/8 × 5 slots), no `ilvl` anywhere, deterministic drafting, manual lock/swap/undo, and `REVISION_CONFLICT` on simultaneous edits.
- [ ] **Consumes & Readiness:** Apply a consume template, verify personal checklist on dashboard + raid page + Discord `/consumes` stay in sync, and verify readiness badges (Green/Yellow/Red/Grey) never block publishing.
- [ ] **Discord Actions & Reminders:** Post announcement, sign up via Discord (single & multi-character + off-spec toggle), publish & republish roster (confirming in-place Discord message update), send manual Raid channel reminder (confirming `@everyone`/`@here` blocked & role mention OFF by default), and send Signup DM reminder (including 1 account with DMs closed to verify private failure report and zero public fallback).
- [ ] **Mobile & Desktop Walkthrough:** Verify `/guilds`, `/g/[slug]`, `/characters`, `/members`, `/raids`, `/raids/[id]`, and `/settings` on real mobile (375px) and desktop viewports with keyboard navigation.
