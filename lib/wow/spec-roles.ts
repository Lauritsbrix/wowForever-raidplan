import {
  resolveVerifiedSpecRole as resolveFromArmory,
  type RaidRole,
} from "@/lib/armory/spec-detection";

export type { RaidRole };

export type SpecRoleResolver = (
  className: string | null | undefined,
  specName: string | null | undefined,
) => RaidRole | null;

/**
 * Isolated WoW Forever class/spec-to-role resolver.
 * Currently contains ONLY verified Forever mappings (Paladin: Holy/Protection/Retribution).
 * Unverified classes return null rather than guessing Retail/Classic roles.
 * When additional Forever classes are verified, update VERIFIED_FOREVER_SPEC_ROLES in lib/armory/spec-detection.ts.
 */
export const resolveVerifiedSpecRole: SpecRoleResolver = (
  className,
  specName,
) => resolveFromArmory(className, specName);
