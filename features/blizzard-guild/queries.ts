import type { SupabaseClient } from "@supabase/supabase-js";

export interface BlizzardGuildIntegrationRecord {
  guildId: string;
  region: "eu" | "us" | "kr" | "tw";
  blizzardGuildId: string;
  guildSlug: string;
  guildName: string;
  faction: string | null;
  reportedMemberCount: number | null;
  lastSyncedAt: string | null;
  lastSyncStatus: "never" | "ok" | "error";
  lastSyncError: string | null;
  lastSyncSummary: {
    total_roster_members?: number;
    eligible_roster_members?: number;
    excluded_roster_members?: number;
    released_characters?: number;
    removed_upcoming_signups?: number;
    cleared_upcoming_slots?: number;
  };
}

export interface BlizzardGuildRankRecord {
  rankIndex: number;
  label: string;
  isEligible: boolean;
  lastSeenMemberCount: number;
}

export interface SyncedRosterCandidateRecord {
  externalId: string;
  characterSlug: string;
  name: string;
  surname: string;
  level: number | null;
  classId: number | null;
  className: string;
  raceName: string | null;
  faction: string | null;
  blizzardRank: number;
  rankLabel: string;
  isEligible: boolean;
  syncedAt: string;
}

export interface GuildBlizzardSettingsData {
  integration: BlizzardGuildIntegrationRecord | null;
  ranks: BlizzardGuildRankRecord[];
  eligibleMemberCount: number;
  excludedMemberCount: number;
}

export interface OfficerNotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  raidId: string | null;
  entityId: string | null;
  createdAt: string;
}

export async function loadBlizzardGuildSettings(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
): Promise<GuildBlizzardSettingsData> {
  const [integrationRes, ranksRes] = await Promise.all([
    supabase
      .from("blizzard_guild_integrations")
      .select(
        "guild_id, region, blizzard_guild_id, guild_slug, guild_name, faction, reported_member_count, last_synced_at, last_sync_status, last_sync_error, last_sync_summary_json",
      )
      .eq("guild_id", guildId)
      .eq("is_active", true)
      .maybeSingle(),
    supabase
      .from("blizzard_guild_ranks")
      .select("rank_index, label, is_eligible, last_seen_member_count")
      .eq("guild_id", guildId)
      .order("rank_index", { ascending: true }),
  ]);

  const ranks: BlizzardGuildRankRecord[] = (ranksRes.data ?? []).map((r) => ({
    rankIndex: r.rank_index,
    label: r.label,
    isEligible: r.is_eligible,
    lastSeenMemberCount: r.last_seen_member_count,
  }));

  const eligibleMemberCount = ranks
    .filter((r) => r.isEligible)
    .reduce((sum, r) => sum + r.lastSeenMemberCount, 0);
  const excludedMemberCount = ranks
    .filter((r) => !r.isEligible)
    .reduce((sum, r) => sum + r.lastSeenMemberCount, 0);

  const row = integrationRes.data;
  const integration: BlizzardGuildIntegrationRecord | null = row
    ? {
        guildId: row.guild_id,
        region: row.region,
        blizzardGuildId: row.blizzard_guild_id,
        guildSlug: row.guild_slug,
        guildName: row.guild_name,
        faction: row.faction,
        reportedMemberCount: row.reported_member_count,
        lastSyncedAt: row.last_synced_at,
        lastSyncStatus: row.last_sync_status,
        lastSyncError: row.last_sync_error,
        lastSyncSummary: (row.last_sync_summary_json ?? {}) as BlizzardGuildIntegrationRecord["lastSyncSummary"],
      }
    : null;

  return {
    integration,
    ranks,
    eligibleMemberCount,
    excludedMemberCount,
  };
}

export async function loadSyncedRosterCandidates(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
): Promise<{
  integration: BlizzardGuildIntegrationRecord | null;
  ranks: BlizzardGuildRankRecord[];
  members: SyncedRosterCandidateRecord[];
}> {
  const [settings, membersRes] = await Promise.all([
    loadBlizzardGuildSettings(supabase, guildId),
    supabase
      .from("blizzard_guild_roster_members")
      .select(
        "external_id, character_slug, name, surname, level, class_id, class_name, race_name, faction, blizzard_rank, synced_at",
      )
      .eq("guild_id", guildId)
      .order("name", { ascending: true }),
  ]);

  const rankMap = new Map<number, BlizzardGuildRankRecord>(
    settings.ranks.map((r) => [r.rankIndex, r]),
  );

  const members: SyncedRosterCandidateRecord[] = (membersRes.data ?? []).map(
    (m) => {
      const rankMeta = rankMap.get(m.blizzard_rank);
      return {
        externalId: m.external_id,
        characterSlug: m.character_slug,
        name: m.name,
        surname: m.surname,
        level: m.level,
        classId: m.class_id,
        className: m.class_name,
        raceName: m.race_name,
        faction: m.faction,
        blizzardRank: m.blizzard_rank,
        rankLabel: rankMeta?.label ?? `Rank ${m.blizzard_rank}`,
        isEligible: Boolean(rankMeta?.isEligible),
        syncedAt: m.synced_at,
      };
    },
  );

  return {
    integration: settings.integration,
    ranks: settings.ranks,
    members,
  };
}

export async function loadOfficerNotifications(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
  limit = 15,
): Promise<OfficerNotificationItem[]> {
  const { data } = await supabase
    .from("guild_notifications")
    .select("id, category, title, body, raid_id, entity_id, created_at")
    .eq("guild_id", guildId)
    .is("dismissed_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);

  return (data ?? []).map((n) => ({
    id: n.id,
    category: n.category,
    title: n.title,
    body: n.body,
    raidId: n.raid_id,
    entityId: n.entity_id,
    createdAt: n.created_at,
  }));
}
