export const RAID_TYPE_IDS = [
  "barrow_deeps",
  "hyjal_summit",
  "onyxias_lair",
] as const;

export type RaidTypeId = (typeof RAID_TYPE_IDS)[number];
export type RaidSize = 10 | 20 | 40;

export interface RaidCatalogEntry {
  readonly id: RaidTypeId;
  readonly name: string;
  readonly size: RaidSize;
  readonly groupSize: 5;
  readonly groups: 2 | 4 | 8;
}

export const RAID_CATALOG: readonly RaidCatalogEntry[] = [
  {
    id: "barrow_deeps",
    name: "Barrow Deeps",
    size: 10,
    groupSize: 5,
    groups: 2,
  },
  {
    id: "hyjal_summit",
    name: "Hyjal Summit",
    size: 20,
    groupSize: 5,
    groups: 4,
  },
  {
    id: "onyxias_lair",
    name: "Onyxia's Lair",
    size: 40,
    groupSize: 5,
    groups: 8,
  },
] as const;

export function getRaidCatalogEntry(
  raidTypeId: string,
): RaidCatalogEntry | null {
  return RAID_CATALOG.find((entry) => entry.id === raidTypeId) ?? null;
}

export function isValidRaidSize(size: number): size is RaidSize {
  return size === 10 || size === 20 || size === 40;
}
