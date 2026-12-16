export type RaidRole = "tank" | "healer" | "dps";

export interface RawSpecializationTree {
  specialization?: {
    name?: string;
    id?: number;
  };
  specialization_name?: string;
  spent_points?: number;
}

export interface RawSpecializationGroup {
  is_active?: boolean;
  specializations?: RawSpecializationTree[];
}

export interface RawSpecializationsPayload {
  specialization_groups?: RawSpecializationGroup[];
}

export interface NormalizedTalentTree {
  name: string;
  id: number | null;
  spentPoints: number;
}

export interface DetectedTalentGroup {
  isActive: boolean;
  trees: NormalizedTalentTree[];
  totalPoints: number;
  detectedSpec: string | null;
  detectedSpecId: number | null;
  verifiedRole: RaidRole | null;
  isAmbiguous: boolean;
  ambiguityReason:
    | "no_points"
    | "tied_top_trees"
    | "hybrid_distribution"
    | null;
}

export interface SpecializationAnalysis {
  activeGroup: DetectedTalentGroup | null;
  alternativeGroup: DetectedTalentGroup | null;
  allGroups: DetectedTalentGroup[];
  availableSpecNames: string[];
  hasAmbiguity: boolean;
}

// Verified WoW Forever class/spec-to-role mappings ONLY.
// Do NOT invent unverified class mappings; unverified combinations return null.
const VERIFIED_FOREVER_SPEC_ROLES: Record<string, Record<string, RaidRole>> = {
  paladin: {
    holy: "healer",
    protection: "tank",
    retribution: "dps",
  },
};

const NAME_SEGMENT_REGEX = /^[\p{L}\p{N}]{2,32}$/u;

export function parseCharacterIdentifier(
  firstNameOrSlug: string,
  optionalSurname?: string,
):
  | { ok: true; slug: string; firstName: string; surname: string }
  | { ok: false; error: string } {
  const firstInput = firstNameOrSlug.trim();
  const secondInput = optionalSurname?.trim();

  if (
    firstInput.includes("://") ||
    firstInput.includes("/") ||
    firstInput.includes("\\") ||
    firstInput.includes("?") ||
    firstInput.includes("#") ||
    firstInput.includes("..")
  ) {
    return {
      ok: false,
      error:
        "Enter a WoW Forever character name as First Name and Surname (e.g. aldric-dawnblade), not a URL or path.",
    };
  }

  let firstName: string;
  let surname: string;

  if (secondInput !== undefined && secondInput.length > 0) {
    firstName = firstInput.toLowerCase();
    surname = secondInput.toLowerCase();
  } else {
    const parts = firstInput.toLowerCase().split("-");
    if (parts.length !== 2) {
      return {
        ok: false,
        error:
          "WoW Forever characters require both a first name and surname (firstname-surname).",
      };
    }
    firstName = parts[0] ?? "";
    surname = parts[1] ?? "";
  }

  if (!NAME_SEGMENT_REGEX.test(firstName) || !NAME_SEGMENT_REGEX.test(surname)) {
    return {
      ok: false,
      error:
        "First name and surname must each be 2–32 letters or digits without spaces or special characters.",
    };
  }

  return {
    ok: true,
    slug: `${firstName}-${surname}`,
    firstName,
    surname,
  };
}

export function resolveVerifiedSpecRole(
  className: string | null | undefined,
  specName: string | null | undefined,
): RaidRole | null {
  if (!className || !specName) {
    return null;
  }
  const classKey = className.trim().toLowerCase();
  const specKey = specName.trim().toLowerCase();
  return VERIFIED_FOREVER_SPEC_ROLES[classKey]?.[specKey] ?? null;
}

export function detectSpecFromTalentGroup(
  className: string,
  group: RawSpecializationGroup,
): DetectedTalentGroup {
  const trees: NormalizedTalentTree[] = (group.specializations ?? [])
    .map((entry) => {
      const name = (
        entry.specialization_name ??
        entry.specialization?.name ??
        ""
      ).trim();
      const spentPoints =
        typeof entry.spent_points === "number" &&
        Number.isFinite(entry.spent_points) &&
        entry.spent_points >= 0
          ? Math.floor(entry.spent_points)
          : 0;
      const id =
        typeof entry.specialization?.id === "number"
          ? entry.specialization.id
          : null;
      return { name, id, spentPoints };
    })
    .filter((tree) => tree.name.length > 0);

  const totalPoints = trees.reduce((sum, tree) => sum + tree.spentPoints, 0);

  if (trees.length === 0 || totalPoints === 0) {
    return {
      isActive: Boolean(group.is_active),
      trees,
      totalPoints,
      detectedSpec: null,
      detectedSpecId: null,
      verifiedRole: null,
      isAmbiguous: true,
      ambiguityReason: "no_points",
    };
  }

  const sorted = [...trees].sort((a, b) => {
    if (b.spentPoints !== a.spentPoints) {
      return b.spentPoints - a.spentPoints;
    }
    return a.name.localeCompare(b.name);
  });

  const top = sorted[0]!;
  const second = sorted[1];
  const secondPoints = second?.spentPoints ?? 0;

  // Tie at the top is always ambiguous
  if (second && top.spentPoints === secondPoints) {
    return {
      isActive: Boolean(group.is_active),
      trees,
      totalPoints,
      detectedSpec: null,
      detectedSpecId: null,
      verifiedRole: null,
      isAmbiguous: true,
      ambiguityReason: "tied_top_trees",
    };
  }

  // Require clear majority (>= 50% of total points) and clear lead (>= 5 pts) when multiple trees have points
  const hasMajority = top.spentPoints >= Math.ceil(totalPoints / 2);
  const hasClearLead = secondPoints === 0 || top.spentPoints - secondPoints >= 5;

  if (!hasMajority || !hasClearLead) {
    return {
      isActive: Boolean(group.is_active),
      trees,
      totalPoints,
      detectedSpec: null,
      detectedSpecId: null,
      verifiedRole: null,
      isAmbiguous: true,
      ambiguityReason: "hybrid_distribution",
    };
  }

  return {
    isActive: Boolean(group.is_active),
    trees,
    totalPoints,
    detectedSpec: top.name,
    detectedSpecId: top.id,
    verifiedRole: resolveVerifiedSpecRole(className, top.name),
    isAmbiguous: false,
    ambiguityReason: null,
  };
}

export function analyzeSpecializationGroups(
  className: string,
  payload: RawSpecializationsPayload,
): SpecializationAnalysis {
  const rawGroups = Array.isArray(payload.specialization_groups)
    ? payload.specialization_groups
    : [];

  const allGroups = rawGroups.map((group) =>
    detectSpecFromTalentGroup(className, group),
  );

  const activeGroup = allGroups.find((group) => group.isActive) ?? null;
  const alternativeGroup = allGroups.find((group) => !group.isActive) ?? null;

  const specSet = new Set<string>();
  for (const group of allGroups) {
    for (const tree of group.trees) {
      specSet.add(tree.name);
    }
  }
  const availableSpecNames = Array.from(specSet).sort((a, b) =>
    a.localeCompare(b),
  );

  const hasAmbiguity =
    allGroups.length === 0 || allGroups.some((group) => group.isAmbiguous);

  return {
    activeGroup,
    alternativeGroup,
    allGroups,
    availableSpecNames,
    hasAmbiguity,
  };
}
