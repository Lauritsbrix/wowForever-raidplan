import { notFound } from "next/navigation";
import {
  loadGuildConsumeTemplates,
  loadRaidConsumeData,
} from "@/features/consumes/queries";
import { RaidConsumesPanel } from "@/features/consumes/raid-consumes-panel";
import {
  loadGuildDiscordSettings,
  loadRaidDiscordMessageMeta,
} from "@/features/discord/queries";
import { RaidDiscordPanel } from "@/features/discord/raid-discord-panel";
import { loadRaidWorkspaceData } from "@/features/raids/queries";
import {
  RaidWorkspace,
  type ConsumeReadinessOverview,
} from "@/features/raids/raid-workspace";
import { canManageConsumesAndReminders } from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";
import {
  computeReadinessIndicator,
  resolvePersonalConsumes,
} from "@/lib/consumes/engine";
import { resolveEffectiveSpecRole } from "@/lib/wow/spec-roles";

export const metadata = {
  title: "Raid Workspace",
};

export default async function GuildRaidDetailPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);
  const isStaff = canManageConsumesAndReminders(role);

  const workspace = await loadRaidWorkspaceData(
    supabase,
    guild.id,
    id,
    user.id,
    role,
  );

  if (!workspace) {
    notFound();
  }

  const [consumeData, consumeTemplatesRes, discordSettings, messageMeta] =
    await Promise.all([
      loadRaidConsumeData(supabase, guild.id, id),
      isStaff
        ? loadGuildConsumeTemplates(supabase, guild.id)
        : Promise.resolve({ templates: [], loadError: null }),
      isStaff
        ? loadGuildDiscordSettings(supabase, guild.id)
        : Promise.resolve(null),
      isStaff
        ? loadRaidDiscordMessageMeta(supabase, guild.id, id)
        : Promise.resolve(null),
    ]);

  const activeSlots =
    workspace.publishedVersion?.slots ??
    workspace.draftVersion?.slots ??
    [];

  // Compute informational consume readiness overview for the top Raid Overview strip
  const consumeOverview: ConsumeReadinessOverview = (() => {
    let readyCount = 0;
    let partialCount = 0;
    let uncheckedCount = 0;
    if (consumeData.rules.length > 0) {
      const seenUsers = new Set<string>();
      for (const s of activeSlots) {
        if (!s.userId || !s.className) continue;
        seenUsers.add(s.userId);
        const roleResolved =
          s.assignedRole ??
          resolveEffectiveSpecRole({
            className: s.className,
            specName: s.assignedSpec ?? s.mainSpec,
          });
        const items = resolvePersonalConsumes(consumeData.rules, {
          className: s.className,
          assignedRole: roleResolved,
        });
        const r = computeReadinessIndicator(
          items,
          new Set(consumeData.checksByUser[s.userId] ?? []),
        );
        if (r.status === "green") readyCount += 1;
        else if (r.status === "yellow") partialCount += 1;
        else if (r.status === "red") uncheckedCount += 1;
      }
      for (const su of workspace.signups) {
        if (su.signupStatus === "declined" || seenUsers.has(su.userId)) continue;
        const roleResolved = resolveEffectiveSpecRole({
          confirmedRole: su.confirmedMainRole,
          className: su.className,
          specName: su.mainSpec,
        });
        const items = resolvePersonalConsumes(consumeData.rules, {
          className: su.className,
          assignedRole: roleResolved,
        });
        const r = computeReadinessIndicator(
          items,
          new Set(consumeData.checksByUser[su.userId] ?? []),
        );
        if (r.status === "green") readyCount += 1;
        else if (r.status === "yellow") partialCount += 1;
        else if (r.status === "red") uncheckedCount += 1;
      }
    }
    return {
      readyCount,
      partialCount,
      uncheckedCount,
      ruleCount: consumeData.rules.length,
    };
  })();

  return (
    <div className="space-y-6">
      <RaidWorkspace
        guildId={guild.id}
        guildSlug={guild.slug}
        guildTimezone={guild.timezone}
        currentUserId={user.id}
        currentUserRole={role}
        workspace={workspace}
        consumeOverview={consumeOverview}
      />

      {isStaff && discordSettings && messageMeta ? (
        <RaidDiscordPanel
          guildId={guild.id}
          guildSlug={guild.slug}
          raidId={workspace.raid.id}
          raidName={workspace.raid.name}
          isPublished={Boolean(workspace.publishedVersion)}
          isCancelled={workspace.raid.status === "cancelled"}
          discordSettings={discordSettings}
          messageMeta={messageMeta}
        />
      ) : null}

      <RaidConsumesPanel
        guildId={guild.id}
        raidId={workspace.raid.id}
        currentUserId={user.id}
        isStaff={isStaff}
        isPublished={Boolean(workspace.publishedVersion)}
        rules={consumeData.rules}
        checksByUser={consumeData.checksByUser}
        templates={consumeTemplatesRes.templates}
        activeSlots={activeSlots}
        signups={workspace.signups}
      />
    </div>
  );
}
