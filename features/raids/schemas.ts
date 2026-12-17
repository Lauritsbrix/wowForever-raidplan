import { z } from "zod";
import type { RaidConstraints } from "@/lib/draft/engine";
import { getRaidCatalogEntry, RAID_TYPE_IDS } from "@/lib/wow/raid-catalog";

export const classConstraintInputSchema = z
  .object({
    className: z.string().trim().min(2).max(32),
    min: z.coerce.number().int().min(0).max(40).optional(),
    max: z.coerce.number().int().min(0).max(40).optional(),
  })
  .refine(
    (item) =>
      item.min === undefined ||
      item.max === undefined ||
      item.min <= item.max,
    { message: "Class minimum cannot exceed class maximum." },
  );

function buildAndValidateConstraints(
  raidSize: number,
  data: {
    useRoleQuotas: boolean;
    tankQuota?: number;
    healerQuota?: number;
    dpsQuota?: number;
    classConstraints: { className: string; min?: number; max?: number }[];
  },
  ctx: z.RefinementCtx,
) {
  if (data.useRoleQuotas) {
    const tank = data.tankQuota ?? 0;
    const healer = data.healerQuota ?? 0;
    const dps = data.dpsQuota ?? 0;
    if (tank + healer + dps !== raidSize) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Role quotas (Tank + Healer + DPS) must sum to ${raidSize} for this raid.`,
      });
    }
  }
}

export function toRaidConstraintsJson(data: {
  useRoleQuotas: boolean;
  tankQuota?: number;
  healerQuota?: number;
  dpsQuota?: number;
  classConstraints: { className: string; min?: number; max?: number }[];
}): RaidConstraints {
  const classMap: RaidConstraints["classConstraints"] = {};
  for (const row of data.classConstraints) {
    const key = row.className.trim().toLowerCase();
    if (!key) continue;
    classMap[key] = {
      min: row.min && row.min > 0 ? row.min : undefined,
      max: row.max !== undefined ? row.max : undefined,
    };
  }

  return {
    roleQuotas: data.useRoleQuotas
      ? {
          tank: data.tankQuota ?? 0,
          healer: data.healerQuota ?? 0,
          dps: data.dpsQuota ?? 0,
        }
      : null,
    classConstraints: classMap,
  };
}

export const createRaidTemplateSchema = z
  .object({
    guildId: z.string().uuid(),
    raidTypeId: z.enum(RAID_TYPE_IDS),
    name: z
      .string()
      .trim()
      .min(2, "Template name must be at least 2 characters.")
      .max(80, "Template name must be at most 80 characters."),
    useRoleQuotas: z.boolean().default(false),
    tankQuota: z.coerce.number().int().min(0).max(40).optional(),
    healerQuota: z.coerce.number().int().min(0).max(40).optional(),
    dpsQuota: z.coerce.number().int().min(0).max(40).optional(),
    classConstraints: z.array(classConstraintInputSchema).default([]),
  })
  .superRefine((data, ctx) => {
    const entry = getRaidCatalogEntry(data.raidTypeId);
    if (!entry) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported raid type.",
      });
      return;
    }
    buildAndValidateConstraints(entry.size, data, ctx);
  });

export const createRaidSchema = z
  .object({
    guildId: z.string().uuid(),
    raidTypeId: z.enum(RAID_TYPE_IDS),
    templateId: z.string().uuid().nullable().optional(),
    name: z
      .string()
      .trim()
      .min(2, "Raid name must be at least 2 characters.")
      .max(100, "Raid name must be at most 100 characters."),
    description: z.string().trim().max(500).optional(),
    startAt: z.string().datetime({ message: "Valid start timestamp is required." }),
    signupDeadline: z
      .string()
      .datetime({ message: "Valid signup deadline is required." }),
    useRoleQuotas: z.boolean().default(false),
    tankQuota: z.coerce.number().int().min(0).max(40).optional(),
    healerQuota: z.coerce.number().int().min(0).max(40).optional(),
    dpsQuota: z.coerce.number().int().min(0).max(40).optional(),
    classConstraints: z.array(classConstraintInputSchema).default([]),
  })
  .superRefine((data, ctx) => {
    const entry = getRaidCatalogEntry(data.raidTypeId);
    if (!entry) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported raid type.",
      });
      return;
    }
    if (Date.parse(data.signupDeadline) > Date.parse(data.startAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Signup deadline must be on or before raid start time.",
      });
    }
    buildAndValidateConstraints(entry.size, data, ctx);
  });

export const updateRaidSchema = z
  .object({
    guildId: z.string().uuid(),
    raidId: z.string().uuid(),
    raidSize: z.union([z.literal(10), z.literal(20), z.literal(40)]),
    expectedRevision: z.coerce.number().int().min(1),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(500).optional(),
    startAt: z.string().datetime(),
    signupDeadline: z.string().datetime(),
    useRoleQuotas: z.boolean().default(false),
    tankQuota: z.coerce.number().int().min(0).max(40).optional(),
    healerQuota: z.coerce.number().int().min(0).max(40).optional(),
    dpsQuota: z.coerce.number().int().min(0).max(40).optional(),
    classConstraints: z.array(classConstraintInputSchema).default([]),
  })
  .superRefine((data, ctx) => {
    if (Date.parse(data.signupDeadline) > Date.parse(data.startAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Signup deadline must be on or before raid start time.",
      });
    }
    buildAndValidateConstraints(data.raidSize, data, ctx);
  });

export const upsertSignupSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  characterId: z.string().uuid("Select a character."),
  status: z.enum(["going", "tentative", "declined"]),
  allowOffspec: z.boolean().default(false),
  note: z.string().trim().max(200).optional(),
});

export const saveDraftRosterSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  expectedRevision: z.coerce.number().int().min(1),
  slots: z.array(
    z.object({
      slotIndex: z.number().int().min(0).max(39),
      characterId: z.string().uuid().nullable(),
      assignedSpec: z.string().trim().max(40).nullable(),
      assignedRole: z.enum(["tank", "healer", "dps"]).nullable(),
      locked: z.boolean().default(false),
      placementSource: z.enum(["auto", "manual"]).default("auto"),
    }),
  ),
});

export const groupBlueprintSlotSchema = z.object({
  role: z.enum(["tank", "healer", "dps"]).nullable().optional(),
  className: z.string().trim().max(32).nullable().optional(),
});

export const groupBlueprintConfigSchema = z.object({
  groupIndex: z.number().int().min(0).max(7),
  label: z.string().trim().max(40).nullable().optional(),
  slots: z.array(groupBlueprintSlotSchema).max(5),
});

export const saveRaidGroupBlueprintSchema = z
  .object({
    guildId: z.string().uuid(),
    raidTypeId: z.enum(RAID_TYPE_IDS),
    groups: z.array(groupBlueprintConfigSchema),
  })
  .superRefine((data, ctx) => {
    const entry = getRaidCatalogEntry(data.raidTypeId);
    if (!entry) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported raid type.",
      });
      return;
    }
    const maxGroups = entry.size / 5;
    if (data.groups.length > maxGroups) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${entry.name} supports at most ${maxGroups} groups.`,
      });
    }
    for (const grp of data.groups) {
      if (grp.groupIndex >= maxGroups) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Group index ${grp.groupIndex + 1} exceeds ${maxGroups} groups for ${entry.name}.`,
        });
      }
    }
  });

export const raidRevisionActionSchema = z.object({
  guildId: z.string().uuid(),
  raidId: z.string().uuid(),
  expectedRevision: z.coerce.number().int().min(1),
});
