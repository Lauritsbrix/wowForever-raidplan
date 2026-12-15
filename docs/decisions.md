# Approved Product & Technical Decisions

All decisions below were approved by the Project Owner on **2026-12-15** based on `plan.md` and `rapport.md`.

| ID | Topic | Approved Decision |
|---|---|---|
| D-01 | **UI Language** | English UI; working documentation may use English/Danish as needed. |
| D-02 | **Multi-Guild Membership** | A single Discord account may belong to multiple guilds simultaneously. |
| D-03 | **Role Model** | Guild-scoped `owner`, `admin`, `officer`, `raider`. `admin` and `officer` share identical operational rights; only `owner` can assign/revoke `admin`/`officer`, remove `admin`/`officer`, transfer ownership, or delete the guild. Exactly one owner per guild. |
| D-04 | **Ownership Transfer** | Atomic transfer to an existing guild member; previous owner automatically becomes `admin`. Owner cannot leave a guild without transferring ownership or deleting the guild. |
| D-05 | **Fixed Raid Catalog** | MVP strictly supports `barrow_deeps` (10 players / 2 groups), `hyjal_summit` (20 players / 4 groups), and `onyxias_lair` (40 players / 8 groups). Group size is fixed at 5 slots. Enforced in UI, server, and DB. |
| D-06 | **Character Claim Approval** | Unique character claim per guild; officer/admin/owner approval required with manual conflict resolution. |
| D-07 | **Deterministic Raid Draft** | No weighted scoring, hidden class priorities, item-level ranking, or AI optimization. Preserve locked slots -> satisfy explicit constraints & maximize filled slots -> main spec > accepted off spec -> earlier `signed_at` -> stable ID. |
| D-08 | **Consume Overlap Rule** | Overlapping rules for the same consume item deduplicate by keeping the **highest quantity**. |
| D-09 | **Discord Reminders** | Default lead time 60 minutes before raid start (editable). On DM failure, record & surface delivery error + optional general guild-channel reminder with raid link (never posting personal consume lists publicly). |
| D-10 | **Visual Design System** | Dark-neutral iOS/App Clip–inspired aesthetic based on Artem Aleksandrov's portfolio reference: `#09090B` obsidian canvas with subtle `#1D1135` ambient violet depth, `#16161A` matte widget cards, `#1F1F24` two-part App Clip sheets, `#0A84FF` pill CTAs, `#9D6BFF` subtle secondary highlight, and functional WoW class colors only. |
| D-11 | **Cron Scheduling** | `/api/cron/reminders` authenticated via `CRON_SECRET`, compatible with either Vercel Pro Cron or Supabase `pg_cron` + `pg_net` (final hosting tier confirmed before Phase 4). |
| D-12 | **Armory API Contract (Verified)** | Blizzard WoW Forever API verification confirmed: character lookup uses `first-name–surname` slugs without realms, and the specializations endpoint exposes active and alternative talent groups via `is_active` and `spent_points`. Identify specs from talent point distribution. **No equipment or item-level (ilvl) lookups, fields, drafting logic, or UI columns.** |
| D-13 | **Invite Join Role** | All new members joining via guild invite links are assigned the `raider` role exclusively (hardcoded in `redeem_guild_invite`). Only the guild `owner` can later promote members to `officer` or `admin`. |
