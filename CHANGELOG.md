# Changelog

All notable changes to **WoW Forever Raid Manager** are documented in this file.

## [Unreleased] — Phase 2: Characters & Armory

### Fixed
- Disambiguated PostgREST `characters` → `profiles` embed using explicit foreign-key hint `owner:profiles!characters_user_id_fkey(display_name)` in `features/characters/queries.ts` (resolving HTTP 300 / `PGRST201` caused by `characters.user_id` and `characters.claim_reviewed_by` both referencing `profiles`), and surfaced database errors in `/g/[slug]/characters` instead of silently rendering an empty state.

### Added
- Phase 2 SQL migration (`supabase/migrations/202612150004_phase2_characters.sql`) creating `characters` and `character_snapshots` (zero `ilvl`/equipment columns), cross-guild composite FKs, guild-unique active character claims, forced RLS, explicit least-privilege SELECT-only table grants for `authenticated`, and 6 hardened `SECURITY DEFINER` RPCs (`register_guild_character`, `update_character_specs`, `record_character_sync_success`, `record_character_sync_failure`, `review_character_claim`, `delete_guild_character`).
- Server-only WoW Forever `ArmoryProvider` (`lib/armory/provider.ts`) using OAuth2 `client_credentials`, `first-name-surname` profile lookup (`namespace=profile-forever-{region}`), and specializations lookup (no equipment or `ilvl` endpoints).
- Pure talent-point spec detection (`lib/armory/spec-detection.ts`) reading `is_active` and `spent_points` (verified Paladin Active=Retribution DPS / Alternative=Protection Tank), flagging ambiguous splits for manual confirmation, and never inventing unverified class-to-role mappings.
- Verified anonymized fixtures under `tests/fixtures/armory/` and TDD unit/contract/integration tests.
- `/g/[slug]/characters` workspace (`ImportCharacterModal`, live Armory preview, independent manual main/off spec confirmation, officer claim approval queue, Armory refresh with failure snapshot preservation, functional WoW class color markers).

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
