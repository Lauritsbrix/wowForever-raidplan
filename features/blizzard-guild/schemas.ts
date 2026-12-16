import { z } from "zod";
import { GUILD_REGIONS } from "@/features/guilds/schemas";

export const linkBlizzardGuildSchema = z.object({
  guildId: z.string().uuid(),
  region: z.enum(GUILD_REGIONS),
  guildSlug: z
    .string()
    .trim()
    .min(2, "Enter a Blizzard guild name or slug.")
    .max(80, "Guild name or slug is too long."),
  confirmLinkChange: z.boolean().optional().default(false),
});

export const saveBlizzardRanksSchema = z.object({
  guildId: z.string().uuid(),
  ranks: z
    .array(
      z.object({
        rankIndex: z.number().int().min(0).max(99),
        label: z
          .string()
          .trim()
          .min(1, "Rank label cannot be empty.")
          .max(40, "Rank label must be 40 characters or fewer."),
        isEligible: z.boolean(),
      }),
    )
    .min(1, "At least one rank is required.")
    .max(50),
});

export const triggerGuildSyncSchema = z.object({
  guildId: z.string().uuid(),
  confirmRaidImpact: z.boolean().optional().default(false),
});

export const dismissNotificationSchema = z.object({
  guildId: z.string().uuid(),
  notificationId: z.string().uuid(),
});
