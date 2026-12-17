import { BlizzardGuildSettingsCard } from "@/features/blizzard-guild/blizzard-guild-settings-card";
import { loadBlizzardGuildSettings } from "@/features/blizzard-guild/queries";
import { ConsumeTemplatesCard } from "@/features/consumes/consume-templates-card";
import { loadGuildConsumeTemplates } from "@/features/consumes/queries";
import { DiscordSettingsCard } from "@/features/discord/discord-settings-card";
import { loadGuildDiscordSettings } from "@/features/discord/queries";
import {
  SettingsWorkspace,
  type AuditItem,
  type TransferCandidate,
} from "@/features/guilds/settings-workspace";
import { isBlizzardArmoryConfigured } from "@/lib/armory/provider";
import {
  canManageConsumesAndReminders,
  canTransferOwnership,
  canViewAuditLog,
  type GuildRole,
} from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";
import { buildDiscordBotInstallUrl } from "@/lib/discord/permissions";
import {
  getDiscordApplicationId,
  isDiscordBotConfigured,
} from "@/lib/discord/rest";

export const metadata = {
  title: "Settings",
};

interface MemberCandidateRow {
  user_id: string;
  role: GuildRole;
  profiles: { display_name: string } | { display_name: string }[] | null;
}

interface AuditQueryRow {
  id: string;
  action: string;
  entity_type: string;
  created_at: string;
  profiles: { display_name: string } | { display_name: string }[] | null;
}

export default async function GuildSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);

  let transferCandidates: TransferCandidate[] = [];
  if (canTransferOwnership(role)) {
    const { data: rawCandidates } = await supabase
      .from("guild_members")
      .select("user_id, role, profiles!inner(display_name)")
      .eq("guild_id", guild.id)
      .neq("user_id", user.id);

    transferCandidates = (
      (rawCandidates ?? []) as unknown as MemberCandidateRow[]
    ).map((row) => {
      const profile = Array.isArray(row.profiles)
        ? row.profiles[0]
        : row.profiles;
      return {
        userId: row.user_id,
        role: row.role,
        displayName: profile?.display_name ?? "Member",
      };
    });
  }

  let auditLogs: AuditItem[] = [];
  if (canViewAuditLog(role)) {
    const { data: rawAudit } = await supabase
      .from("audit_log")
      .select("id, action, entity_type, created_at, profiles(display_name)")
      .eq("guild_id", guild.id)
      .order("created_at", { ascending: false })
      .limit(20);

    auditLogs = ((rawAudit ?? []) as unknown as AuditQueryRow[]).map((row) => {
      const profile = Array.isArray(row.profiles)
        ? row.profiles[0]
        : row.profiles;
      return {
        id: row.id,
        action: row.action,
        entityType: row.entity_type,
        createdAt: row.created_at,
        actorName: profile?.display_name ?? "Former member",
      };
    });
  }

  const isStaff = canManageConsumesAndReminders(role);
  const [discordSettings, consumeTemplatesRes, blizzardSettings] = isStaff
    ? await Promise.all([
        loadGuildDiscordSettings(supabase, guild.id),
        loadGuildConsumeTemplates(supabase, guild.id),
        loadBlizzardGuildSettings(supabase, guild.id),
      ])
    : [null, null, null];

  const appId = getDiscordApplicationId();
  const botInstallUrl = appId ? buildDiscordBotInstallUrl(appId) : null;

  return (
    <div className="space-y-6">
      <SettingsWorkspace
        guild={guild}
        currentUserRole={role}
        transferCandidates={transferCandidates}
        auditLogs={auditLogs}
      />

      {isStaff && blizzardSettings ? (
        <BlizzardGuildSettingsCard
          guildId={guild.id}
          defaultRegion={guild.region}
          armoryConfigured={isBlizzardArmoryConfigured()}
          canChangeExistingLink={role === "owner" || role === "admin"}
          settings={blizzardSettings}
        />
      ) : null}

      {isStaff && discordSettings ? (
        <DiscordSettingsCard
          guildId={guild.id}
          botInstallUrl={botInstallUrl}
          botConfigured={isDiscordBotConfigured()}
          settings={discordSettings}
        />
      ) : null}

      {isStaff && consumeTemplatesRes ? (
        <ConsumeTemplatesCard
          guildId={guild.id}
          guildSlug={guild.slug}
          templates={consumeTemplatesRes.templates}
        />
      ) : null}
    </div>
  );
}
