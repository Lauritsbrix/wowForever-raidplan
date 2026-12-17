import { z } from "zod";

export const consumeRuleInputSchema = z.object({
  itemName: z
    .string()
    .trim()
    .min(1, "Item name is required.")
    .max(80, "Item name must be at most 80 characters."),
  quantity: z.coerce
    .number()
    .int()
    .min(1, "Quantity must be at least 1.")
    .max(999, "Quantity must be at most 999."),
  targetClass: z.string().trim().max(32).optional(),
  targetRole: z.enum(["", "tank", "healer", "dps"]).optional(),
  note: z.string().trim().max(160).optional(),
});

export const createConsumeTemplateSchema = z.object({
  guildId: z.string().uuid(),
  name: z
    .string()
    .trim()
    .min(2, "Template name must be at least 2 characters.")
    .max(80, "Template name must be at most 80 characters."),
  items: z
    .array(consumeRuleInputSchema)
    .min(1, "Add at least one consume item.")
    .max(100, "A template can contain at most 100 consume items."),
});

export const updateConsumeTemplateSchema = z.object({
  guildId: z.string().uuid(),
  templateId: z.string().uuid(),
  name: z
    .string()
    .trim()
    .min(2, "Template name must be at least 2 characters.")
    .max(80, "Template name must be at most 80 characters."),
  items: z
    .array(consumeRuleInputSchema)
    .min(1, "Add at least one consume item.")
    .max(100, "A template can contain at most 100 consume items."),
});

export const saveRaidConsumeRulesSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  rules: z
    .array(consumeRuleInputSchema)
    .max(100, "A raid can contain at most 100 consume rules."),
});

export const toggleConsumeCheckSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  itemKey: z.string().trim().min(1).max(80),
  checked: z.boolean(),
});
