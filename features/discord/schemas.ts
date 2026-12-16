import { z } from "zod";

const DISCORD_SNOWFLAKE = /^[0-9]{15,22}$/;

export const inspectDiscordServerSchema = z.object({
  guildId: z.string().uuid(),
  discordServerId: z
    .string()
    .trim()
    .regex(DISCORD_SNOWFLAKE, "Enter a valid numeric Discord Server ID."),
});

export const linkDiscordServerSchema = z.object({
  guildId: z.string().uuid(),
  discordServerId: z
    .string()
    .trim()
    .regex(DISCORD_SNOWFLAKE, "Enter a valid numeric Discord Server ID."),
  channelId: z
    .string()
    .trim()
    .regex(DISCORD_SNOWFLAKE, "Select a valid Discord channel."),
  mentionRoleId: z
    .union([
      z.literal(""),
      z.string().trim().regex(DISCORD_SNOWFLAKE, "Invalid Discord role ID."),
    ])
    .optional(),
});

export const saveReminderTemplateSchema = z.object({
  guildId: z.string().uuid(),
  templateType: z.enum(["signup_reminder", "raid_reminder"]),
  bodyTemplate: z
    .string()
    .trim()
    .min(5, "Reminder template cannot be empty.")
    .max(1800, "Reminder template must be at most 1800 characters."),
});

export const sendSignupReminderSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  message: z.string().trim().min(5).max(1800),
});

export const sendRaidReminderSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  message: z.string().trim().min(5).max(1800),
  mentionRole: z.boolean().default(false),
});

export const postRaidDiscordSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
});
