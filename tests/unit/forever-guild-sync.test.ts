import { describe, expect, it, vi } from "vitest";
import {
  computeGuildSyncDiff,
  type StoredGuildCharacterForSync,
} from "@/lib/armory/guild-sync-diff";
import { createArmoryProvider, parseGuildSlug } from "@/lib/armory/provider";
import { FOREVER_CLASSES } from "@/lib/wow/forever-catalog";

function buildSynthetic306Roster() {
  const rankDistribution = [
    { rank: 0, count: 1 },
    { rank: 1, count: 14 },
    { rank: 2, count: 87 },
    { rank: 3, count: 81 },
    { rank: 5, count: 123 }, // intentionally skips rank 4
  ];
  const members: unknown[] = [];
  let seq = 1;
  for (const { rank, count } of rankDistribution) {
    for (let i = 0; i < count; i++) {
      const cls = FOREVER_CLASSES[(seq - 1) % FOREVER_CLASSES.length]!;
      members.push({
        rank,
        character: {
          key: { href: `https://eu.api.blizzard.com/profile/wow/character/hero${seq}-blade` },
          name: `Hero${seq}`,
          surname: "Blade",
          slug: `hero${seq}-blade`,
          id: 500000 + seq,
          level: 60,
          playable_class: { id: cls.id },
          playable_race: { id: 1, name: "Human" },
          faction: { type: "ALLIANCE", name: "Alliance" },
        },
      });
      seq += 1;
    }
  }
  return members;
}

describe("Blizzard Forever Guild API adapter & safety guards", () => {
  it("validates guild slugs and rejects URLs or path traversal", () => {
    expect(parseGuildSlug("Dusk Watch")).toEqual({ ok: true, slug: "dusk-watch" });
    expect(parseGuildSlug("https://example.com/guild").ok).toBe(false);
    expect(parseGuildSlug("../evil").ok).toBe(false);
    expect(parseGuildSlug("a").ok).toBe(false);
  });

  it("fetches a 306-character roster across all 9 classes and non-contiguous ranks without per-character spec calls", async () => {
    const rawMembers = buildSynthetic306Roster();
    const calls: string[] = [];

    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://oauth.battle.net/token") {
        return new Response(
          JSON.stringify({ access_token: "tok", expires_in: 3600 }),
          { status: 200 },
        );
      }
      if (
        url ===
        "https://eu.api.blizzard.com/data/wow/guild/dusk-watch?namespace=profile-forever-eu&locale=en_GB"
      ) {
        return new Response(
          JSON.stringify({
            id: 777123,
            name: "Dusk Watch",
            faction: { name: "Alliance" },
            member_count: 306,
          }),
          { status: 200 },
        );
      }
      if (
        url ===
        "https://eu.api.blizzard.com/data/wow/guild/dusk-watch/roster?namespace=profile-forever-eu&locale=en_GB"
      ) {
        return new Response(JSON.stringify({ members: rawMembers }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const provider = createArmoryProvider({
      clientId: "cid",
      clientSecret: "csec",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const snap = await provider.fetchVerifiedGuildSnapshot({
      region: "eu",
      guildSlug: "Dusk Watch",
    });

    expect(snap.ok).toBe(true);
    if (!snap.ok) return;

    expect(snap.data.guild.externalId).toBe("777123");
    expect(snap.data.guild.name).toBe("Dusk Watch");
    expect(snap.data.members).toHaveLength(306);
    expect(snap.data.rankCounts).toEqual({
      0: 1,
      1: 14,
      2: 87,
      3: 81,
      5: 123,
    });
    expect(snap.data.rankCounts[4]).toBeUndefined();
    expect(new Set(snap.data.members.map((m) => m.className)).size).toBe(9);
    // Must never invoke individual /specializations or /equipment calls during guild sync
    expect(calls.some((u) => u.includes("specializations"))).toBe(false);
    expect(calls.some((u) => u.includes("equipment"))).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it("rejects empty, truncated, or malformed roster payloads to prevent mass character removal", async () => {
    const providerForPayload = (guildCount: number, rosterBody: unknown) =>
      createArmoryProvider({
        clientId: "cid",
        clientSecret: "csec",
        fetchImpl: (async (input: string | URL) => {
          const url = String(input);
          if (url.includes("oauth.battle.net")) {
            return new Response(
              JSON.stringify({ access_token: "tok", expires_in: 3600 }),
              { status: 200 },
            );
          }
          if (url.includes("/roster")) {
            return new Response(JSON.stringify(rosterBody), { status: 200 });
          }
          return new Response(
            JSON.stringify({ id: 1, name: "Test", member_count: guildCount }),
            { status: 200 },
          );
        }) as unknown as typeof fetch,
      });

    const emptyRes = await providerForPayload(100, {
      members: [],
    }).fetchVerifiedGuildSnapshot({ region: "eu", guildSlug: "test-guild" });
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) expect(emptyRes.code).toBe("incomplete_roster");

    const truncatedRes = await providerForPayload(100, {
      members: buildSynthetic306Roster().slice(0, 20),
    }).fetchVerifiedGuildSnapshot({ region: "eu", guildSlug: "test-guild" });
    expect(truncatedRes.ok).toBe(false);
    if (!truncatedRes.ok) expect(truncatedRes.code).toBe("incomplete_roster");

    const malformedRes = await providerForPayload(1, {
      members: [{ rank: "invalid" }],
    }).fetchVerifiedGuildSnapshot({ region: "eu", guildSlug: "test-guild" });
    expect(malformedRes.ok).toBe(false);
    if (!malformedRes.ok) expect(malformedRes.code).toBe("invalid_payload");
  });
});

describe("Pure Guild Sync Diff Engine", () => {
  const storedBase: StoredGuildCharacterForSync[] = [
    {
      id: "char-1",
      externalId: "1001",
      characterSlug: "old-name",
      name: "Old",
      surname: "Name",
      level: 60,
      className: "Paladin",
      blizzardRank: 2,
      isRankEligible: true,
      inBlizzardGuild: true,
      ownerUserId: "user-1",
    },
    {
      id: "char-2",
      externalId: "1002",
      characterSlug: "demoted-raider",
      name: "Demoted",
      surname: "Raider",
      level: 60,
      className: "Warrior",
      blizzardRank: 2,
      isRankEligible: true,
      inBlizzardGuild: true,
      ownerUserId: "user-2",
    },
    {
      id: "char-3",
      externalId: "1003",
      characterSlug: "departed-mage",
      name: "Departed",
      surname: "Mage",
      level: 60,
      className: "Mage",
      blizzardRank: 2,
      isRankEligible: true,
      inBlizzardGuild: true,
      ownerUserId: "user-3",
    },
    {
      id: "char-4",
      externalId: "1004",
      characterSlug: "promoted-alt",
      name: "Promoted",
      surname: "Alt",
      level: 60,
      className: "Priest",
      blizzardRank: 5,
      isRankEligible: false,
      inBlizzardGuild: true,
      ownerUserId: null,
    },
  ];

  it("tracks renames by stable externalId, rank eligibility changes, departures, and upcoming raid confirmation requirement", () => {
    const diff = computeGuildSyncDiff({
      eligibleRanks: new Set([0, 1, 2]),
      storedCharacters: storedBase,
      liveMembers: [
        // Renamed character with same stable externalId 1001
        {
          externalId: "1001",
          characterSlug: "new-name",
          name: "New",
          surname: "Name",
          level: 60,
          classId: 2,
          className: "Paladin",
          raceName: "Human",
          faction: "Alliance",
          rank: 2,
        },
        // Lost eligibility (rank 2 -> 5)
        {
          externalId: "1002",
          characterSlug: "demoted-raider",
          name: "Demoted",
          surname: "Raider",
          level: 60,
          classId: 1,
          className: "Warrior",
          raceName: "Human",
          faction: "Alliance",
          rank: 5,
        },
        // Promoted into eligible rank (rank 5 -> 2)
        {
          externalId: "1004",
          characterSlug: "promoted-alt",
          name: "Promoted",
          surname: "Alt",
          level: 60,
          classId: 5,
          className: "Priest",
          raceName: "Dwarf",
          faction: "Alliance",
          rank: 2,
        },
        // Brand new eligible member (imported as unclaimed)
        {
          externalId: "1005",
          characterSlug: "fresh-druid",
          name: "Fresh",
          surname: "Druid",
          level: 60,
          classId: 11,
          className: "Druid",
          raceName: "Night Elf",
          faction: "Alliance",
          rank: 2,
        },
      ],
      upcomingImpacts: [
        {
          characterId: "char-2",
          raidId: "raid-1",
          raidName: "Hyjal Summit",
          hasSignup: true,
          hasApprovedSlot: true,
          hasPendingReservation: false,
        },
      ],
    });

    expect(diff.metadataChanged).toHaveLength(1);
    expect(diff.metadataChanged[0]?.externalId).toBe("1001");
    expect(diff.metadataChanged[0]?.renamed).toBe(true);

    expect(diff.lostEligibility.map((e) => e.externalId)).toEqual(["1002"]);
    expect(diff.leftGuild.map((e) => e.externalId)).toEqual(["1003"]);
    expect(diff.newlyEligible.map((e) => e.externalId)).toEqual(["1004", "1005"]);
    expect(diff.affectedUpcomingRaids).toHaveLength(1);
    expect(diff.requiresConfirmation).toBe(true);
  });

  it("is idempotent on repeated unchanged syncs and does not require confirmation when no upcoming raids are impacted", () => {
    const diff = computeGuildSyncDiff({
      eligibleRanks: new Set([0, 1, 2]),
      storedCharacters: [storedBase[0]!],
      liveMembers: [
        {
          externalId: "1001",
          characterSlug: "old-name",
          name: "Old",
          surname: "Name",
          level: 60,
          classId: 2,
          className: "Paladin",
          raceName: "Human",
          faction: "Alliance",
          rank: 2,
        },
      ],
      upcomingImpacts: [],
    });

    expect(diff.unchangedCount).toBe(1);
    expect(diff.newlyEligible).toHaveLength(0);
    expect(diff.lostEligibility).toHaveLength(0);
    expect(diff.leftGuild).toHaveLength(0);
    expect(diff.requiresConfirmation).toBe(false);
  });
});
