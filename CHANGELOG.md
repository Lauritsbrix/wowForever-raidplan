# Changelog

All notable changes to **WoW Forever Raid Manager** are documented in this file.

## [Unreleased] — Phase 6 (Slice 2): Visual Raid Builder, Dedicated Consumes Workspace, Navigation Redesign & Claim Hardening

### Added
- Additive SQL migration `supabase/migrations/202612170003_phase6_slice2_builder_consumes_and_claims.sql` (preserving all prior migrations `0001`–`202612170002` and using `audit_log.actor_id` on every audit insert):
  - **Legacy claim hardening:** Replaced `register_guild_character` to remove automatic staff approval (every claim starts `'pending'`, enforces rank eligibility & duplicate guards, notifies officers), hardened `review_character_claim` to block self-approval (`p_decision = 'approved' AND v_target.user_id = v_reviewer_id`), and hardened `officer_release_or_reassign_character` to block self-assignment and pending-claim bypasses while preserving existing approved characters.
  - **Visual Raid Builder persistence:** Added `raid_slots.placement_source` (`'auto' | 'manual'`), updated `save_raid_draft_roster` & `publish_raid_roster` to persist `placement_source` and stop setting individual `locked = true` on new drafts, and added forced-RLS `raid_group_blueprints` + `upsert_raid_group_blueprint` for saved per-raid-type soft group preferences (OD-1 A).
  - **Transactional consume template editing:** Added `update_consume_template` RPC for atomic in-place consume template updates.
- Dedicated Consumes Workspace (`app/g/[slug]/consumes/page.tsx`, `features/consumes/consumes-workspace.tsx`, `features/consumes/consume-table-editor.tsx`):
  - Separated **My Consumes** (upcoming raid pills, character/spec/role, completed vs. missing counts, optimistic checklist synced with Discord `/consumes`) from **Officer Templates** (create, edit in-place, duplicate, delete with confirm, apply to upcoming raid with preview).
  - Compact inline **Consume Table Editor** (`Item | Quantity (-/input/+) | Class | Role | Notes | Actions`) with `+5 rows`, row duplicate/delete, search/filter, guild item-name autocomplete, unsaved-changes guard, mobile card view, and live Class & Role deduplication preview simulator.
- Integrated Visual Raid Builder (`features/raids/raid-workspace.tsx`, `features/raids/group-table-card.tsx`, `features/raids/group-blueprint-modal.tsx`):
  - Compact Raid Overview Strip (roster, signups, composition/missing roles, bench, consume readiness, visibility) + sticky Officer Action Bar for 40-player rosters.
  - Native HTML5 drag-and-drop (empty move, auto-swap on occupied slot, bench ↔ roster drag displacing occupied player to bench), touch-friendly **Pick & Place** floating bar (`Esc` to cancel), and keyboard-accessible Move/Swap/Edit dialog with zero individual lock controls.
  - Full-width **Bench below all raid groups** acting as an active dropzone with verified class/spec icons, main/accepted off-spec roles, signup status, timestamp, and bench reason.
  - 3-option **Redraft** modal (`Preserve Manual Placements` with conflict reporting, `Rebuild Entire Draft`, `Cancel`) and **Saved Group Blueprint** modal per raid type (OD-1 A, OD-2 A).
- Pure Visual Raid Builder helpers (`moveOrSwapRosterSlots`, `moveBenchPlayerToSlot`, `moveSlotToBench`) and soft group blueprint placement pass in `lib/draft/engine.ts`.
- TDD regression test suite (`tests/unit/phase6-slice2-builder-consumes-claims.test.ts`) covering migration invariants, self-approval/self-assignment blocks, 40-player Onyxia's Lair + 20-player bench, 35-item consume templates, blueprint validation, and drag/swap/redraft semantics; expanded Playwright E2E responsive suite to 5 viewports (`375px`, `768px`, `1024px`, `1440px`, `1920px`).

### Changed
- Redesigned guild navigation (`components/layout/guild-shell.tsx`, `app/g/[slug]/layout.tsx`) with grouped desktop sidebar (`Dashboard`, `Raids`, `Consumes`, `Characters` + `Members`, `Settings`), direct **Next Raid** quick-jump pill, and compact 5-slot mobile bottom bar with expandable Guild sheet (zero horizontal overflow at `375px`).
- Upgraded `features/consumes/raid-consumes-panel.tsx` to use `ConsumeTableEditor` and streamlined `features/consumes/consume-templates-card.tsx` on Settings with a direct link to `/g/[slug]/consumes`.
- Upgraded operational Guild Dashboard (`app/g/[slug]/page.tsx`) with officer summary cards (Pending Claims & Main Changes breakdown, Unpublished Raids needing roster, Blizzard Guild Sync status) and focused player cards (Next Raid, Personal Consumes link, Main Character with confirmed roles).
- Removed dead legacy `features/characters/import-character-modal.tsx` and disabled self-approval in `features/characters/characters-workspace.tsx` + `features/characters/actions.ts`.

## [Unreleased] — Phase 6 (Slice 1): Blizzard Guild Sync, Rank Filtering, 1-Main Ownership, Manual Roles & Officer Notifications

### Added
- Additive SQL migration `supabase/migrations/202612170001_phase6_guild_sync_ownership_roles.sql` (preserving all prior migrations `0001`–`202612160002`):
  - `blizzard_guild_integrations` (1 active app guild per `(region, blizzard_guild_id)` per OD-9 A), `blizzard_guild_ranks` (custom labels + eligibility flags), `blizzard_guild_roster_members` (separate synced roster cache — never bulk-populates `public.characters` per OD-8 Revised C), and `guild_notifications` (staff-only forced RLS).
  - Minimal additive columns & unique partial indexes on `characters` enforcing strictly 1 approved main and at most 1 active pending request per player per guild, plus `'released'` claim status for OD-10 B immediate ownership release on rank loss / guild departure and main switching.
  - Immutable signup snapshot columns (`signup_main_spec`, `signup_main_role`, `signup_off_spec`, `signup_off_role`) on `raid_signups` + raid-start signup hard-lock (`now() >= raid.start_at`, OD-4 B) across website and `discord_bot_runtime` RPCs.
  - Hardened `SECURITY DEFINER` RPCs: `upsert_blizzard_guild_integration`, `save_blizzard_guild_ranks`, `record_blizzard_guild_sync_failure`, `commit_blizzard_guild_sync`, `submit_character_claim`, `review_character_claim` (atomic main switch + competing claim rejection), `update_character_specs_and_roles`, `officer_release_or_reassign_character`, `dismiss_guild_notification`.
- Blizzard Guild Sync settings UI (`features/blizzard-guild/blizzard-guild-settings-card.tsx` on `/g/[slug]/settings`): live guild validation, Owner/Admin link-change confirmation, visual Guild Rank Settings table (checkboxes + custom labels + character counts), manual **Sync Guild** with upcoming-raid Impact Preview & Confirm modal.
- Officer Action Center (`features/blizzard-guild/officer-notifications-card.tsx` on `/g/[slug]`): actionable guild-scoped notifications for claims, main changes, immediate character role updates (zero Discord alert), sync errors, and rank-loss releases.
- Upgraded Character Claim, Main Change & Role Management (`features/characters/claim-character-modal.tsx`, `features/characters/characters-workspace.tsx`): searchable/filterable eligible synced roster picker, mandatory manual main/off role selection (with explicit Tank/DPS prompt for Druid `Feral Combat` `134`), **Change Main Character** (existing main stays active until approval), immediate self-service **Specs & Roles** editing, Officer Pending Claims queue with competing-claim conflict badges, and Officer Release/Reassign modal.
- Manual role precedence (`resolveEffectiveSpecRole` in `lib/wow/spec-roles.ts`) integrated into deterministic drafting (`lib/draft/engine.ts`), raid signups (`features/raids/queries.ts`), personal consumes (`features/consumes/raid-consumes-panel.tsx`), and Guild Dashboard (`app/g/[slug]/page.tsx`).
- TDD unit & contract tests (`tests/unit/phase6-slice1-sync-ownership-roles.test.ts`).

## [Unreleased] — Phase 6A (Slice 0b): Live 9-Class Armory Fixtures & Blizzard Guild Roster Sync Engine

### Added
- Validated and incorporated anonymized live WoW Forever EU 9-class / 27-specialization Armory samples (`tests/fixtures/armory/forever-eu-armory-samples.json`) + unit tests (`tests/unit/forever-armory-samples.test.ts`) verifying active/alternative parsing (including out-of-order `is_active` and single-group characters) and explicit Tank/DPS flagging for Druid `Feral Combat` (`134`).
- Extended server-only `ArmoryProvider` (`lib/armory/provider.ts`) with verified WoW Forever guild endpoints (`/data/wow/guild/{guild-slug}` and `/data/wow/guild/{guild-slug}/roster` on `profile-forever-{region}`), `parseGuildSlug`, and `fetchVerifiedGuildSnapshot` with malformed/empty/truncated-roster protection (`incomplete_roster`) and dynamic rank distribution counts (zero hardcoded rank names/counts, zero per-character specialization fetches, zero equipment/ilvl).
- Added pure deterministic guild roster diff engine (`lib/armory/guild-sync-diff.ts`) matching by stable Blizzard `externalId` (rename-safe) and flagging `requiresConfirmation` when upcoming raid signups, approved slots, or reservations are affected, backed by 306-character fixture unit tests (`tests/unit/forever-guild-sync.test.ts`).

## [Unreleased] — Phase 6A (Slice 0): Verified Forever Class/Spec Catalog & Icons

### Added
- Production WoW Forever (EU) catalog (`lib/wow/forever-catalog.ts`) derived from ChatGPT's verified Blizzard `static-forever-eu` fixtures (`4d4cc49`) without runtime dependency on `tests/fixtures/`: all 9 playable classes (`classId`), 27 unique specializations (`specId`), and 36 official 56×56 icon URLs, disambiguating shared names (`Holy`, `Protection`, `Restoration`) and shared icon URLs strictly by official ID and class, and flagging Druid `Feral Combat` (`134`) for explicit Tank/DPS selection.
- Restricted Next.js `images.remotePatterns` in `next.config.ts` to `https://render.worldofwarcraft.com/forever-eu/icons/56/**`.
- Reusable verified icon components (`components/ui/wow-icons.tsx`: `WowClassIcon`, `WowSpecIcon`) with automatic class-colored monogram fallbacks when icons are unavailable.
- Integrated verified class & specialization icons across character import preview, character management & claim approval cards, guild dashboard, raid signup selector, raid groups & published rosters, bench list, slot adjustment modal, and consume readiness preview.
- Preserved `detectedSpecId` in `lib/armory/spec-detection.ts` while keeping role detection strictly limited to API-verified Paladin specs (never inventing unverified roles from static endpoints).
- Unit test suite (`tests/unit/forever-catalog-production.test.ts`) validating parity with Blizzard fixtures, ID disambiguation, `next.config.ts` path restrictions, and zero fabricated roles.

## [Unreleased] — Phase 5: Release Readiness & Hardening (Pending Owner Approval)

### Added
- Styled Next.js error and loading boundaries: `app/error.tsx`, `app/global-error.tsx`, and `app/g/[slug]/loading.tsx`.
- Reusable accessible `ConfirmDialog` (`components/ui/confirm-dialog.tsx`) built on `AppClipDialog`, replacing all 5 native `window.confirm()` calls (`raid-workspace.tsx`, `discord-settings-card.tsx`, `characters-workspace.tsx`, `members-workspace.tsx`) and guarding raid/consume template deletions.
- Production HTTP security headers in `next.config.ts` (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- Production operations & release runbook (`docs/operations.md`) covering deployment order, all 7 SQL migrations, backup/rollback procedures, observability, known limitations, and real guild pilot checklist.
- Phase 5 regression test suite (`tests/unit/phase5-release-hardening.test.ts`) covering >10-draft published-roster loading, 10/20/40-player deterministic drafting performance, security headers, and expanded Playwright E2E coverage across `375px`, `768px`, `1024px`, and `1440px` viewports + keyboard navigation + 404 + unsigned Discord webhook 401 checks.

### Changed
- Replaced developer rollout stepper on `/g/[slug]` (`app/g/[slug]/page.tsx`) with the operational guild dashboard showing next upcoming raid, user's signup status, own registered characters, personal consume readiness for the next raid, and guild snapshot.
- Deduplicated per-request Supabase auth/guild lookups across layout and pages using React `cache()` in `lib/auth/session.ts` (eliminating 4 redundant DB roundtrips per guild page navigation).
- Fixed `loadRaidWorkspaceData` (`features/raids/queries.ts`) to query the latest `draft` and latest `published` roster versions directly (`limit(1)` each) instead of `.limit(10)` across combined versions, preventing published rosters from disappearing after >10 subsequent draft revisions.
- Improved accessibility & responsive polish: skip-to-main link and `aria-current="page"` in `GuildShell`, improved muted text contrast (`--text-muted: #8a8a94`), `aria-label`s on icon-only buttons and consume rule editor inputs, stable row keys and template dropdown reset in `RaidConsumesPanel`, fresh template loading on modal open in `RaidDiscordPanel`, and tightened 375px mobile slot actions in `GroupTableCard`.
- Reconciled `plan.md`, `README.md`, `docs/infrastructure.md`, and `docs/architecture.md` to remove obsolete cron references and list all 7 migrations in order.

## [0.4.0] — 2026-12-16 — Phase 4: Consumes & Discord Integration (Approved)

### Fixed (Phase 4 Live Verification & Technical Review)
- Preserved Supabase Root 2021 CA TLS certificate verification in `lib/discord/db.ts` (`6df995d`) and shortened off-spec button `custom_id` prefix to `raid_os:` (`<= 93` chars, within Discord's 100-char limit) (`5ee9fcc`).
- Fixed button-triggered bulk Signup Reminder DMs (`remind_send:signup_reminder:...`) to return Discord `DEFERRED_UPDATE_MESSAGE` (`type: 6`), clear Send/Edit buttons (`components: []`) on completion, and wrap `after()` in `try/catch` (`d4a2451`).
- Added duplicate protection on `raid_os:`, strict UUID validation, upfront multi-raid `/remind` authorization, single-roundtrip `consume_toggle:`, preserved off-spec consent on re-click, Discord embed/modal limit clamping, and website client-state resync (`d4a2451`).
- Initialized personal consume database records cleanly for both published and preliminary rosters in migration `202612160002_discord_consumes_records.sql` (`62fdb9a`).

### Verified Live & Approved (ChatGPT + Project Owner)
- Bot installation & guild linking, raid announcements, Discord signup with approved character, optional off-spec consent & website sync, `/consumes` bidirectional sync, `/remind` manual raid channel reminders, private signup DM reminders (confirmed receipt + exclusion of already-responded members), in-place published roster message updates, and duplicate interaction protection in Dev Supabase.
- Blocked DM delivery verified via automated simulation; real blocked-DM live verification remains deferred.

### Added
- Phase 4 SQL migration (`supabase/migrations/202612160001_phase4_consumes_and_discord.sql`):
  - Consume tables (`consume_templates`, `consume_template_items`, `raid_consume_rules`, `raid_consume_checks`) with forced RLS (raiders see only their own checks; staff see readiness) and preservation across rule edits and roster republication (`6b-C`, `6c-C`).
  - Discord 1:1 server integration (`discord_integrations` with `UNIQUE (guild_id)` and `UNIQUE (discord_server_id)`), exactly two editable reminder templates per guild (`guild_reminder_templates`), raid Discord message ID tracking for in-place roster updates (`9B`), and atomic duplicate interaction prevention (`discord_interaction_receipts`).
  - Dedicated restricted PostgreSQL role `discord_bot_runtime` (`NOINHERIT`, zero table privileges, `EXECUTE` strictly on 9 approved `public.discord_*` RPCs — zero `service_role` fallback).
- Pure consume engine (`lib/consumes/engine.ts`): class AND role matching (including off-spec), highest-quantity deduplication, unknown-role exclusion (`6d-B` → Grey), and informational Green/Yellow/Red/Grey readiness indicators.
- Discord HTTP Interactions runtime (`app/api/discord/interactions/route.ts`, `lib/discord/*`) using `discord-interactions` Ed25519 signature verification (`10B`), synchronous fast interactions + deferred `after()` bulk DM fan-out (`3B`), `/consumes` private interactive checklists, `/remind` private preview with Send/Edit/Role-Mention controls (`8B`), announcement Going/Tentative/Declined signup buttons (single & multi-character + off-spec toggle + registration link), and `@everyone`/`@here`/unauthorized mention blocking.
- Website UI: Consume templates & Discord server/channel/role/reminder template configuration on `/g/[slug]/settings`; Personal consume checklist, officer consume rules editor + readiness preview, and manual Discord Actions (Post Announcement, Update/Post Roster, Signup DMs, Raid Channel Reminder) on `/g/[slug]/raids/[id]`.
- Slash command registration helper (`scripts/register-discord-commands.mjs`) and comprehensive Phase 4 TDD unit & security contract tests.

## [0.3.0] — 2026-12-15 — Phase 3: Raids & Deterministic Drafting (Live Verified)

### Added
- Phase 3 SQL migration (`supabase/migrations/202612150005_phase3_raids.sql`):
  - Read-only seeded `raid_types` catalog (`barrow_deeps` = 10, `hyjal_summit` = 20, `onyxias_lair` = 40; `group_size = 5`) enforced via `CHECK (size IN (10, 20, 40))` and composite FK `(raid_type_id, size)` on `raid_templates` and `raids`.
  - `raid_signups` (unique `(raid_id, user_id)`), `raid_roster_versions` (separate `draft` and immutable `published` states), and `raid_slots` (unique user & slot per version + immutable `snapshot_json`).
  - Forced RLS (draft rosters strictly hidden from Raiders), least-privilege SELECT-only table grants for `authenticated`, zero `anon` grants, and 8 hardened `SECURITY DEFINER` RPCs with optimistic concurrency (`p_expected_revision` / `REVISION_CONFLICT`).
- Isolated spec-to-role module (`lib/wow/spec-roles.ts`) preserving verified-only Forever mappings without guessing unverified classes.
- Pure deterministic constraint-matching raid draft engine (`lib/draft/engine.ts`) with augmenting-path matching (anti-greedy healer/tank protection), zero weights, zero `ilvl`, transparent bench reasons, unmet requirement reporting, and manual constraint validation.
- `/g/[slug]/raids` (raid list, reusable templates, App Clip Create Raid & Create Template modals) and `/g/[slug]/raids/[id]` workspace (signup panel, 2/4/8 five-player group tables with `Name | Main spec | Off spec`, bench panel, manual swap/move/spec/lock modal, undo stack, edit raid modal, publish confirmation modal with warning disclosure, and concurrent-edit conflict handling).

## [0.2.0] — 2026-12-15 — Phase 2: Characters & Armory (Approved)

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
