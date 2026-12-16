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
import { RaidWorkspace } from "@/features/raids/raid-workspace";
import { canManageConsumesAndReminders } from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";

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

  return (
    <div className="space-y-6">
      <RaidWorkspace
        guildId={guild.id}
        guildSlug={guild.slug}
        guildTimezone={guild.timezone}
        currentUserId={user.id}
        currentUserRole={role}
        workspace={workspace}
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
