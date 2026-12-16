# WoW Forever Raid Manager

Multi-guild raid planning, character synchronization, deterministic raid drafting, consume management, and personalized Discord reminders for **World of Warcraft: Forever**.

## Requirements

- **Node.js** 20+ (tested on Node 26)
- **pnpm** 10+ (`pnpm@12.29.0`)
- A **Supabase** project with Discord OAuth enabled (see [docs/infrastructure.md](docs/infrastructure.md))

## Quick Start (Local Development)

1. Install dependencies:
   ```bash
   pnpm install
   ```

2. Copy `.env.example` to `.env.local` and fill in your **Dev** Supabase credentials:
   ```bash
   cp .env.example .env.local
   ```
   > Never commit `.env.local` or real secrets.

3. Apply all 7 database migrations in exact order to your Supabase database (via Supabase CLI or SQL Editor):
   - `supabase/migrations/202612150001_phase1_core_schema.sql`
   - `supabase/migrations/202612150002_phase1_rls_and_rpcs.sql`
   - `supabase/migrations/202612150003_phase1_permissions.sql`
   - `supabase/migrations/202612150004_phase2_characters.sql`
   - `supabase/migrations/202612150005_phase3_raids.sql`
   - `supabase/migrations/202612160001_phase4_consumes_and_discord.sql`
   - `supabase/migrations/202612160002_discord_consumes_records.sql`

4. For Discord HTTP Interactions, set a strong password on the restricted `discord_bot_runtime` PostgreSQL role (never committed), configure `DISCORD_DATABASE_URL`, and register slash commands:
   ```bash
   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... node scripts/register-discord-commands.mjs
   ```

5. Start the local dev server:
   ```bash
   pnpm dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Available Scripts

| Command | Description |
|---|---|
| `pnpm dev` | Run Next.js development server |
| `pnpm build` | Verify production build |
| `pnpm start` | Start production server |
| `pnpm lint` | Run ESLint checks |
| `pnpm typecheck` | Run TypeScript strict type checking (`tsc --noEmit`) |
| `pnpm test:unit` | Run unit tests (Vitest) |
| `pnpm test:integration` | Run two-guild RLS & RPC integration tests against configured Dev Supabase |
| `pnpm test:e2e` | Run Playwright E2E and responsive layout checks (`375px`, `768px`, `1024px`, `1440px`) |

## Project Documentation

- [plan.md](plan.md) — Primary product specification and phase checklist
- [rapport.md](rapport.md) — Phase 0 analysis and ChatGPT/Owner handover
- [docs/architecture.md](docs/architecture.md) — Technical architecture and security boundaries
- [docs/infrastructure.md](docs/infrastructure.md) — External service setup (Supabase, Discord, Blizzard, Vercel)
- [docs/operations.md](docs/operations.md) — Production deployment, backups, rollback, known limitations & pilot checklist
- [docs/decisions.md](docs/decisions.md) — Approved product and design decisions
- [CHANGELOG.md](CHANGELOG.md) — Completed changes by phase
