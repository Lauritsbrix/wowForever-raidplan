# Changelog

All notable changes to **WoW Forever Raid Manager** are documented in this file.

## [0.1.0] — 2026-12-15 — Phase 1: Foundation (Passed)

### Changed
- Removed item level (`ilvl`) and equipment lookups from all product requirements, raid drafting tie-break rules, database schemas, and UI specifications (`plan.md`, `rapport.md`, `docs/decisions.md`, `docs/infrastructure.md`) following Blizzard WoW Forever API verification confirming active and alternative talent groups on the specializations endpoint.

### Added
- Next.js App Router scaffold with TypeScript `strict`, Tailwind CSS v4, shadcn/ui Radix primitives, ESLint, Vitest, and Playwright (`pnpm` lockfile).
- Dark-neutral iOS/App Clip–inspired design system tokens (`#09090B` obsidian canvas, `#16161A` matte cards, `#1F1F24` two-part App Clip sheets, `#0A84FF` primary pill CTA, functional WoW class color tokens).
- Responsive desktop sidebar and compact mobile navigation shell with consistent loading, empty, and error states.
- Phase 1 PostgreSQL migrations (`supabase/migrations/202612150001_phase1_core_schema.sql`, `202612150002_phase1_rls_and_rpcs.sql`, `202612150003_phase1_permissions.sql`):
  - `profiles`, `guilds`, `guild_members`, `guild_invites`, `audit_log`
  - Strict multi-guild Row Level Security (RLS) on every exposed table
  - Explicit least-privilege table grants (`authenticated` SELECT/INSERT/UPDATE on `profiles`, SELECT-only on `guilds`/`guild_members`/`guild_invites`/`audit_log`; zero `anon`/`PUBLIC` privileges), immutable `discord_user_id` update guard, and hardened `search_path = public, pg_temp` on all functions/RPCs
  - Single-owner invariant and atomic transactional RPCs (`create_guild_with_owner`, `update_guild_settings`, `redeem_guild_invite`, `update_member_role`, `remove_guild_member`, `leave_guild`, `transfer_guild_ownership`, `delete_guild`)
- Discord OAuth login, callback session exchange, safe redirect validation, and profile sync anchored on immutable `discord_user_id`.
- Multi-guild switcher (`/guilds`), guild creation modal, expiring/revocable invite links (`/invite/[token]`), member & role management (`/g/[slug]/members`), guild overview (`/g/[slug]`), and guild settings with atomic ownership transfer and confirmed guild deletion (`/g/[slug]/settings`).
- Unit tests (RBAC matrix, Zod schemas, invite tokens, rate limiting, redirects), two-guild RLS isolation integration test suite, and Playwright responsive E2E tests.
- Project documentation: `README.md`, `docs/architecture.md`, `docs/infrastructure.md`, `docs/decisions.md`, and `.env.example`.

## [0.0.1] — 2026-12-15 — Phase 0: Discovery & Planning

### Added
- `plan.md` — Initial product requirements and phase roadmap.
- `rapport.md` — Complete Phase 0 architecture, infrastructure handover, approved visual design spec, and approved product decisions.
