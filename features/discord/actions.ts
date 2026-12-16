"use server";

import { revalidatePath } from "next/cache";
import {
  inspectDiscordServerSchema,
  linkDiscordServerSchema,
  postRaidDiscordSchema,
  saveReminderTemplateSchema,
  sendRaidReminderSchema,
  sendSignupReminderSchema,
} from "@/features/discord/schemas";
import {
  loadGuildDiscordSettings,
  loadRaidDiscordMessageMeta,
} from "@/features/discord/queries";
import type { ActionResult } from "@/features/guilds/actions";
import { loadRaidWorkspaceData } from "@/features/raids/queries";
import {
  canManageConsumesAndReminders,
  canManageGuildSettings,
  type GuildRole,
} from "@/lib/auth/permissions";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  postDiscordChannelMessage,
  postOrUpdateDiscordRosterMessage,
  sendBulkSignupReminderDms,
  sendRaidChannelReminder,
  verifyDiscordServerAndPermissions,
  type BulkDmDeliveryReport,
  type VerifiedDiscordServerInfo,
} from "@/lib/discord/rest";
import {
  formatDiscordAnnouncementPayload,
  formatDiscordRosterPayload,
  renderReminderTemplate,
} from "@/lib/discord/templates";
import { getAppUrl } from "@/lib/supabase/env";
import { getRaidCatalogEntry } from "@/lib/wow/raid-catalog";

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

export async function inspectDiscordServerAction(
  input: unknown,
): Promise<ActionResult<VerifiedDiscordServerInfo>> {
  const parsed = inspectDiscordServerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid Discord Server ID.",
    };
  }

  const { supabase, user, profile } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return {
      ok: false,
      error: "Only guild Officers, Admins, or the Owner can link Discord.",
    };
  }

  const verified = await verifyDiscordServerAndPermissions({
    discordServerId: parsed.data.discordServerId,
    actorDiscordUserId: profile.discord_user_id,
  });

  if (!verified.ok) {
    return { ok: false, error: verified.message };
  }

  return { ok: true, data: verified.data };
}

export async function saveDiscordIntegrationAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = linkDiscordServerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid Discord configuration.",
    };
  }

  const { supabase, user, profile } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return {
      ok: false,
      error: "Only guild Officers, Admins, or the Owner can link Discord.",
    };
  }

  // Always re-verify Discord server permissions & channel/role membership server-side
  const verified = await verifyDiscordServerAndPermissions({
    discordServerId: parsed.data.discordServerId,
    actorDiscordUserId: profile.discord_user_id,
  });

  if (!verified.ok) {
    return { ok: false, error: verified.message };
  }

  const channel = verified.data.channels.find(
    (c) => c.id === parsed.data.channelId,
  );
  if (!channel) {
    return {
      ok: false,
      error: "Selected channel does not exist on that Discord server.",
    };
  }

  const roleId = parsed.data.mentionRoleId?.trim() || null;
  let roleName: string | null = null;
  if (roleId) {
    const role = verified.data.roles.find((r) => r.id === roleId);
    if (!role) {
      return {
        ok: false,
        error: "Selected role does not exist on that Discord server.",
      };
    }
    roleName = role.name;
  }

  const { error } = await supabase.rpc("upsert_discord_integration", {
    p_guild_id: parsed.data.guildId,
    p_discord_server_id: verified.data.serverId,
    p_discord_server_name: verified.data.serverName,
    p_channel_id: channel.id,
    p_channel_name: channel.name,
    p_mention_role_id: roleId,
    p_mention_role_name: roleName,
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error:
          "That Discord server is already linked to another guild (strict 1:1 mapping).",
      };
    }
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  return { ok: true };
}

export async function unlinkDiscordIntegrationAction(
  guildId: string,
): Promise<ActionResult> {
  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, guildId, user.id);
  if (!membership || !canManageGuildSettings(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const { error } = await supabase.rpc("unlink_discord_integration", {
    p_guild_id: guildId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  return { ok: true };
}

export async function saveReminderTemplateAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = saveReminderTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid reminder template.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const { error } = await supabase.rpc("upsert_guild_reminder_template", {
    p_guild_id: parsed.data.guildId,
    p_template_type: parsed.data.templateType,
    p_body_template: parsed.data.bodyTemplate,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  return { ok: true };
}

export async function postRaidAnnouncementAction(
  input: unknown,
): Promise<ActionResult<{ messageId: string }>> {
  const parsed = postRaidDiscordSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const [discordSettings, workspace] = await Promise.all([
    loadGuildDiscordSettings(supabase, parsed.data.guildId),
    loadRaidWorkspaceData(
      supabase,
      parsed.data.guildId,
      parsed.data.raidId,
      user.id,
      membership.role,
    ),
  ]);

  if (!discordSettings.integration) {
    return {
      ok: false,
      error: "Connect a Discord server and raid channel in Settings first.",
    };
  }
  if (!workspace) {
    return { ok: false, error: "Raid not found." };
  }

  const catalog = getRaidCatalogEntry(workspace.raid.raidTypeId);
  const raidLink = `${getAppUrl()}/g/${membership.slug}/raids/${workspace.raid.id}`;
  const payload = formatDiscordAnnouncementPayload({
    raidId: workspace.raid.id,
    raidName: workspace.raid.name,
    catalogName: catalog?.name ?? workspace.raid.raidTypeId,
    raidSize: workspace.raid.size,
    startAtIso: workspace.raid.startAt,
    signupDeadlineIso: workspace.raid.signupDeadline,
    raidLink,
    description: workspace.raid.description,
  });

  const posted = await postDiscordChannelMessage({
    channelId: discordSettings.integration.channelId,
    payload,
  });

  if (!posted.ok) {
    return { ok: false, error: posted.message };
  }

  await supabase.rpc("save_raid_discord_message", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_kind: "announcement",
    p_channel_id: discordSettings.integration.channelId,
    p_message_id: posted.data.id,
  });

  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return { ok: true, data: { messageId: posted.data.id } };
}

export async function publishRosterToDiscordAction(
  input: unknown,
): Promise<ActionResult<{ messageId: string; updatedExisting: boolean }>> {
  const parsed = postRaidDiscordSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const [discordSettings, workspace, messageMeta] = await Promise.all([
    loadGuildDiscordSettings(supabase, parsed.data.guildId),
    loadRaidWorkspaceData(
      supabase,
      parsed.data.guildId,
      parsed.data.raidId,
      user.id,
      membership.role,
    ),
    loadRaidDiscordMessageMeta(supabase, parsed.data.guildId, parsed.data.raidId),
  ]);

  if (!discordSettings.integration) {
    return {
      ok: false,
      error: "Connect a Discord server and raid channel in Settings first.",
    };
  }
  if (!workspace || !workspace.publishedVersion) {
    return {
      ok: false,
      error: "Publish the raid roster on the website before posting it to Discord.",
    };
  }

  const catalog = getRaidCatalogEntry(workspace.raid.raidTypeId);
  const raidLink = `${getAppUrl()}/g/${membership.slug}/raids/${workspace.raid.id}`;
  const payload = formatDiscordRosterPayload({
    raidName: workspace.raid.name,
    catalogName: catalog?.name ?? workspace.raid.raidTypeId,
    raidSize: workspace.raid.size,
    publishedRevision: workspace.publishedVersion.revision,
    startAtIso: workspace.raid.startAt,
    raidLink,
    slots: workspace.publishedVersion.slots,
  });

  // Decision 9B: Update existing roster message if already posted
  const posted = await postOrUpdateDiscordRosterMessage({
    channelId: discordSettings.integration.channelId,
    existingChannelId: messageMeta.rosterChannelId,
    existingMessageId: messageMeta.rosterMessageId,
    payload,
  });

  if (!posted.ok) {
    return { ok: false, error: posted.message };
  }

  await supabase.rpc("save_raid_discord_message", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_kind: "roster",
    p_channel_id: discordSettings.integration.channelId,
    p_message_id: posted.data.id,
  });

  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return {
    ok: true,
    data: {
      messageId: posted.data.id,
      updatedExisting: posted.data.updatedExisting,
    },
  };
}

export async function sendWebsiteSignupReminderAction(
  input: unknown,
): Promise<ActionResult<BulkDmDeliveryReport>> {
  const parsed = sendSignupReminderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid reminder message.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const [workspace, recipientsRes] = await Promise.all([
    loadRaidWorkspaceData(
      supabase,
      parsed.data.guildId,
      parsed.data.raidId,
      user.id,
      membership.role,
    ),
    supabase.rpc("get_non_responding_approved_members", {
      p_guild_id: parsed.data.guildId,
      p_raid_id: parsed.data.raidId,
    }),
  ]);

  if (!workspace) {
    return { ok: false, error: "Raid not found." };
  }
  if (recipientsRes.error) {
    return { ok: false, error: recipientsRes.error.message };
  }

  const recipients = (
    (recipientsRes.data ?? []) as {
      discord_user_id: string;
      display_name: string;
    }[]
  ).map((r) => ({
    discordUserId: r.discord_user_id,
    displayName: r.display_name,
  }));

  const raidLink = `${getAppUrl()}/g/${membership.slug}/raids/${workspace.raid.id}`;
  const rendered = renderReminderTemplate(parsed.data.message, {
    raidName: workspace.raid.name,
    startAtIso: workspace.raid.startAt,
    raidLink,
  });

  const report = await sendBulkSignupReminderDms({
    message: rendered,
    recipients,
  });

  return { ok: true, data: report };
}

export async function sendWebsiteRaidReminderAction(
  input: unknown,
): Promise<ActionResult<{ messageId: string }>> {
  const parsed = sendRaidReminderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid reminder message.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const [discordSettings, workspace] = await Promise.all([
    loadGuildDiscordSettings(supabase, parsed.data.guildId),
    loadRaidWorkspaceData(
      supabase,
      parsed.data.guildId,
      parsed.data.raidId,
      user.id,
      membership.role,
    ),
  ]);

  if (!discordSettings.integration) {
    return {
      ok: false,
      error: "Connect a Discord server and raid channel in Settings first.",
    };
  }
  if (!workspace) {
    return { ok: false, error: "Raid not found." };
  }

  const raidLink = `${getAppUrl()}/g/${membership.slug}/raids/${workspace.raid.id}`;
  const rendered = renderReminderTemplate(parsed.data.message, {
    raidName: workspace.raid.name,
    startAtIso: workspace.raid.startAt,
    raidLink,
  });

  const sent = await sendRaidChannelReminder({
    channelId: discordSettings.integration.channelId,
    rawMessage: rendered,
    mentionRole: parsed.data.mentionRole,
    configuredRoleId: discordSettings.integration.mentionRoleId,
  });

  if (!sent.ok) {
    return { ok: false, error: sent.message };
  }

  return { ok: true, data: { messageId: sent.data.id } };
}
