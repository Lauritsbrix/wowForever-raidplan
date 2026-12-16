# Architecture — WoW Forever Raid Manager

## Overview

WoW Forever Raid Manager is a multi-tenant (multi-guild) web application built on **Next.js App Router**, **TypeScript (strict mode)**, **Tailwind CSS v4**, and **Supabase (PostgreSQL + Auth)**.

## Core Architectural Principles

1. **Database-enforced guild isolation:** Every guild-scoped table contains `guild_id` and enforces Row Level Security (RLS). Normal user traffic always uses user-scoped `@supabase/ssr` clients—never `SUPABASE_SERVICE_ROLE_KEY`.
2. **Server-side authorization:** UI controls reflect permissions for usability, while every Server Action, Route Handler, and Postgres RPC validates both authentication and guild role server-side. URL slugs are never used as authorization credentials.
3. **Transactional invariants:** Privileged state changes (guild creation + initial owner, invite redemption, role changes, atomic ownership transfer, confirmed guild deletion) execute inside `SECURITY DEFINER` PostgreSQL RPCs with explicit `auth.uid()` checks and `audit_log` writes.
4. **Pure domain engines:** Deterministic raid drafting (`lib/draft/`, Phase 3) and RBAC rules (`lib/auth/permissions.ts`) are isolated pure TypeScript modules with full unit test coverage.
5. **No hidden fallbacks or mock data in production:** Missing external configuration is surfaced transparently rather than silently fabricating data.

## Layer Breakdown

| Layer | Directory | Responsibility |
|---|---|---|
| Routing & SSR | `app/` | Layouts, Server Components, OAuth callback, Server Actions |
| Design System | `components/ui/`, `components/layout/` | Tokenized matte widget cards, App Clip sheets, status steppers, responsive nav |
| Domain Features | `features/guilds/`, `features/characters/`, `features/raids/`, `features/consumes/` | Feature UI components, Zod schemas, Server Actions |
| Core Libraries | `lib/auth/`, `lib/supabase/`, `lib/armory/`, `lib/discord/`, `lib/draft/` | Session helpers, RLS clients, external adapters, deterministic algorithms |
| Database | `supabase/migrations/` | Ordered SQL schema, constraints, RLS policies, transactional RPCs |
| Verification | `tests/unit/`, `tests/integration/`, `tests/e2e/` | Vitest unit tests, two-guild RLS integration tests, Playwright responsive E2E |

## Security Controls (Phases 1–5)

- **Discord identity:** `profiles.discord_user_id` is stored as `text` (64-bit Discord snowflakes exceed JS safe integer precision) and marked `UNIQUE`.
- **Single-owner invariant:** Enforced via partial unique index `idx_guild_members_single_owner ON guild_members(guild_id) WHERE role = 'owner'`, coupled with `transfer_guild_ownership` (atomic demotion of old owner to `admin` + promotion of target member to `owner`) and `leave_guild` rejecting owner departure.
- **Invite tokens:** Raw invite tokens are never persisted; only SHA-256 hashes (`token_hash`) are stored in `guild_invites`. Redemption uses `FOR UPDATE` locking, assigns `raider` exclusively (D-13), checks expiry/revocation/max uses, and is protected by server-side rate limiting.
- **Open redirect protection:** OAuth `next` redirect targets are strictly validated to relative internal paths only.
- **Discord runtime isolation:** `/api/discord/interactions` verifies Ed25519 signatures via `discord-interactions`, connects strictly through the restricted `discord_bot_runtime` Postgres role over Supabase Root 2021 CA–verified TLS (`DISCORD_DATABASE_URL`, zero `service_role` fallback), and enforces atomic duplicate suppression via `discord_interaction_receipts`.
- **Per-request caching & headers:** `lib/auth/session.ts` deduplicates auth/membership queries across layout and page via React `cache()`, and `next.config.ts` attaches standard HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- **Audit trail:** Privileged mutations write structured records to `audit_log` without secrets or raw tokens.

## Deletion & Retention Notes

- Guild deletion (`delete_guild`) performs a confirmed soft-delete (`deleted_at = now()`), immediately revokes all active invite links, hides the guild from member RLS policies, and records an audit event.
- Reminders are strictly manual officer-triggered actions (no background scheduler or queued `notification_jobs`).
- Formal backup/rollback procedures and known limitations are documented in [docs/operations.md](operations.md).
