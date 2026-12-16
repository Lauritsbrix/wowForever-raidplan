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
 */
export const resolveVerifiedSpecRole: SpecRoleResolver = (
  className,
  specName,
) => resolveFromArmory(className, specName);

/**
 * Phase 6A manual role precedence:
 * A player's confirmed role ALWAYS takes precedence over automatic detection.
 * Falls back to verified automatic detection only when no confirmed role is set.
 */
export function resolveEffectiveSpecRole(input: {
  confirmedRole?: RaidRole | null;
  className?: string | null;
  specName?: string | null;
  resolver?: SpecRoleResolver;
}): RaidRole | null {
  if (
    input.confirmedRole === "tank" ||
    input.confirmedRole === "healer" ||
    input.confirmedRole === "dps"
  ) {
    return input.confirmedRole;
  }
  const fn = input.resolver ?? resolveVerifiedSpecRole;
  return fn(input.className, input.specName);
}
