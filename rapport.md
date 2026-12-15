# Phase 0 Report — WoW Forever Raid Manager

**Date:** 2026-12-15  
**Repository:** `https://github.com/Lauritsbrix/wowForever-raidplan`  
**Source of Truth:** `plan.md` (commit `37d23de`)  
**Status:** Phase 0 complete (planning & architecture only — no application code written yet)

---

## 1. Understanding of the Application

**WoW Forever Raid Manager** is a multi-guild web application for organizing World of Warcraft: Forever raids with clean UX, strict guild isolation, and zero unnecessary complexity.

Core product capabilities:
- **Authentication & Identity:** Discord login via Supabase Auth; user identity is anchored to the immutable Discord user ID (`text`), never display names.
- **Multi-Guild & RBAC:** Users can create guilds (default timezone `Europe/Copenhagen`) and join via expiring, revocable invite links. Permissions are guild-scoped:
  - **Owner:** Full access + exclusive rights to assign/revoke `Admin`/`Officer`, atomically transfer ownership (previous owner becomes `Admin`), and delete the guild (with confirmation + reminder cancellation). Exactly one owner per guild.
  - **Admin & Officer:** Operational management (invite/remove regular members, manage raids/templates, draft/swap/lock/publish rosters, manage consume rules & reminders, guild/Discord settings).
  - **Raider:** View guild, raids, and published rosters; manage own characters and signups.
  - All privileged actions are recorded in an `audit_log`.
- **Characters & Armory:** Characters are imported via a server-only Blizzard WoW Forever Armory adapter (name, class, equipped iLvl where `null` means unknown—never `0`, gear snapshot, observed spec, `fetched_at`), with manual main/off spec confirmation and guild-unique claim approval by officers. Stale snapshots are preserved on sync errors.
- **Fixed Raid Catalog (MVP):** Size is strictly coupled to the selected raid type in UI, server, and database (`CHECK` + composite FK). No custom raid types or sizes:
  - `barrow_deeps` — **Barrow Deeps**: 10 players (2 groups of 5)
  - `hyjal_summit` — **Hyjal Summit**: 20 players (4 groups of 5)
  - `onyxias_lair` — **Onyxia's Lair**: 40 players (8 groups of 5)
- **Deterministic Raid Drafting:** No weighted scoring, hidden class priorities, or AI optimization. Constraint-based matching preserves locked slots and satisfies explicit role/class requirements, breaking ties transparently: `main spec` -> `accepted off spec` -> `higher equipped iLvl (null last)` -> `signup timestamp` -> `stable ID`. Officers can swap, move between groups, adjust assigned spec, lock/unlock, undo, redraft unlocked slots, and publish immutable roster snapshots (with optimistic concurrency checks).
- **Group Display:** 5-player group tables displaying `Name | Main spec | Off spec | iLvl`, with WoW class icon/color + accessible text, separate assigned-spec indicator, row actions without requiring drag-and-drop, and readable mobile layout without horizontal scrolling.
- **Consumes & Discord Reminders:** Reusable consume templates and raid rules (`class AND assigned_role`, OR across rules, deduplicated by highest quantity by default) matched against the **published** assigned role. Personalized reminders are sent via Discord Bot REST API DMs from a reliable outbox dispatcher (`due_at` UTC + IANA timezone/DST handling, revision checks, 429 `retry_after`, bounded retries, failure visibility, test-DM).
- **Visual Direction:** Premium dark-neutral UI inspired by Artem Aleksandrov's iOS App Clip card (`https://www.awwwards.com/inspiration/app-clip-card-for-a-web-app-artem-aleksandrov-portfolio`) — refined card hierarchy, rounded surfaces, focused modals/sheets, subtle borders/motion, single accent color, functional WoW class colors only (no neon or heavy fantasy textures).

---

## 2. Proposed Project Architecture

### Application Layer (Next.js App Router, TypeScript `strict`)
- **Rendering & Data Access:** Server Components read guild data using user-scoped `@supabase/ssr` clients so PostgreSQL RLS is enforced on every request.
- **Mutations:** Server Actions (for UI forms/workflows) and Route Handlers (for `/auth/callback`, `/api/cron/reminders`, Discord verification callbacks) validate all payloads with **Zod**, enforce server-side guild membership/role checks, and verify `revision` for optimistic concurrency on roster edits.
- **Routes:**
  - Public/Auth: `/login`, `/auth/callback`, `/invite/[token]`
  - Authenticated: `/guilds`, `/g/[slug]`, `/g/[slug]/characters`, `/g/[slug]/members`, `/g/[slug]/raids`, `/g/[slug]/raids/[id]`, `/g/[slug]/settings`
  - Authorization never trusts `slug` alone; every request resolves `guild_id` and verifies membership/role server-side and via RLS.

### Domain & Integration Modules
- `lib/draft/`: Pure, deterministic TypeScript constraint solver (backtracking / bounded flow matching) with zero I/O, fully unit-tested.
- `lib/armory/`: Server-only `ArmoryProvider` (`lookupCharacter`, `getEquipment`, `refreshCharacter`) with OAuth client-credentials token caching, strict normalization, and no scraping fallback.
- `lib/discord/`: Server-only Discord REST client (DM channel open, message send, server/channel permission checks, test-DM, 429 `retry_after` handling). No persistent Gateway process.
- `lib/auth/`: Session helpers, `requireGuildRole`, invite token hashing (`SHA-256`).

### Database & Security Layer (Supabase PostgreSQL)
- All schema changes versioned in `supabase/migrations/`.
- Discord IDs stored as `text` (64-bit snowflakes exceed JS safe integers).
- Strict multi-guild isolation via `guild_id`, RLS policies on every exposed table, and composite foreign keys preventing cross-guild references.
- **Composite Raid Catalog Enforcement:** `raid_types(id, name, size)` seeded as read-only; `raids` and `raid_templates` reference `(raid_type_id, size)` via composite FK + `CHECK (size IN (10, 20, 40))`.
- **Transactional Postgres RPCs** (with explicit `auth.uid()` authorization checks) for critical invariants:
  - Creating a guild + initial `owner` membership atomically.
  - Atomic ownership transfer (single-owner invariant; prior owner -> `admin`).
  - Confirmed guild soft-delete + cancelling pending reminder jobs + audit log.
  - Atomic outbox job leasing (`FOR UPDATE SKIP LOCKED`) for reminders.
- `SUPABASE_SERVICE_ROLE_KEY` is restricted exclusively to server-only cron/system tasks and never exposed to client code or normal user requests.

---

## 3. Proposed Folder Structure

```text
app/
  (auth)/
    login/page.tsx
    auth/callback/route.ts
  invite/[token]/page.tsx
  guilds/page.tsx
  g/[slug]/
    layout.tsx                  # Guild shell (sidebar + mobile nav + guild context)
    page.tsx                    # Dashboard (next raid, signup, characters, consumes)
    characters/page.tsx
    members/page.tsx
    raids/page.tsx
    raids/[id]/page.tsx
    settings/page.tsx
  api/
    cron/reminders/route.ts     # CRON_SECRET authenticated dispatcher (Phase 4)
  layout.tsx
  globals.css                   # CSS design tokens & base styles
components/
  ui/                           # shadcn/ui accessible primitives & App Clip sheets
  layout/                       # App shell, navigation, loading/empty/error states
features/
  guilds/                       # Guild creation, invites, RBAC, transfer, delete
  characters/                   # Import modal, specs, claims, sync status
  raids/                        # Catalog, templates, signups, draft UI, group tables
  consumes/                     # Consume templates, rules, raider preview
lib/
  auth/                         # Session, RBAC guards, invite hashing
  supabase/                     # client.ts, server.ts, middleware.ts, admin.ts
  armory/                       # Server-only Blizzard Forever ArmoryProvider
  discord/                      # Server-only Discord REST API & reminder formatter
  draft/                        # Pure deterministic raid draft engine
  time/                         # UTC <-> IANA timezone & Discord timestamp helpers
supabase/
  migrations/                   # Ordered SQL migrations + RLS + RPCs + seeds
tests/
  fixtures/                     # Anonymized Armory & Discord fixtures
  unit/                         # Draft engine, consume matching, RBAC, validation
  integration/                  # Two-guild RLS isolation, transactional RPCs
  e2e/                          # Playwright flows (desktop 1440, tablet 768, mobile 375)
docs/
  architecture.md
  infrastructure.md
  decisions.md
plan.md
README.md
CHANGELOG.md
.env.example
```

---

## 4. Required Dependencies

Recommended stable, compatible versions (verified against npm registry; lockfile `pnpm-lock.yaml` will be committed in Phase 1):

| Category | Packages | Purpose |
|---|---|---|
| **Core Framework** | `next` (`^16.5`), `react` (`^19.3`), `react-dom` (`^19.3`) | App Router, Server Components, Server Actions |
| **Language & Validation** | `typescript` (`strict: true`), `zod` (`^4.6`) | End-to-end strict types & server/form validation |
| **Styling & UI** | `tailwindcss` (`^4.3`), `@tailwindcss/postcss`, `tw-animate-css`, `lucide-react`, `clsx`, `tailwind-merge`, `class-variance-authority`, shadcn/ui Radix primitives | Tokenized dark-neutral design system & accessible dialogs/sheets/tables |
| **Database & Auth** | `@supabase/supabase-js` (`^2.120`), `@supabase/ssr` (`^0.12`) | Cookie-based SSR auth & RLS-scoped Postgres access |
| **Timezones** | `date-fns`, `@date-fns/tz` | Deterministic UTC <-> IANA timezone & DST conversions |
| **Testing & Linting** | `eslint`, `eslint-config-next`, `vitest`, `@testing-library/react`, `@playwright/test` | Lint, typecheck, unit, RLS integration, and responsive E2E tests |
| **Tooling** | `pnpm` (needs local install — not currently in PATH on this machine), `supabase` CLI | Reproducible lockfile & local migration/RLS testing |

---

## 5. Required Environment Variables

`.env.example` will contain placeholders only. Secrets belong exclusively in local `.env.local` (gitignored) and Vercel Environment Settings.

| Variable | Scope | Needed From | Description |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Client & Server | Phase 1 | Supabase project URL (`https://<ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client & Server | Phase 1 | Supabase publishable/anon key (safe for browser; RLS-protected) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only** | Phase 1 / 4 | Elevated key for cron/system tasks & test harnesses only |
| `APP_URL` | Server | Phase 1 | Canonical base URL (`http://localhost:3000` locally, prod URL on Vercel) |
| `BLIZZARD_CLIENT_ID` | **Server-only** | Phase 0 / 2 | Battle.net OAuth2 Client ID for Armory API |
| `BLIZZARD_CLIENT_SECRET` | **Server-only** | Phase 0 / 2 | Battle.net OAuth2 Client Secret |
| `DISCORD_APPLICATION_ID` | **Server-only** | Phase 4 | Discord Application ID (used for bot invite URL generation) |
| `DISCORD_BOT_TOKEN` | **Server-only** | Phase 4 | Discord Bot token for REST API DMs & channel verification |
| `CRON_SECRET` | **Server-only** | Phase 4 | Shared secret (`openssl rand -hex 32`) protecting `/api/cron/reminders` |

> **Note:** The Discord OAuth2 **Client Secret** is configured inside the Supabase Dashboard (Auth -> Providers -> Discord) and does **not** need to be stored in Next.js environment variables.

---

## 6. Supabase Configuration Requirements (ChatGPT + Owner)

1. **Create a Dev Supabase project** (separate Production project in Phase 5; recommend an EU region such as Frankfurt or Ireland to match `Europe/Copenhagen` and EU realms).
2. **Configure Discord Auth Provider** (Authentication -> Providers -> Discord):
   - Enable Discord provider.
   - Enter Discord Application `Client ID` and `Client Secret`.
   - Copy the **Callback URL** shown by Supabase (`https://<dev-project-ref>.supabase.co/auth/v1/callback`) for Discord OAuth2 settings.
3. **Configure Auth URLs** (Authentication -> URL Configuration):
   - **Site URL:** `http://localhost:3000` (for dev project).
   - **Redirect URLs allowlist:**
     - `http://localhost:3000/auth/callback`
     - Approved Vercel Preview URL(s) once created (and production `https://<domain>/auth/callback` on the prod project in Phase 5).
4. **Retrieve API Keys** (Project Settings -> API):
   - Share `Project URL`, `Publishable Key` (confirm whether project uses the new `sb_publishable_...` key or legacy `anon` JWT key so we align `.env.local`), and `Service Role / Secret Key` privately with the project owner for `.env.local` and Vercel.
5. **Check Cron Extensions** (if using Vercel Hobby plan):
   - Verify whether `pg_cron` and `pg_net` can be enabled in Database -> Extensions (needed in Phase 4 if Vercel Hobby cannot run sub-daily crons).

---

## 7. Discord Application & OAuth Requirements (ChatGPT + Owner)

Portal: `https://discord.com/developers/applications` (create a dedicated **Dev** app now; create a separate **Prod** app in Phase 5).

1. **Application & OAuth2 (needed for Phase 1 login):**
   - Create application (e.g., `WoW Forever Raid Manager (Dev)`).
   - Under **OAuth2 -> Redirects**, add Supabase's callback URL: `https://<dev-project-ref>.supabase.co/auth/v1/callback`.
   - Copy **Client ID** and **Client Secret** into Supabase Auth -> Discord provider.
   - Login uses minimal OAuth scopes (`identify`; `email` only if Supabase requires it). Login does **not** require bot installation.
2. **Bot Configuration (needed for Phase 4 reminders):**
   - Under **Bot**, create the bot user and generate `DISCORD_BOT_TOKEN` (store securely, never commit).
   - **No Privileged Gateway Intents** are required for MVP (REST API only).
   - Bot invite permissions (least privilege): `View Channel` (`1024`) + `Send Messages` (`2048`) + `Embed Links` (`16384`) = **`19456`**. Never request `Administrator`.
3. **Test Discord Server (Phase 4 verification):**
   - Prepare a private test Discord server where the dev bot can be installed, with at least two test accounts: one allowing server DMs and one blocking server DMs (to verify privacy-failure handling).

---

## 8. Blizzard Armory API Verification Requirements (ChatGPT + Owner — Gate Before Phase 2)

Portal: `https://develop.battle.net/access/clients`

Per `plan.md` Section 5, **do not assume endpoint paths or response shapes**. Before Phase 2 begins, verify with real authenticated requests against a known EU WoW Forever character and save anonymized JSON responses (no tokens) so they can be committed under `tests/fixtures/armory/`:

1. **Create API Client** and obtain `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET`.
2. **Verify OAuth2 Client Credentials:**
   ```bash
   curl -s --user "$BLIZZARD_CLIENT_ID:$BLIZZARD_CLIENT_SECRET" \
     -d "grant_type=client_credentials" \
     https://oauth.battle.net/token
   ```
3. **Verify WoW Forever Namespaces & Endpoints** (candidates to confirm: `profile-forever-eu`, `static-forever-eu`, `dynamic-forever-eu` on `https://eu.api.blizzard.com`):
   - **Character Profile Summary:** Confirm exact URL format (realm slug + lowercase URL-encoded character name), external character `id`, `character_class`, `equipped_item_level` / `average_item_level`, and active spec fields.
   - **Character Equipment:** Confirm exact endpoint & equipped items / item-level structure.
   - **Character Specializations / Talents:** Confirm exact endpoint & spec naming for Forever (needed to build an accurate Forever spec-to-role map rather than assuming Retail mappings).
4. **Verify Edge Cases:**
   - Unknown character (`404`).
   - Private profile (user disabled *"Community Sites and Apps"* in Battle.net privacy settings — confirm exact HTTP status/body).
   - Rate-limit headers / `429` response structure.
   - Character Armory URL format (so the URL parser accepts exact real Armory URLs).

---

## 9. Vercel Configuration Requirements (ChatGPT + Owner)

1. **Create Vercel Project** linked to `https://github.com/Lauritsbrix/wowForever-raidplan` with Framework Preset `Next.js` and Package Manager `pnpm`.
2. **Environment Isolation:**
   - **Preview / Development:** Configure env vars pointing to the **Dev** Supabase project and **Dev** Discord bot.
   - **Production (Phase 5):** Configure separate env vars pointing to the **Prod** Supabase project and **Prod** Discord bot.
3. **Cron Scheduling Plan (Critical Check):**
   - **Vercel Hobby (Free)** only allows **1 cron invocation per day** with +/-59 min timing jitter and **rejects sub-daily cron expressions at deploy time**.
   - `plan.md` requires reminders normally within **5 minutes** of `due_at`.
   - Choose one of two supported setups before Phase 4:
     - **Option A:** Vercel **Pro** plan (supports per-minute / every-5-min cron calling `/api/cron/reminders` with `CRON_SECRET`), **or**
     - **Option B:** Vercel **Hobby** + **Supabase `pg_cron` + `pg_net`** invoking `https://<app>/api/cron/reminders` every 1-5 minutes with `Authorization: Bearer <CRON_SECRET>`.

---

## 10. Potential Technical Blockers

1. **Unverified Blizzard WoW Forever API Contract (Blocks Phase 2):** If the Forever profile/equipment/spec endpoints differ from Classic/Retail or omit equipped iLvl/specs, we must either adjust the adapter to the verified response contract or obtain explicit approval for a clearly labeled manual character entry fallback.
2. **Vercel Hobby Cron Limitation (Blocks Phase 4 SLA):** Hobby cannot run sub-daily crons; requires either Vercel Pro or Supabase `pg_cron` + `pg_net`.
3. **Discord DM Privacy & Shared-Server Requirement:** Bots can only DM users who share a server with the bot and allow server DMs. Delivery failures are expected in the wild and must be surfaced cleanly to officers alongside an approved fallback behavior.
4. **Visual Reference Inspection & Mockup Gate:** Structural/aesthetic details of Artem Aleksandrov's App Clip card reference were researched via web search (iOS-inspired floating rounded card/sheet, continuous curves, crisp header/content/CTA hierarchy, restrained motion), but this CLI environment lacks a graphical browser to view the Awwwards image frames directly. Before building full Phase 1 pages, align via owner-provided screenshots or approve a live Phase 1 design-system & shell mockup first.
5. **Local Dev Environment (`pnpm` & Node version):** Local machine currently has `node v26.12.0` and `npm`, while `pnpm` and `corepack` are not installed. Before scaffolding Phase 1, `pnpm` needs to be installed locally (e.g. `brew install pnpm` or `npm install -g pnpm`), and Next.js + Playwright compatibility on Node v26 should be verified.
6. **Discord Server Verification During Bot Setup (Phase 4):** Because app guilds and Discord servers have separate IDs, verifying that the officer connecting a channel actually has permission on that Discord server must be enforced server-side (preventing a user from linking another guild's Discord channel).

---

## 11. Visual Design Specification & Approved Product Decisions

### Approved Visual Direction (from Reference Screenshot)
Based on the approved Artem Aleksandrov iOS / App Clip reference screenshot:
- **Canvas & Depth:** Ultra-deep obsidian canvas (`#09090B`) with a subtle, low-opacity deep violet ambient radial glow (`#1D1135`) — restrained and premium, never neon.
- **Widget / Card Surfaces:** Matte charcoal (`#16161A`) with `1px` translucent borders (`rgba(255, 255, 255, 0.08)` default, `0.14` hover/focus) and generous continuous corners (`20px–24px`).
- **Elevated Modals / App Clip Sheets:** Two-part card geometry (`24px–28px` radius): dark violet-tinted hero header with circular translucent close (`×`) button + elevated `#1F1F24` action surface + `1px` internal divider + pill-shaped primary CTA button + subtle metadata footer.
- **Typography:** Clean geometric/system sans-serif (`Inter` / `-apple-system, BlinkMacSystemFont`), crisp white titles (`#F5F5F7`), neutral secondary text (`#A1A1AA`), muted labels (`#6E6E76`), and `tabular-nums` for all capacities, times, and `iLvl` values.
- **Color Accents & Semantics:**
  - Primary CTA accent: iOS Cobalt Blue (`#0A84FF`) in pill-shaped action buttons (`Draft Team`, `Publish`, `Sign Up`, `Import`, `Create`).
  - Secondary subtle highlight: Soft Violet (`#9D6BFF`) used sparingly in App Clip headers and active indicators.
  - Semantic statuses: Emerald (`#30D158`, Going / Ready), Warm Amber (`#FF9F0A`, Tentative / Drafting / Warning), Coral Red (`#FF453A`, Declined / Missing requirement / Danger).
  - WoW Class Colors: Functional information only (icon/color marker + accessible text label in group tables and character cards).
- **UI Pattern Mapping:**
  - *App Clip card* -> Character Import preview, Create Raid, Player Swap/Lock, Create Guild, Invite Accept, Ownership Transfer & Delete confirmation sheets.
  - *Status stepper card* -> Raid lifecycle (`Open -> Drafting -> Published -> Reminders Sent`) and guild setup status.
  - *Compact KPI widgets* -> Capacity (`18/20`), Role Quotas, Member/Character counts, Consume readiness.
  - *Notes card* -> Guild notices, raid notes, personal consume instructions.
  - *5-player group tables* -> Responsive `#16161A` widget cards (`2`, `4`, or `8` groups) displaying `Name | Main spec | Off spec | iLvl` with zero horizontal scroll on mobile.

### Approved Product Decisions (Project Owner Sign-Off: 2026-12-15)

| # | Decision | Approved Setting | Status |
|---|---|---|---|
| 1 | **UI Language** | English UI (project communication in Danish/English as needed) | Approved |
| 2 | **Multi-guild Membership** | One Discord user may belong to multiple guilds simultaneously | Approved |
| 3 | **Admin vs. Officer Labels** | Keep both labels with identical operational permissions; only `Owner` can assign/revoke them | Approved |
| 4 | **Character Claim Approval** | Unique character claim per guild; officer/admin/owner approval required (manual conflict resolution) | Approved |
| 5 | **Draft Tie-Break Order** | Preserve locks -> satisfy role/class constraints & maximize filled slots -> main spec > accepted off spec -> higher iLvl (`null` last) -> earlier `signed_at` -> stable ID | Approved |
| 6 | **Consume Rule Overlap** | Deduplicate identical consume items across matching rules by keeping the **highest quantity** | Approved |
| 7 | **Reminder Lead Time & Fallback** | Default `60 min` before start (editable); on DM failure, log/display error + optional guild-channel **general** reminder with link (no public personal consume lists) | Approved |
| 8 | **Hosting & Cron Plan** | Default architecture supports both Vercel Pro Cron and Vercel Hobby + Supabase `pg_cron`/`pg_net` via `/api/cron/reminders` (`CRON_SECRET`); final tier confirmed by Owner + ChatGPT before Phase 4 | Approved |
| 9 | **Armory Fallback Policy** | Hold Phase 2 Armory integration until Blizzard Forever API verification passes (or explicit manual fallback sign-off if API is unavailable) | Approved |
| 10 | **UI Mockup Gate** | Approved visual direction from reference screenshot; Phase 1 implements the design system & responsive shell directly in line with this specification | Approved |

---

## 12. Task Separation & Phase 1 Implementation Checklist

### A. Tasks for ChatGPT & Project Owner (Before / Parallel to Phase 1)
- [ ] **Owner:** Approve or adjust the 10 product decisions in Section 11.
- [ ] **Owner + ChatGPT:** Create **Dev Supabase project** (EU region) and note `Project URL`, `Publishable Key`, and `Service Role Key`.
- [ ] **Owner + ChatGPT:** Create **Dev Discord Application** (`OAuth2` redirect pointing to Supabase callback URL) and enable Discord provider in Dev Supabase; add `http://localhost:3000/auth/callback` to Supabase Redirect Allowlist.
- [ ] **Owner + ChatGPT:** Place Dev credentials into local `.env.local` (never commit).
- [ ] **Owner + ChatGPT:** Create **Vercel project** connected to GitHub repo and confirm Cron plan choice (Vercel Pro vs. Supabase `pg_cron`).
- [ ] **Owner + ChatGPT (Gate before Phase 2):** Create Blizzard Developer client at `develop.battle.net`, execute the Section 8 verification curl checks on a known EU WoW Forever character, and provide anonymized response JSONs + confirmed Forever class/spec list.

### B. Concrete Phase 1 Implementation Checklist (Gemini — Starts After Approval)
1. **Local Tooling & Project Scaffold**
   - [ ] Install/verify `pnpm` and scaffold Next.js App Router + TypeScript (`strict: true`) + Tailwind CSS v4 + shadcn/ui + ESLint + Vitest + Playwright.
   - [ ] Configure `package.json` scripts (`dev`, `build`, `lint`, `typecheck`, `test:unit`, `test:integration`, `test:e2e`) and commit `pnpm-lock.yaml`.
   - [ ] Create baseline docs: `README.md`, `CHANGELOG.md`, `docs/architecture.md`, `docs/infrastructure.md`, `docs/decisions.md`, and `.env.example` (placeholders only).
2. **Design System & Responsive Shell (Mockup Checkpoint)**
   - [ ] Define CSS design tokens (`surface`, `elevated`, `border`, `text`, `muted`, `accent`, `radius`, `spacing`, functional WoW class colors) and typography.
   - [ ] Build reusable App Clip-inspired card/sheet/modal primitives, form controls, and consistent loading/empty/error states.
   - [ ] Build desktop sidebar + compact mobile navigation shell verified at `375px`, `768px`, and `1440px` with keyboard focus and `prefers-reduced-motion` support.
3. **Database Migrations, RLS & Transactional RPCs (`supabase/migrations/`)**
   - [ ] Create tables: `profiles`, `guilds`, `guild_members`, `guild_invites`, `audit_log` with UUID PKs, `text` Discord IDs, unique constraints, single-owner invariant, and indexes.
   - [ ] Enable strict RLS on all exposed tables enforcing full multi-guild isolation.
   - [ ] Implement authorized transactional RPCs: `create_guild_with_owner`, `redeem_guild_invite`, `update_member_role`, `transfer_guild_ownership` (atomic; old owner -> `admin`), and `delete_guild` (confirmed soft-delete + audit entry).
4. **Authentication & Guild Management Features**
   - [ ] Implement `/login`, `/auth/callback`, middleware session refresh, logout, and profile sync keyed by `discord_user_id`.
   - [ ] Implement `/guilds` (guild switcher + create guild modal/sheet).
   - [ ] Implement `/g/[slug]` (initial guild dashboard shell).
   - [ ] Implement `/g/[slug]/members` (member roster, Owner role assignment, Officer+ member removal, expiring/revocable invite link generation + `/invite/[token]` redemption with rate limiting).
   - [ ] Implement `/g/[slug]/settings` (guild settings, atomic ownership transfer dialog, confirmed guild deletion dialog).
5. **Phase 1 Verification & Gate**
   - [ ] Unit tests for RBAC matrix, input schemas, and invite token handling.
   - [ ] Integration tests verifying **two-guild isolation** (Guild A cannot read/write Guild B, Raider cannot invite/promote, Officer cannot transfer/delete, atomic owner transfer preserves invariants).
   - [ ] Playwright E2E tests for Discord auth session handling, guild creation/invite flow, and responsive layouts (`375px`, `768px`, `1440px`).
   - [ ] Run `pnpm lint`, `pnpm typecheck`, all tests, and `pnpm build`; update `plan.md` and `CHANGELOG.md`; report results and wait for approval before Phase 2.
