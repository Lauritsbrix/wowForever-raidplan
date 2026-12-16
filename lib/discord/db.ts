import { Pool } from "pg";
import type { ConsumeRuleInput } from "@/lib/consumes/engine";
import type { GuildRole } from "@/lib/auth/permissions";
import type { ReminderTemplateType } from "@/lib/discord/templates";
import type { RaidRole } from "@/lib/wow/spec-roles";

/**
 * Decision 2B: Restricted PostgreSQL connection strictly using DISCORD_DATABASE_URL
 * (connecting as the least-privilege `discord_bot_runtime` role which has ZERO table privileges
 * and EXECUTE access ONLY on approved `public.discord_*` RPCs).
 * NEVER falls back to service_role.
 */

let sharedPool: Pool | null = null;

export function isDiscordDatabaseConfigured(): boolean {
  return Boolean(process.env.DISCORD_DATABASE_URL?.trim());
}

function getRestrictedPool(): Pool {
  if (typeof window !== "undefined") {
    throw new Error("Discord database client must only run on the server.");
  }

  const connectionString = process.env.DISCORD_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      "DISCORD_DATABASE_URL is not configured. Discord interactions require the restricted discord_bot_runtime database connection.",
    );
  }

  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      ssl: connectionString.includes("localhost")
        ? undefined
        : { rejectUnauthorized: false },
    });
  }

  return sharedPool;
}

export async function discordClaimInteraction(input: {
  interactionId: string;
  discordServerId: string;
  actorDiscordId: string;
  actionType: string;
}): Promise<boolean> {
  const pool = getRestrictedPool();
  const res = await pool.query<{ claimed: boolean }>(
    "SELECT public.discord_claim_interaction($1, $2, $3, $4) AS claimed",
    [
      input.interactionId,
      input.discordServerId,
      input.actorDiscordId,
      input.actionType,
    ],
  );
  return Boolean(res.rows[0]?.claimed);
}

export interface DiscordGuildContext {
  guild_id: string;
  guild_slug: string;
  guild_name: string;
  guild_timezone: string;
  channel_id: string;
  mention_role_id: string | null;
  actor_user_id: string | null;
  actor_role: GuildRole | null;
  actor_display_name: string | null;
}

export async function discordGetGuildContext(
  discordServerId: string,
  actorDiscordId: string,
): Promise<DiscordGuildContext | null> {
  const pool = getRestrictedPool();
  const res = await pool.query<DiscordGuildContext>(
    "SELECT * FROM public.discord_get_guild_context($1, $2)",
    [discordServerId, actorDiscordId],
  );
  return res.rows[0] ?? null;
}

export interface DiscordActiveRaid {
  raid_id: string;
  raid_name: string;
  raid_type_id: string;
  start_at: string;
  signup_deadline: string;
  status: string;
  guild_slug: string;
}

export async function discordListActiveRaids(
  discordServerId: string,
  actorDiscordId: string,
): Promise<DiscordActiveRaid[]> {
  const pool = getRestrictedPool();
  const res = await pool.query<DiscordActiveRaid>(
    "SELECT * FROM public.discord_list_active_raids($1, $2)",
    [discordServerId, actorDiscordId],
  );
  return res.rows;
}

export interface DiscordSignupContextPayload {
  error?: string;
  guild_id?: string;
  guild_slug?: string;
  actor_role?: GuildRole;
  raid_id?: string;
  raid_name?: string;
  raid_status?: string;
  start_at?: string;
  signup_deadline?: string;
  deadline_passed?: boolean;
  approved_characters?: {
    id: string;
    name: string;
    class_name: string;
    main_spec: string;
    off_spec: string | null;
  }[];
  current_signup?: {
    character_id: string;
    status: "going" | "tentative" | "declined";
    allow_offspec: boolean;
  } | null;
}

export async function discordGetSignupContext(
  discordServerId: string,
  actorDiscordId: string,
  raidId: string,
): Promise<DiscordSignupContextPayload> {
  const pool = getRestrictedPool();
  const res = await pool.query<{ payload: DiscordSignupContextPayload }>(
    "SELECT public.discord_get_signup_context($1, $2, $3::uuid) AS payload",
    [discordServerId, actorDiscordId, raidId],
  );
  return res.rows[0]?.payload ?? { error: "unknown_error" };
}

export async function discordUpsertSignup(input: {
  discordServerId: string;
  actorDiscordId: string;
  raidId: string;
  characterId: string;
  status: "going" | "tentative" | "declined";
  allowOffspec: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  guild_slug?: string;
  raid_name?: string;
  character_name?: string;
  main_spec?: string;
  off_spec?: string | null;
  status?: string;
  allow_offspec?: boolean;
}> {
  const pool = getRestrictedPool();
  const res = await pool.query<{ payload: Record<string, unknown> }>(
    "SELECT public.discord_upsert_signup($1, $2, $3::uuid, $4::uuid, $5::public.raid_signup_status, $6) AS payload",
    [
      input.discordServerId,
      input.actorDiscordId,
      input.raidId,
      input.characterId,
      input.status,
      input.allowOffspec,
    ],
  );
  return (res.rows[0]?.payload ?? { ok: false, error: "Signup failed" }) as {
    ok: boolean;
    error?: string;
    guild_slug?: string;
    raid_name?: string;
    character_name?: string;
    main_spec?: string;
    off_spec?: string | null;
    status?: string;
    allow_offspec?: boolean;
  };
}

export interface DiscordPersonalConsumesPayload {
  error?: string;
  guild_slug?: string;
  raid_id?: string;
  raid_name?: string;
  start_at?: string;
  source?: "published" | "preliminary" | "none";
  character_name?: string | null;
  class_name?: string | null;
  assigned_spec?: string | null;
  assigned_role?: RaidRole | null;
  rules?: ConsumeRuleInput[];
  checked_keys?: string[];
}

export async function discordGetPersonalConsumesContext(
  discordServerId: string,
  actorDiscordId: string,
  raidId: string,
): Promise<DiscordPersonalConsumesPayload> {
  const pool = getRestrictedPool();
  const res = await pool.query<{ payload: DiscordPersonalConsumesPayload }>(
    "SELECT public.discord_get_personal_consumes_context($1, $2, $3::uuid) AS payload",
    [discordServerId, actorDiscordId, raidId],
  );
  return res.rows[0]?.payload ?? { error: "unknown_error" };
}

export async function discordToggleConsumeCheck(input: {
  discordServerId: string;
  actorDiscordId: string;
  raidId: string;
  itemKey: string;
}): Promise<boolean> {
  const pool = getRestrictedPool();
  const res = await pool.query<{ checked: boolean }>(
    "SELECT public.discord_toggle_consume_check($1, $2, $3::uuid, $4) AS checked",
    [
      input.discordServerId,
      input.actorDiscordId,
      input.raidId,
      input.itemKey,
    ],
  );
  return Boolean(res.rows[0]?.checked);
}

export interface DiscordReminderContextPayload {
  error?: string;
  guild_id?: string;
  guild_slug?: string;
  channel_id?: string;
  mention_role_id?: string | null;
  raid_id?: string;
  raid_name?: string;
  start_at?: string;
  raid_status?: string;
  template_body?: string | null;
  recipients?: {
    user_id: string;
    discord_user_id: string;
    display_name: string;
  }[];
}

export async function discordGetReminderContext(
  discordServerId: string,
  actorDiscordId: string,
  raidId: string,
  templateType: ReminderTemplateType,
): Promise<DiscordReminderContextPayload> {
  const pool = getRestrictedPool();
  const res = await pool.query<{ payload: DiscordReminderContextPayload }>(
    "SELECT public.discord_get_reminder_context($1, $2, $3::uuid, $4::public.reminder_template_type) AS payload",
    [discordServerId, actorDiscordId, raidId, templateType],
  );
  return res.rows[0]?.payload ?? { error: "unknown_error" };
}

export async function discordRecordReminderAudit(input: {
  discordServerId: string;
  actorDiscordId: string;
  raidId: string;
  action: string;
  metadata: Record<string, unknown>;
}): Promise<void> {
  const pool = getRestrictedPool();
  await pool.query(
    "SELECT public.discord_record_reminder_audit($1, $2, $3::uuid, $4, $5::jsonb)",
    [
      input.discordServerId,
      input.actorDiscordId,
      input.raidId,
      input.action,
      JSON.stringify(input.metadata),
    ],
  );
}
