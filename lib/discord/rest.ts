import {
  buildAllowedMentions,
  hasDiscordServerManagePermission,
  sanitizeReminderMessage,
} from "@/lib/discord/permissions";

const DISCORD_API_BASE = "https://discord.com/api/v10";

export interface DiscordChannelOption {
  id: string;
  name: string;
}

export interface DiscordRoleOption {
  id: string;
  name: string;
}

export interface VerifiedDiscordServerInfo {
  serverId: string;
  serverName: string;
  channels: DiscordChannelOption[];
  roles: DiscordRoleOption[];
}

export type DiscordRestResult<T> =
  | { ok: true; data: T }
  | { ok: false; status?: number; code?: number; message: string };

export function isDiscordBotConfigured(): boolean {
  return Boolean(
    process.env.DISCORD_BOT_TOKEN?.trim() &&
      process.env.DISCORD_APPLICATION_ID?.trim(),
  );
}

export function getDiscordApplicationId(): string | null {
  return process.env.DISCORD_APPLICATION_ID?.trim() || null;
}

function getBotToken(override?: string): string | null {
  return (override ?? process.env.DISCORD_BOT_TOKEN)?.trim() || null;
}

async function discordRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH";
    body?: unknown;
    botToken?: string;
    fetchImpl?: typeof fetch;
    retryOn429?: boolean;
  } = {},
): Promise<DiscordRestResult<T>> {
  const token = getBotToken(options.botToken);
  if (!token) {
    return {
      ok: false,
      message: "DISCORD_BOT_TOKEN is not configured on the server.",
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const maxAttempts = options.retryOn429 === false ? 1 : 2;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const response = await fetchImpl(`${DISCORD_API_BASE}${path}`, {
        method: options.method ?? "GET",
        headers: {
          Authorization: `Bot ${token}`,
          "Content-Type": "application/json",
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: "no-store",
      });

      if (response.status === 429 && attempt + 1 < maxAttempts) {
        const rateJson = (await response.json().catch(() => ({}))) as {
          retry_after?: number;
        };
        const waitMs = Math.min(
          Math.max(Math.ceil((rateJson.retry_after ?? 1) * 1000), 250),
          2500,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          code?: number;
          message?: string;
        };
        return {
          ok: false,
          status: response.status,
          code: errBody.code,
          message:
            errBody.message ?? `Discord API error (HTTP ${response.status}).`,
        };
      }

      const data = (await response.json()) as T;
      return { ok: true, data };
    } catch {
      return {
        ok: false,
        message: "Network error communicating with Discord REST API.",
      };
    }
  }

  return { ok: false, message: "Discord rate limit exceeded." };
}

/**
 * Decision 1A: Verifies bot membership on the target Discord server AND verifies
 * that the logged-in user (by immutable discord_user_id) holds Manage Server / Admin / Owner permissions.
 */
export async function verifyDiscordServerAndPermissions(input: {
  discordServerId: string;
  actorDiscordUserId: string;
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<DiscordRestResult<VerifiedDiscordServerInfo>> {
  const guildRes = await discordRequest<{
    id: string;
    name: string;
    owner_id: string;
  }>(`/guilds/${encodeURIComponent(input.discordServerId)}`, {
    botToken: input.botToken,
    fetchImpl: input.fetchImpl,
  });

  if (!guildRes.ok) {
    return {
      ok: false,
      status: guildRes.status,
      message:
        guildRes.status === 403 || guildRes.status === 404
          ? "Bot is not installed on that Discord server (or the Server ID is invalid). Install the bot first."
          : guildRes.message,
    };
  }

  const [memberRes, rolesRes, channelsRes] = await Promise.all([
    discordRequest<{ roles: string[] }>(
      `/guilds/${encodeURIComponent(input.discordServerId)}/members/${encodeURIComponent(input.actorDiscordUserId)}`,
      { botToken: input.botToken, fetchImpl: input.fetchImpl },
    ),
    discordRequest<
      { id: string; name: string; permissions: string; managed?: boolean }[]
    >(`/guilds/${encodeURIComponent(input.discordServerId)}/roles`, {
      botToken: input.botToken,
      fetchImpl: input.fetchImpl,
    }),
    discordRequest<{ id: string; name: string; type: number }[]>(
      `/guilds/${encodeURIComponent(input.discordServerId)}/channels`,
      { botToken: input.botToken, fetchImpl: input.fetchImpl },
    ),
  ]);

  if (!memberRes.ok) {
    return {
      ok: false,
      status: memberRes.status,
      message:
        "Your Discord account was not found on that Discord server. Join the server with your linked Discord account first.",
    };
  }

  if (!rolesRes.ok) {
    return { ok: false, message: rolesRes.message };
  }

  const canManage = hasDiscordServerManagePermission({
    discordUserId: input.actorDiscordUserId,
    guildOwnerId: guildRes.data.owner_id,
    memberRoleIds: memberRes.data.roles ?? [],
    guildRoles: rolesRes.data,
  });

  if (!canManage) {
    return {
      ok: false,
      status: 403,
      message:
        "You must be the Discord server owner or have Manage Server / Administrator permission on that Discord server to link it.",
    };
  }

  const channels: DiscordChannelOption[] = (
    channelsRes.ok ? channelsRes.data : []
  )
    .filter((ch) => ch.type === 0 || ch.type === 5) // Guild Text or Announcement channels
    .map((ch) => ({ id: ch.id, name: ch.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const roles: DiscordRoleOption[] = rolesRes.data
    .filter((r) => r.id !== input.discordServerId && !r.managed) // exclude @everyone and bot-managed roles
    .map((r) => ({ id: r.id, name: r.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    ok: true,
    data: {
      serverId: guildRes.data.id,
      serverName: guildRes.data.name,
      channels,
      roles,
    },
  };
}

export async function postDiscordChannelMessage(input: {
  channelId: string;
  payload: Record<string, unknown>;
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<DiscordRestResult<{ id: string }>> {
  return discordRequest<{ id: string }>(
    `/channels/${encodeURIComponent(input.channelId)}/messages`,
    {
      method: "POST",
      body: input.payload,
      botToken: input.botToken,
      fetchImpl: input.fetchImpl,
    },
  );
}

export async function editDiscordChannelMessage(input: {
  channelId: string;
  messageId: string;
  payload: Record<string, unknown>;
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<DiscordRestResult<{ id: string }>> {
  return discordRequest<{ id: string }>(
    `/channels/${encodeURIComponent(input.channelId)}/messages/${encodeURIComponent(input.messageId)}`,
    {
      method: "PATCH",
      body: input.payload,
      botToken: input.botToken,
      fetchImpl: input.fetchImpl,
    },
  );
}

/**
 * Decision 9B: Updates existing Discord roster message if present;
 * falls back to posting a new message if none exists or if the old message was deleted (404).
 */
export async function postOrUpdateDiscordRosterMessage(input: {
  channelId: string;
  existingChannelId?: string | null;
  existingMessageId?: string | null;
  payload: Record<string, unknown>;
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<DiscordRestResult<{ id: string; updatedExisting: boolean }>> {
  if (
    input.existingMessageId &&
    input.existingChannelId === input.channelId
  ) {
    const edited = await editDiscordChannelMessage({
      channelId: input.channelId,
      messageId: input.existingMessageId,
      payload: input.payload,
      botToken: input.botToken,
      fetchImpl: input.fetchImpl,
    });
    if (edited.ok) {
      return { ok: true, data: { id: edited.data.id, updatedExisting: true } };
    }
    if (edited.status !== 404) {
      return edited;
    }
  }

  const posted = await postDiscordChannelMessage({
    channelId: input.channelId,
    payload: input.payload,
    botToken: input.botToken,
    fetchImpl: input.fetchImpl,
  });
  if (!posted.ok) return posted;
  return { ok: true, data: { id: posted.data.id, updatedExisting: false } };
}

export async function sendRaidChannelReminder(input: {
  channelId: string;
  rawMessage: string;
  mentionRole: boolean;
  configuredRoleId: string | null;
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<DiscordRestResult<{ id: string }>> {
  const safeText = sanitizeReminderMessage(input.rawMessage);
  const allowedMentions = buildAllowedMentions(
    input.mentionRole,
    input.configuredRoleId,
  );
  const prefix =
    allowedMentions.roles && allowedMentions.roles.length > 0
      ? `<@&${allowedMentions.roles[0]}> `
      : "";

  return postDiscordChannelMessage({
    channelId: input.channelId,
    payload: {
      content: `${prefix}${safeText}`.slice(0, 2000),
      allowed_mentions: allowedMentions,
    },
    botToken: input.botToken,
    fetchImpl: input.fetchImpl,
  });
}

export interface DmFailureItem {
  discordUserId: string;
  displayName: string;
  reason: string;
}

export interface BulkDmDeliveryReport {
  totalRecipients: number;
  sentCount: number;
  failed: DmFailureItem[];
}

/**
 * Decision 7B & Section 4: Sends private DMs ONLY to recipients.
 * Reports failures cleanly; NEVER falls back to any public channel.
 */
export async function sendBulkSignupReminderDms(input: {
  message: string;
  recipients: readonly { discordUserId: string; displayName: string }[];
  botToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<BulkDmDeliveryReport> {
  const safeContent = sanitizeReminderMessage(input.message).slice(0, 2000);
  let sentCount = 0;
  const failed: DmFailureItem[] = [];

  for (const recipient of input.recipients) {
    const dmChannel = await discordRequest<{ id: string }>(
      "/users/@me/channels",
      {
        method: "POST",
        body: { recipient_id: recipient.discordUserId },
        botToken: input.botToken,
        fetchImpl: input.fetchImpl,
      },
    );

    if (!dmChannel.ok) {
      failed.push({
        discordUserId: recipient.discordUserId,
        displayName: recipient.displayName,
        reason: dmChannel.message,
      });
      continue;
    }

    const sendRes = await discordRequest<{ id: string }>(
      `/channels/${encodeURIComponent(dmChannel.data.id)}/messages`,
      {
        method: "POST",
        body: {
          content: safeContent,
          allowed_mentions: { parse: [] },
        },
        botToken: input.botToken,
        fetchImpl: input.fetchImpl,
      },
    );

    if (!sendRes.ok) {
      const reason =
        sendRes.code === 50007
          ? "DMs disabled or user does not share a server with the bot"
          : sendRes.message;
      failed.push({
        discordUserId: recipient.discordUserId,
        displayName: recipient.displayName,
        reason,
      });
    } else {
      sentCount += 1;
    }
  }

  return {
    totalRecipients: input.recipients.length,
    sentCount,
    failed,
  };
}

export async function editDiscordInteractionOriginalResponse(input: {
  applicationId: string;
  interactionToken: string;
  payload: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(
      `${DISCORD_API_BASE}/webhooks/${encodeURIComponent(input.applicationId)}/${encodeURIComponent(input.interactionToken)}/messages/@original`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input.payload),
        cache: "no-store",
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
