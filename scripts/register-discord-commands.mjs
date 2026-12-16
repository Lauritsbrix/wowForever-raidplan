#!/usr/bin/env node
/**
 * Registers global (or guild-scoped when DISCORD_TEST_GUILD_ID is set) Discord slash commands:
 *   /consumes and /remind
 *
 * Usage:
 *   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... node scripts/register-discord-commands.mjs
 */

const appId = process.env.DISCORD_APPLICATION_ID?.trim();
const botToken = process.env.DISCORD_BOT_TOKEN?.trim();
const guildId = process.env.DISCORD_TEST_GUILD_ID?.trim();

if (!appId || !botToken) {
  console.error(
    "Missing DISCORD_APPLICATION_ID or DISCORD_BOT_TOKEN environment variables.",
  );
  process.exit(1);
}

const commands = [
  {
    name: "consumes",
    description:
      "View and check off your private personal consume list for upcoming raids",
    dm_permission: false,
  },
  {
    name: "remind",
    description:
      "Officers: preview, edit, and manually send a Signup DM or Raid channel reminder",
    dm_permission: false,
    options: [
      {
        name: "type",
        description: "Which reminder template to preview and send",
        type: 3,
        required: true,
        choices: [
          {
            name: "Signup reminder (Private DMs to non-responders)",
            value: "signup_reminder",
          },
          {
            name: "Raid reminder (Configured raid channel)",
            value: "raid_reminder",
          },
        ],
      },
    ],
  },
];

const endpoint = guildId
  ? `https://discord.com/api/v10/applications/${encodeURIComponent(appId)}/guilds/${encodeURIComponent(guildId)}/commands`
  : `https://discord.com/api/v10/applications/${encodeURIComponent(appId)}/commands`;

const response = await fetch(endpoint, {
  method: "PUT",
  headers: {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(commands),
});

if (!response.ok) {
  console.error(`Failed to register commands: HTTP ${response.status}`);
  console.error(await response.text());
  process.exit(1);
}

const registered = await response.json();
console.log(
  `Registered ${Array.isArray(registered) ? registered.length : 0} command(s) to ${guildId ? `guild ${guildId}` : "global application scope"}.`,
);
