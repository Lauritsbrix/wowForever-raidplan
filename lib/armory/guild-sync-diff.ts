export interface SyncedGuildMemberRecord {
  externalId: string;
  characterSlug: string;
  name: string;
  surname: string;
  level: number | null;
  classId: number | null;
  className: string;
  raceName: string | null;
  faction: string | null;
  rank: number;
}

export interface StoredGuildCharacterForSync {
  id: string;
  externalId: string;
  characterSlug: string;
  name: string;
  surname: string;
  level: number | null;
  className: string;
  blizzardRank: number | null;
  isRankEligible: boolean;
  inBlizzardGuild: boolean;
  ownerUserId: string | null;
}

export interface UpcomingRaidImpactRef {
  characterId: string;
  raidId: string;
  raidName: string;
  hasSignup: boolean;
  hasApprovedSlot: boolean;
  hasPendingReservation: boolean;
}

export interface SyncDiffEntry {
  externalId: string;
  characterId: string | null;
  name: string;
  surname: string;
  className: string;
  previousRank: number | null;
  newRank: number | null;
  previousSlug: string | null;
  newSlug: string | null;
  ownerUserId: string | null;
  renamed: boolean;
}

export interface GuildSyncDiffResult {
  newlyEligible: SyncDiffEntry[];
  lostEligibility: SyncDiffEntry[];
  leftGuild: SyncDiffEntry[];
  rankChanged: SyncDiffEntry[];
  metadataChanged: SyncDiffEntry[];
  unchangedCount: number;
  affectedUpcomingRaids: UpcomingRaidImpactRef[];
  requiresConfirmation: boolean;
}

/**
 * Pure, deterministic Blizzard guild roster diff engine.
 * - Matches strictly by stable Blizzard `externalId` so character renames never create duplicates.
 * - Flags `requiresConfirmation = true` whenever any character losing eligibility or leaving
 *   the Blizzard guild has an upcoming raid signup, approved roster slot, or pending reservation.
 */
export function computeGuildSyncDiff(input: {
  liveMembers: readonly SyncedGuildMemberRecord[];
  storedCharacters: readonly StoredGuildCharacterForSync[];
  eligibleRanks: ReadonlySet<number>;
  upcomingImpacts: readonly UpcomingRaidImpactRef[];
}): GuildSyncDiffResult {
  const storedByExternalId = new Map<string, StoredGuildCharacterForSync>();
  for (const ch of input.storedCharacters) {
    storedByExternalId.set(ch.externalId, ch);
  }

  const liveByExternalId = new Map<string, SyncedGuildMemberRecord>();
  for (const m of input.liveMembers) {
    liveByExternalId.set(m.externalId, m);
  }

  const newlyEligible: SyncDiffEntry[] = [];
  const lostEligibility: SyncDiffEntry[] = [];
  const leftGuild: SyncDiffEntry[] = [];
  const rankChanged: SyncDiffEntry[] = [];
  const metadataChanged: SyncDiffEntry[] = [];
  let unchangedCount = 0;

  const disqualifiedCharacterIds = new Set<string>();

  for (const live of input.liveMembers) {
    const isNowEligible = input.eligibleRanks.has(live.rank);
    const existing = storedByExternalId.get(live.externalId);

    if (!existing) {
      if (isNowEligible) {
        newlyEligible.push({
          externalId: live.externalId,
          characterId: null,
          name: live.name,
          surname: live.surname,
          className: live.className,
          previousRank: null,
          newRank: live.rank,
          previousSlug: null,
          newSlug: live.characterSlug,
          ownerUserId: null,
          renamed: false,
        });
      }
      continue;
    }

    const renamed =
      existing.characterSlug.toLowerCase() !== live.characterSlug.toLowerCase() ||
      existing.name !== live.name ||
      existing.surname !== live.surname;
    const rankDiff = existing.blizzardRank !== live.rank;
    const metaDiff =
      renamed ||
      existing.level !== live.level ||
      existing.className !== live.className ||
      !existing.inBlizzardGuild;

    const entry: SyncDiffEntry = {
      externalId: live.externalId,
      characterId: existing.id,
      name: live.name,
      surname: live.surname,
      className: live.className,
      previousRank: existing.blizzardRank,
      newRank: live.rank,
      previousSlug: existing.characterSlug,
      newSlug: live.characterSlug,
      ownerUserId: existing.ownerUserId,
      renamed,
    };

    if (!existing.isRankEligible && isNowEligible) {
      newlyEligible.push(entry);
    } else if (existing.isRankEligible && !isNowEligible) {
      lostEligibility.push(entry);
      disqualifiedCharacterIds.add(existing.id);
    } else if (rankDiff) {
      rankChanged.push(entry);
    } else if (metaDiff) {
      metadataChanged.push(entry);
    } else {
      unchangedCount += 1;
    }
  }

  for (const stored of input.storedCharacters) {
    if (!liveByExternalId.has(stored.externalId) && stored.inBlizzardGuild) {
      leftGuild.push({
        externalId: stored.externalId,
        characterId: stored.id,
        name: stored.name,
        surname: stored.surname,
        className: stored.className,
        previousRank: stored.blizzardRank,
        newRank: null,
        previousSlug: stored.characterSlug,
        newSlug: null,
        ownerUserId: stored.ownerUserId,
        renamed: false,
      });
      disqualifiedCharacterIds.add(stored.id);
    }
  }

  const affectedUpcomingRaids = input.upcomingImpacts.filter(
    (impact) =>
      disqualifiedCharacterIds.has(impact.characterId) &&
      (impact.hasSignup ||
        impact.hasApprovedSlot ||
        impact.hasPendingReservation),
  );

  return {
    newlyEligible,
    lostEligibility,
    leftGuild,
    rankChanged,
    metadataChanged,
    unchangedCount,
    affectedUpcomingRaids,
    requiresConfirmation: affectedUpcomingRaids.length > 0,
  };
}
