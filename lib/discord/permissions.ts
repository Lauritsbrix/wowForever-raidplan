const PERM_ADMINISTRATOR = BigInt(0x8);
const PERM_MANAGE_GUILD = BigInt(0x20);

// Least-privilege bot permissions:
// View Channel (1024) + Send Messages (2048) + Embed Links (16384) = 19456
export const DISCORD_BOT_PERMISSIONS_INTEGER = "19456";

export function buildDiscordBotInstallUrl(applicationId: string): string {
  const params = new URLSearchParams({
    client_id: applicationId.trim(),
    permissions: DISCORD_BOT_PERMISSIONS_INTEGER,
    scope: "bot applications.commands",
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

export function hasDiscordServerManagePermission(input: {
  discordUserId: string;
  guildOwnerId: string | null | undefined;
  memberRoleIds: readonly string[];
  guildRoles: readonly { id: string; permissions: string }[];
}): boolean {
  if (
    input.guildOwnerId &&
    input.discordUserId.trim() === input.guildOwnerId.trim()
  ) {
    return true;
  }

  const memberRoles = new Set(input.memberRoleIds);
  for (const role of input.guildRoles) {
    if (!memberRoles.has(role.id)) continue;
    try {
      const bits = BigInt(role.permissions);
      if (
        (bits & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR ||
        (bits & PERM_MANAGE_GUILD) === PERM_MANAGE_GUILD
      ) {
        return true;
      }
    } catch {
      continue;
    }
  }

  return false;
}

/**
 * Strips @everyone, @here, and arbitrary inline role mentions (<@&...>) from officer text
 * so only the guild's single explicitly allowed role mention can ever ping users.
 */
export function sanitizeReminderMessage(raw: string): string {
  return raw
    .replace(/@everyone/gi, "[everyone]")
    .replace(/@here/gi, "[here]")
    .replace(/<@&\d+>/g, "")
    .trim();
}

export function buildAllowedMentions(
  mentionRole: boolean,
  configuredRoleId: string | null | undefined,
): { parse: never[]; roles?: string[] } {
  const cleanRoleId = configuredRoleId?.trim();
  if (mentionRole && cleanRoleId && /^[0-9]{15,22}$/.test(cleanRoleId)) {
    return {
      parse: [],
      roles: [cleanRoleId],
    };
  }
  return { parse: [] };
}
