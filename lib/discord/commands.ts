export const DISCORD_SLASH_COMMANDS = [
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
        type: 3, // STRING
        required: true,
        choices: [
          { name: "Signup reminder (Private DMs to non-responders)", value: "signup_reminder" },
          { name: "Raid reminder (Configured raid channel)", value: "raid_reminder" },
        ],
      },
    ],
  },
] as const;
