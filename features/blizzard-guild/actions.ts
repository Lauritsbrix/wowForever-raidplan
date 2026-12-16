"use server";

import { revalidatePath } from "next/cache";
import { loadBlizzardGuildSettings } from "@/features/blizzard-guild/queries";
import {
  dismissNotificationSchema,
  linkBlizzardGuildSchema,
  saveBlizzardRanksSchema,
  triggerGuildSyncSchema,
} from "@/features/blizzard-guild/schemas";
import type { ActionResult } from "@/features/guilds/actions";
import {
  computeGuildSyncDiff,
  type StoredGuildCharacterForSync,
  type UpcomingRaidImpactRef,
} from "@/lib/armory/guild-sync-diff";
import { defaultArmoryProvider, type ArmoryRegion } from "@/lib/armory/provider";
import { canManageGuildSettings, type GuildRole } from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { requireAuthenticatedUser } from "@/lib/auth/session";

async function getMembership(
  supabase: Awaited<ReturnType<typeof requireAuthenticatedUser>>["supabase"],
  guildId: string,
  userId: string,
): Promise<{ role: GuildRole; slug: string } | null> {
  const { data } = await supabase
    .from("guild_members")
    .select("role, guilds!inner(slug)")
    .eq("guild_id", guildId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;
  const rel = data.guilds as unknown as { slug: string } | { slug: string }[];
  const slug = Array.isArray(rel) ? rel[0]?.slug : rel?.slug;
  if (!slug) return null;
  return { role: data.role as GuildRole, slug };
}

export interface GuildSyncPreviewData {
  guildName: string;
  totalMembers: number;
  eligibleMembers: number;
  excludedMembers: number;
  rankCounts: Record<number, number>;
  disqualifiedCharacters: {
    characterId: string;
    name: string;
    surname: string;
    className: string;
    previousRank: number | null;
    newRank: number | null;
    reason: "lost_rank" | "left_guild";
  }[];
  affectedRaids: UpcomingRaidImpactRef[];
  requiresConfirmation: boolean;
}

export async function linkBlizzardGuildAction(
  input: unknown,
): Promise<
  ActionResult<{
    guildName: string;
    memberCount: number;
    rankCounts: Record<number, number>;
    requiresLinkChangeConfirm?: boolean;
  }>
> {
  const parsed = linkBlizzardGuildSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid Blizzard guild input.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return {
      ok: false,
      error: "Only guild Officers, Admins, or the Owner can link a Blizzard guild.",
    };
  }

  const rate = checkRateLimit(`blizzard:link:${parsed.data.guildId}`, 8, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Please wait ${rate.retryAfterSeconds}s before validating another Blizzard guild.`,
    };
  }

  const snapshot = await defaultArmoryProvider.fetchVerifiedGuildSnapshot({
    region: parsed.data.region,
    guildSlug: parsed.data.guildSlug,
  });

  if (!snapshot.ok) {
    return { ok: false, error: snapshot.message };
  }

  const { error } = await supabase.rpc("upsert_blizzard_guild_integration", {
    p_guild_id: parsed.data.guildId,
    p_region: snapshot.data.guild.region,
    p_blizzard_guild_id: snapshot.data.guild.externalId,
    p_guild_slug: snapshot.data.guild.slug,
    p_guild_name: snapshot.data.guild.name,
    p_faction: snapshot.data.guild.faction,
    p_reported_member_count:
      snapshot.data.guild.reportedMemberCount ?? snapshot.data.members.length,
    p_confirm_link_change: parsed.data.confirmLinkChange,
  });

  if (error) {
    if (error.message.includes("LINK_CHANGE_CONFIRMATION_REQUIRED")) {
      return {
        ok: true,
        data: {
          guildName: snapshot.data.guild.name,
          memberCount: snapshot.data.members.length,
          rankCounts: snapshot.data.rankCounts,
          requiresLinkChangeConfirm: true,
        },
      };
    }
    if (error.code === "23505") {
      return {
        ok: false,
        error:
          "That Blizzard guild is already linked to another active guild in this application.",
      };
    }
    return { ok: false, error: error.message };
  }

  // Perform initial safe roster sync to populate ranks & searchable roster cache
  // (No upcoming raid confirmation needed on initial link unless existing approved characters are disqualified)
  await supabase.rpc("commit_blizzard_guild_sync", {
    p_guild_id: parsed.data.guildId,
    p_region: snapshot.data.guild.region,
    p_blizzard_guild_id: snapshot.data.guild.externalId,
    p_guild_slug: snapshot.data.guild.slug,
    p_guild_name: snapshot.data.guild.name,
    p_faction: snapshot.data.guild.faction,
    p_reported_member_count:
      snapshot.data.guild.reportedMemberCount ?? snapshot.data.members.length,
    p_members_json: snapshot.data.members,
    p_confirm_raid_impact: false,
  });

  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath(`/g/${membership.slug}/characters`);
  return {
    ok: true,
    data: {
      guildName: snapshot.data.guild.name,
      memberCount: snapshot.data.members.length,
      rankCounts: snapshot.data.rankCounts,
    },
  };
}

export async function saveBlizzardRanksAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = saveBlizzardRanksSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid rank settings.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const { error } = await supabase.rpc("save_blizzard_guild_ranks", {
    p_guild_id: parsed.data.guildId,
    p_ranks_json: parsed.data.ranks,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath(`/g/${membership.slug}/characters`);
  return { ok: true };
}

export async function syncBlizzardGuildAction(
  input: unknown,
): Promise<
  ActionResult<
    | { applied: true; summary: Record<string, number> }
    | { applied: false; preview: GuildSyncPreviewData }
  >
> {
  const parsed = triggerGuildSyncSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid guild sync request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return {
      ok: false,
      error: "Only guild Officers, Admins, or the Owner can synchronize the guild.",
    };
  }

  const rate = checkRateLimit(`blizzard:sync:${parsed.data.guildId}`, 6, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Sync rate limit reached. Please wait ${rate.retryAfterSeconds}s.`,
    };
  }

  const settings = await loadBlizzardGuildSettings(supabase, parsed.data.guildId);
  if (!settings.integration) {
    return {
      ok: false,
      error: "Link a Blizzard WoW Forever guild in Settings before running Sync Guild.",
    };
  }

  const snapshot = await defaultArmoryProvider.fetchVerifiedGuildSnapshot({
    region: settings.integration.region as ArmoryRegion,
    guildSlug: settings.integration.guildSlug,
  });

  if (!snapshot.ok) {
    await supabase.rpc("record_blizzard_guild_sync_failure", {
      p_guild_id: parsed.data.guildId,
      p_error_message: snapshot.message,
    });
    revalidatePath(`/g/${membership.slug}`);
    revalidatePath(`/g/${membership.slug}/settings`);
    return {
      ok: false,
      error: `${snapshot.message} Previous valid snapshot was preserved.`,
    };
  }

  // Compute live diff & upcoming raid impact before applying
  const eligibleRanks = new Set(
    settings.ranks.filter((r) => r.isEligible).map((r) => r.rankIndex),
  );

  const [approvedCharsRes, upcomingRaidsRes] = await Promise.all([
    supabase
      .from("characters")
      .select(
        "id, external_id, character_slug, name, surname, level, class_name, blizzard_rank, user_id",
      )
      .eq("guild_id", parsed.data.guildId)
      .eq("claim_status", "approved"),
    supabase
      .from("raids")
      .select("id, name, start_at")
      .eq("guild_id", parsed.data.guildId)
      .neq("status", "cancelled")
      .gt("start_at", new Date().toISOString()),
  ]);

  const approvedChars: StoredGuildCharacterForSync[] = (
    approvedCharsRes.data ?? []
  ).map((c) => ({
    id: c.id,
    externalId: c.external_id,
    characterSlug: c.character_slug,
    name: c.name,
    surname: c.surname,
    level: c.level,
    className: c.class_name,
    blizzardRank: c.blizzard_rank,
    isRankEligible: true,
    inBlizzardGuild: true,
    ownerUserId: c.user_id,
  }));

  const upcomingRaids = upcomingRaidsRes.data ?? [];
  const upcomingRaidIds = upcomingRaids.map((r) => r.id);
  const raidNameById = new Map(upcomingRaids.map((r) => [r.id, r.name]));

  const upcomingImpacts: UpcomingRaidImpactRef[] = [];
  if (upcomingRaidIds.length > 0 && approvedChars.length > 0) {
    const approvedIds = approvedChars.map((c) => c.id);
    const [signupsRes, versionsRes] = await Promise.all([
      supabase
        .from("raid_signups")
        .select("raid_id, character_id")
        .eq("guild_id", parsed.data.guildId)
        .in("raid_id", upcomingRaidIds)
        .in("character_id", approvedIds),
      supabase
        .from("raid_roster_versions")
        .select("id, raid_id")
        .eq("guild_id", parsed.data.guildId)
        .in("raid_id", upcomingRaidIds),
    ]);

    const versionIds = (versionsRes.data ?? []).map((v) => v.id);
    const raidByVersionId = new Map(
      (versionsRes.data ?? []).map((v) => [v.id, v.raid_id]),
    );
    const slotsRes =
      versionIds.length > 0
        ? await supabase
            .from("raid_slots")
            .select("version_id, character_id")
            .eq("guild_id", parsed.data.guildId)
            .in("version_id", versionIds)
            .in("character_id", approvedIds)
        : { data: [] };

    const impactMap = new Map<string, UpcomingRaidImpactRef>();
    for (const s of signupsRes.data ?? []) {
      const key = `${s.character_id}:${s.raid_id}`;
      impactMap.set(key, {
        characterId: s.character_id,
        raidId: s.raid_id,
        raidName: raidNameById.get(s.raid_id) ?? "Upcoming Raid",
        hasSignup: true,
        hasApprovedSlot: false,
        hasPendingReservation: false,
      });
    }
    for (const sl of slotsRes.data ?? []) {
      if (!sl.character_id) continue;
      const raidId = raidByVersionId.get(sl.version_id);
      if (!raidId) continue;
      const key = `${sl.character_id}:${raidId}`;
      const existing = impactMap.get(key);
      if (existing) {
        existing.hasApprovedSlot = true;
      } else {
        impactMap.set(key, {
          characterId: sl.character_id,
          raidId,
          raidName: raidNameById.get(raidId) ?? "Upcoming Raid",
          hasSignup: false,
          hasApprovedSlot: true,
          hasPendingReservation: false,
        });
      }
    }
    upcomingImpacts.push(...impactMap.values());
  }

  const diff = computeGuildSyncDiff({
    liveMembers: snapshot.data.members,
    storedCharacters: approvedChars,
    eligibleRanks,
    upcomingImpacts,
  });

  if (diff.requiresConfirmation && !parsed.data.confirmRaidImpact) {
    const eligibleMembers = snapshot.data.members.filter((m) =>
      eligibleRanks.has(m.rank),
    ).length;

    return {
      ok: true,
      data: {
        applied: false,
        preview: {
          guildName: snapshot.data.guild.name,
          totalMembers: snapshot.data.members.length,
          eligibleMembers,
          excludedMembers: snapshot.data.members.length - eligibleMembers,
          rankCounts: snapshot.data.rankCounts,
          disqualifiedCharacters: [
            ...diff.lostEligibility.map((e) => ({
              characterId: e.characterId!,
              name: e.name,
              surname: e.surname,
              className: e.className,
              previousRank: e.previousRank,
              newRank: e.newRank,
              reason: "lost_rank" as const,
            })),
            ...diff.leftGuild.map((e) => ({
              characterId: e.characterId!,
              name: e.name,
              surname: e.surname,
              className: e.className,
              previousRank: e.previousRank,
              newRank: null,
              reason: "left_guild" as const,
            })),
          ],
          affectedRaids: diff.affectedUpcomingRaids,
          requiresConfirmation: true,
        },
      },
    };
  }

  const { data, error } = await supabase.rpc("commit_blizzard_guild_sync", {
    p_guild_id: parsed.data.guildId,
    p_region: snapshot.data.guild.region,
    p_blizzard_guild_id: snapshot.data.guild.externalId,
    p_guild_slug: snapshot.data.guild.slug,
    p_guild_name: snapshot.data.guild.name,
    p_faction: snapshot.data.guild.faction,
    p_reported_member_count:
      snapshot.data.guild.reportedMemberCount ?? snapshot.data.members.length,
    p_members_json: snapshot.data.members,
    p_confirm_raid_impact: parsed.data.confirmRaidImpact,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath(`/g/${membership.slug}/characters`);
  revalidatePath(`/g/${membership.slug}/raids`);
  return {
    ok: true,
    data: {
      applied: true,
      summary: (data ?? {}) as Record<string, number>,
    },
  };
}

export async function dismissGuildNotificationAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = dismissNotificationSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid notification request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const { error } = await supabase.rpc("dismiss_guild_notification", {
    p_guild_id: parsed.data.guildId,
    p_notification_id: parsed.data.notificationId,
  });
  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}`);
  return { ok: true };
}
