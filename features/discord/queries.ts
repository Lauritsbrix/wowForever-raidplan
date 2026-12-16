import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_REMINDER_TEMPLATES,
  type ReminderTemplateType,
} from "@/lib/discord/templates";

export interface DiscordIntegrationRecord {
  id: string;
  discordServerId: string;
  discordServerName: string | null;
  channelId: string;
  channelName: string | null;
  mentionRoleId: string | null;
  mentionRoleName: string | null;
}

export interface GuildDiscordSettingsData {
  integration: DiscordIntegrationRecord | null;
  templates: Record<ReminderTemplateType, string>;
}

export interface RaidDiscordMessageMeta {
  announcementChannelId: string | null;
  announcementMessageId: string | null;
  rosterChannelId: string | null;
  rosterMessageId: string | null;
}

export async function loadGuildDiscordSettings(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
): Promise<GuildDiscordSettingsData> {
  const [intRes, tplRes] = await Promise.all([
    supabase
      .from("discord_integrations")
      .select(
        "id, discord_server_id, discord_server_name, channel_id, channel_name, mention_role_id, mention_role_name",
      )
      .eq("guild_id", guildId)
      .maybeSingle(),
    supabase
      .from("guild_reminder_templates")
      .select("template_type, body_template")
      .eq("guild_id", guildId),
  ]);

  const templates: Record<ReminderTemplateType, string> = {
    signup_reminder: DEFAULT_REMINDER_TEMPLATES.signup_reminder,
    raid_reminder: DEFAULT_REMINDER_TEMPLATES.raid_reminder,
  };

  for (const row of tplRes.data ?? []) {
    if (
      row.template_type === "signup_reminder" ||
      row.template_type === "raid_reminder"
    ) {
      templates[row.template_type as ReminderTemplateType] = row.body_template;
    }
  }

  const integration: DiscordIntegrationRecord | null = intRes.data
    ? {
        id: intRes.data.id,
        discordServerId: intRes.data.discord_server_id,
        discordServerName: intRes.data.discord_server_name,
        channelId: intRes.data.channel_id,
        channelName: intRes.data.channel_name,
        mentionRoleId: intRes.data.mention_role_id,
        mentionRoleName: intRes.data.mention_role_name,
      }
    : null;

  return { integration, templates };
}

export async function loadRaidDiscordMessageMeta(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
  raidId: string,
): Promise<RaidDiscordMessageMeta> {
  const { data } = await supabase
    .from("raids")
    .select(
      "discord_announcement_channel_id, discord_announcement_message_id, discord_roster_channel_id, discord_roster_message_id",
    )
    .eq("guild_id", guildId)
    .eq("id", raidId)
    .maybeSingle();

  return {
    announcementChannelId: data?.discord_announcement_channel_id ?? null,
    announcementMessageId: data?.discord_announcement_message_id ?? null,
    rosterChannelId: data?.discord_roster_channel_id ?? null,
    rosterMessageId: data?.discord_roster_message_id ?? null,
  };
}
