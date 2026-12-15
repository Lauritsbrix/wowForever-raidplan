import { z } from "zod";
import { ASSIGNABLE_ROLES } from "@/lib/auth/permissions";

export const GUILD_REGIONS = ["eu", "us", "kr", "tw"] as const;
export type GuildRegion = (typeof GUILD_REGIONS)[number];

export const COMMON_TIMEZONES = [
  "Europe/Copenhagen",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Europe/Stockholm",
  "Europe/Oslo",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "UTC",
] as const;

export function slugifyGuildName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export const createGuildSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Guild name must be at least 2 characters.")
    .max(60, "Guild name must be at most 60 characters."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/,
      "Slug must be 3–48 lowercase letters, numbers, or hyphens.",
    ),
  region: z.enum(GUILD_REGIONS),
  timezone: z
    .string()
    .trim()
    .min(2, "Timezone is required.")
    .max(64, "Timezone is too long."),
});

export const updateGuildSettingsSchema = z.object({
  guildId: z.string().uuid(),
  name: z
    .string()
    .trim()
    .min(2, "Guild name must be at least 2 characters.")
    .max(60, "Guild name must be at most 60 characters."),
  region: z.enum(GUILD_REGIONS),
  timezone: z
    .string()
    .trim()
    .min(2, "Timezone is required.")
    .max(64, "Timezone is too long."),
});

export const createInviteSchema = z.object({
  guildId: z.string().uuid(),
  label: z
    .string()
    .trim()
    .max(60, "Label must be at most 60 characters.")
    .optional(),
  expiresInHours: z.coerce
    .number()
    .int()
    .min(1, "Minimum expiry is 1 hour.")
    .max(720, "Maximum expiry is 30 days (720 hours)."),
  maxUses: z
    .union([
      z.literal(""),
      z.coerce
        .number()
        .int()
        .min(1, "Max uses must be at least 1.")
        .max(500, "Max uses must be at most 500."),
    ])
    .optional(),
});

export const updateMemberRoleSchema = z.object({
  guildId: z.string().uuid(),
  targetUserId: z.string().uuid(),
  newRole: z.enum(ASSIGNABLE_ROLES),
});

export const removeMemberSchema = z.object({
  guildId: z.string().uuid(),
  targetUserId: z.string().uuid(),
});

export const transferOwnershipSchema = z.object({
  guildId: z.string().uuid(),
  newOwnerUserId: z.string().uuid("Select an existing guild member."),
});

export const deleteGuildSchema = z.object({
  guildId: z.string().uuid(),
  confirmName: z.string().trim().min(1, "Type the exact guild name to confirm."),
});
