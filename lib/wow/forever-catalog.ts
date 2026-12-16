/**
 * Production catalog of official Blizzard WoW Forever (EU) playable classes,
 * specializations, and verified 56x56 icon assets (`static-forever-eu`, `en_GB`).
 *
 * Identification rules:
 * - Always identify classes by official `classId` and specializations by official `specId`.
 * - Multiple specializations share names (e.g. Holy, Protection, Restoration) and/or icon URLs
 *   (e.g. Arms/Assassination, Priest Holy/Paladin Holy), so neither name nor icon URL is unique.
 * - Static Blizzard endpoints do NOT expose raid roles; verified role detection remains isolated
 *   in `lib/armory/spec-detection.ts` until live character fixtures confirm each class.
 */

export interface ForeverSpecializationEntry {
  readonly id: number;
  readonly classId: number;
  readonly className: string;
  readonly name: string;
  readonly iconUrl: string;
  readonly requiresExplicitRoleSelection: boolean;
}

export interface ForeverClassEntry {
  readonly id: number;
  readonly name: string;
  readonly iconUrl: string;
  readonly specializations: readonly ForeverSpecializationEntry[];
}

const FOREVER_ICON_BASE = "https://render.worldofwarcraft.com/forever-eu/icons/56";

function icon(assetId: number): string {
  return `${FOREVER_ICON_BASE}/${assetId}.jpg`;
}

export const FOREVER_CLASSES: readonly ForeverClassEntry[] = [
  {
    id: 1,
    name: "Warrior",
    iconUrl: icon(626008),
    specializations: [
      {
        id: 26,
        classId: 1,
        className: "Warrior",
        name: "Arms",
        iconUrl: icon(132292),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 256,
        classId: 1,
        className: "Warrior",
        name: "Fury",
        iconUrl: icon(132347),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 257,
        classId: 1,
        className: "Warrior",
        name: "Protection",
        iconUrl: icon(132341),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 2,
    name: "Paladin",
    iconUrl: icon(626003),
    specializations: [
      {
        id: 594,
        classId: 2,
        className: "Paladin",
        name: "Holy",
        iconUrl: icon(135920),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 267,
        classId: 2,
        className: "Paladin",
        name: "Protection",
        iconUrl: icon(135893),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 184,
        classId: 2,
        className: "Paladin",
        name: "Retribution",
        iconUrl: icon(135873),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 3,
    name: "Hunter",
    iconUrl: icon(626000),
    specializations: [
      {
        id: 50,
        classId: 3,
        className: "Hunter",
        name: "Beast Mastery",
        iconUrl: icon(132164),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 163,
        classId: 3,
        className: "Hunter",
        name: "Marksmanship",
        iconUrl: icon(132222),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 51,
        classId: 3,
        className: "Hunter",
        name: "Survival",
        iconUrl: icon(132215),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 4,
    name: "Rogue",
    iconUrl: icon(626005),
    specializations: [
      {
        id: 253,
        classId: 4,
        className: "Rogue",
        name: "Assassination",
        iconUrl: icon(132292),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 38,
        classId: 4,
        className: "Rogue",
        name: "Combat",
        iconUrl: icon(132090),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 39,
        classId: 4,
        className: "Rogue",
        name: "Subtlety",
        iconUrl: icon(132320),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 5,
    name: "Priest",
    iconUrl: icon(626004),
    specializations: [
      {
        id: 613,
        classId: 5,
        className: "Priest",
        name: "Discipline",
        iconUrl: icon(135987),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 56,
        classId: 5,
        className: "Priest",
        name: "Holy",
        iconUrl: icon(135920),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 78,
        classId: 5,
        className: "Priest",
        name: "Shadow Magic",
        iconUrl: icon(136207),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 7,
    name: "Shaman",
    iconUrl: icon(626006),
    specializations: [
      {
        id: 375,
        classId: 7,
        className: "Shaman",
        name: "Elemental Combat",
        iconUrl: icon(136048),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 373,
        classId: 7,
        className: "Shaman",
        name: "Enhancement",
        iconUrl: icon(136051),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 374,
        classId: 7,
        className: "Shaman",
        name: "Restoration",
        iconUrl: icon(136052),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 8,
    name: "Mage",
    iconUrl: icon(626001),
    specializations: [
      {
        id: 237,
        classId: 8,
        className: "Mage",
        name: "Arcane",
        iconUrl: icon(135932),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 8,
        classId: 8,
        className: "Mage",
        name: "Fire",
        iconUrl: icon(135810),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 6,
        classId: 8,
        className: "Mage",
        name: "Frost",
        iconUrl: icon(135846),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 9,
    name: "Warlock",
    iconUrl: icon(626007),
    specializations: [
      {
        id: 355,
        classId: 9,
        className: "Warlock",
        name: "Affliction",
        iconUrl: icon(136145),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 354,
        classId: 9,
        className: "Warlock",
        name: "Demonology",
        iconUrl: icon(136172),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 593,
        classId: 9,
        className: "Warlock",
        name: "Destruction",
        iconUrl: icon(136186),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
  {
    id: 11,
    name: "Druid",
    iconUrl: icon(625999),
    specializations: [
      {
        id: 574,
        classId: 11,
        className: "Druid",
        name: "Balance",
        iconUrl: icon(136096),
        requiresExplicitRoleSelection: false,
      },
      {
        id: 134,
        classId: 11,
        className: "Druid",
        name: "Feral Combat",
        iconUrl: icon(132276),
        requiresExplicitRoleSelection: true,
      },
      {
        id: 573,
        classId: 11,
        className: "Druid",
        name: "Restoration",
        iconUrl: icon(136041),
        requiresExplicitRoleSelection: false,
      },
    ],
  },
] as const;

export const FOREVER_SPECIALIZATIONS: readonly ForeverSpecializationEntry[] =
  FOREVER_CLASSES.flatMap((c) => c.specializations);

const CLASS_BY_ID = new Map<number, ForeverClassEntry>(
  FOREVER_CLASSES.map((c) => [c.id, c]),
);

const CLASS_BY_NAME = new Map<string, ForeverClassEntry>(
  FOREVER_CLASSES.map((c) => [c.name.toLowerCase(), c]),
);

const SPEC_BY_ID = new Map<number, ForeverSpecializationEntry>(
  FOREVER_SPECIALIZATIONS.map((s) => [s.id, s]),
);

// Shorthand aliases scoped strictly per classId -> official specId (for user-typed manual entries)
const CLASS_SPEC_SHORTHAND_ALIASES: Record<number, Record<string, number>> = {
  5: { shadow: 78 },
  7: { elemental: 375 },
  11: { feral: 134 },
};

export function getForeverClassById(
  classId: number | null | undefined,
): ForeverClassEntry | undefined {
  if (typeof classId !== "number") return undefined;
  return CLASS_BY_ID.get(classId);
}

export function getForeverClassByName(
  className: string | null | undefined,
): ForeverClassEntry | undefined {
  if (!className) return undefined;
  return CLASS_BY_NAME.get(className.trim().toLowerCase());
}

export function getForeverSpecById(
  specId: number | null | undefined,
): ForeverSpecializationEntry | undefined {
  if (typeof specId !== "number") return undefined;
  return SPEC_BY_ID.get(specId);
}

export function getForeverSpecsForClass(
  classIdOrName: number | string | null | undefined,
): readonly ForeverSpecializationEntry[] {
  const cls =
    typeof classIdOrName === "number"
      ? getForeverClassById(classIdOrName)
      : getForeverClassByName(classIdOrName);
  return cls?.specializations ?? [];
}

/**
 * Resolves a specialization unambiguously using official specId first,
 * falling back to (classId/className, specName) when reading stored text snapshots.
 */
export function getForeverSpecForClass(
  classIdOrName: number | string | null | undefined,
  specName: string | null | undefined,
  specId?: number | null,
): ForeverSpecializationEntry | undefined {
  if (typeof specId === "number") {
    const byId = getForeverSpecById(specId);
    if (byId) return byId;
  }

  if (!specName) return undefined;
  const cls =
    typeof classIdOrName === "number"
      ? getForeverClassById(classIdOrName)
      : getForeverClassByName(classIdOrName);
  if (!cls) return undefined;

  const normalized = specName.trim().toLowerCase();
  const exact = cls.specializations.find(
    (s) => s.name.toLowerCase() === normalized,
  );
  if (exact) return exact;

  const aliasId = CLASS_SPEC_SHORTHAND_ALIASES[cls.id]?.[normalized];
  return aliasId !== undefined ? getForeverSpecById(aliasId) : undefined;
}

export function requiresExplicitRoleSelection(input: {
  specId?: number | null;
  classId?: number | null;
  className?: string | null;
  specName?: string | null;
}): boolean {
  const resolved = getForeverSpecForClass(
    input.classId ?? input.className,
    input.specName,
    input.specId,
  );
  return Boolean(resolved?.requiresExplicitRoleSelection);
}
