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
