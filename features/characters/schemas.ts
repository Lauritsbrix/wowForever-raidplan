import { z } from "zod";
import { GUILD_REGIONS } from "@/features/guilds/schemas";

export const previewCharacterSchema = z.object({
  guildId: z.string().uuid(),
  firstName: z
    .string()
    .trim()
    .min(2, "First name must be at least 2 characters.")
    .max(32, "First name must be at most 32 characters."),
  surname: z
    .string()
    .trim()
    .min(2, "Surname must be at least 2 characters.")
    .max(32, "Surname must be at most 32 characters."),
  region: z.enum(GUILD_REGIONS),
});

export const registerCharacterSchema = previewCharacterSchema.extend({
  mainSpec: z
    .string()
    .trim()
    .min(2, "Confirm a main specialization.")
    .max(40, "Main specialization name is too long."),
  offSpec: z
    .string()
    .trim()
    .max(40, "Off specialization name is too long.")
    .optional(),
});

export const updateCharacterSpecsSchema = z.object({
  guildId: z.string().uuid(),
  characterId: z.string().uuid(),
  mainSpec: z
    .string()
    .trim()
    .min(2, "Main specialization is required.")
    .max(40, "Main specialization name is too long."),
  offSpec: z
    .string()
    .trim()
    .max(40, "Off specialization name is too long.")
    .optional(),
});

export const characterActionTargetSchema = z.object({
  guildId: z.string().uuid(),
  characterId: z.string().uuid(),
});

export const reviewClaimSchema = characterActionTargetSchema.extend({
  decision: z.enum(["approved", "rejected"]),
});

export const RAID_ROLE_VALUES = ["tank", "healer", "dps"] as const;

export const submitCharacterClaimSchema = z
  .object({
    guildId: z.string().uuid(),
    region: z.enum(GUILD_REGIONS),
    characterSlug: z
      .string()
      .trim()
      .min(3, "Select a valid character.")
      .max(80, "Character identifier is too long."),
    mainSpec: z
      .string()
      .trim()
      .min(2, "Confirm a main specialization.")
      .max(40, "Main specialization name is too long."),
    mainRole: z.enum(RAID_ROLE_VALUES, {
      message: "Select your confirmed main raid role (Tank, Healer, or DPS).",
    }),
    offSpec: z
      .string()
      .trim()
      .max(40, "Off specialization name is too long.")
      .optional(),
    offRole: z.enum(RAID_ROLE_VALUES).optional().nullable(),
  })
  .refine(
    (data) => {
      const hasOffSpec = Boolean(data.offSpec && data.offSpec.trim().length > 0);
      return !hasOffSpec || Boolean(data.offRole);
    },
    {
      message: "Select a raid role for your off specialization.",
      path: ["offRole"],
    },
  );

export const updateCharacterSpecsAndRolesSchema = z
  .object({
    guildId: z.string().uuid(),
    characterId: z.string().uuid(),
    mainSpec: z
      .string()
      .trim()
      .min(2, "Main specialization is required.")
      .max(40, "Main specialization name is too long."),
    mainRole: z.enum(RAID_ROLE_VALUES, {
      message: "Select a confirmed main raid role.",
    }),
    offSpec: z
      .string()
      .trim()
      .max(40, "Off specialization name is too long.")
      .optional(),
    offRole: z.enum(RAID_ROLE_VALUES).optional().nullable(),
  })
  .refine(
    (data) => {
      const hasOffSpec = Boolean(data.offSpec && data.offSpec.trim().length > 0);
      return !hasOffSpec || Boolean(data.offRole);
    },
    {
      message: "Select a raid role for your off specialization.",
      path: ["offRole"],
    },
  );

export const officerReleaseOrReassignSchema = z.object({
  guildId: z.string().uuid(),
  characterId: z.string().uuid(),
  newOwnerUserId: z.string().uuid().nullable().optional().default(null),
});
