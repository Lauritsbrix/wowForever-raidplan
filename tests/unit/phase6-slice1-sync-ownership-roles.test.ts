import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  linkBlizzardGuildSchema,
  saveBlizzardRanksSchema,
} from "@/features/blizzard-guild/schemas";
import {
  officerReleaseOrReassignSchema,
  submitCharacterClaimSchema,
  updateCharacterSpecsAndRolesSchema,
} from "@/features/characters/schemas";
import { draftRaidRoster, type DraftSignupInput } from "@/lib/draft/engine";
import { resolveEffectiveSpecRole } from "@/lib/wow/spec-roles";

const MIGRATION_PATH = path.join(
  process.cwd(),
  "supabase/migrations/202612170001_phase6_guild_sync_ownership_roles.sql",
);

describe("Phase 6 Slice 1 migration security & OD-8/OD-9/OD-10 contracts", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf8");

  it("enforces forced RLS, SELECT-only authenticated grants, and zero anon access on all new tables", () => {
    for (const table of [
      "blizzard_guild_integrations",
      "blizzard_guild_ranks",
      "blizzard_guild_roster_members",
      "guild_notifications",
    ]) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`);
    }

    expect(sql).toContain("FROM PUBLIC, anon, authenticated;");
    expect(sql).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)\s+ON\s+TABLE[^;]*TO\s+authenticated/i);
    expect(sql).not.toMatch(/TO\s+anon\b/i);
    expect(sql).toContain("TO discord_bot_runtime, service_role;");
  });

  it("enforces 1-main-per-user, active Blizzard guild uniqueness, OD-10 B ownership release, and OD-4 B raid-start lock", () => {
    expect(sql).toContain("idx_characters_one_approved_main_per_user");
    expect(sql).toContain("idx_characters_one_pending_request_per_user");
    expect(sql).toContain("idx_blizzard_guild_unique_active_identity");
    expect(sql).toContain("SYNC_CONFIRMATION_REQUIRED");
    expect(sql).toContain("LINK_CHANGE_CONFIRMATION_REQUIRED");
    expect(sql).toContain("claim_status = 'released'");
    expect(sql).toContain("now() >= v_raid.start_at");
    expect(sql).toContain("signup_main_role");
    expect(sql).toContain("signup_off_role");
    // Must never bulk-insert roster cache rows into public.characters
    expect(sql).not.toMatch(/INSERT\s+INTO\s+public\.characters[\s\S]*FROM\s+tmp_incoming_roster/i);
  });
});

describe("Phase 6A manual role precedence, Feral Combat Tank/DPS & immutable signup roles", () => {
  it("gives confirmed manual role strict precedence over automatic detection across all classes", () => {
    // Manual override on Paladin (Retribution confirmed as Tank or Healer override)
    expect(
      resolveEffectiveSpecRole({
        confirmedRole: "tank",
        className: "Paladin",
        specName: "Retribution",
      }),
    ).toBe("tank");

    // Druid Feral Combat explicitly confirmed as Tank vs DPS
    expect(
      resolveEffectiveSpecRole({
        confirmedRole: "tank",
        className: "Druid",
        specName: "Feral Combat",
      }),
    ).toBe("tank");
    expect(
      resolveEffectiveSpecRole({
        confirmedRole: "dps",
        className: "Druid",
        specName: "Feral Combat",
      }),
    ).toBe("dps");

    // Without confirmedRole, Feral Combat returns null (never assumed)
    expect(
      resolveEffectiveSpecRole({
        confirmedRole: null,
        className: "Druid",
        specName: "Feral Combat",
      }),
    ).toBeNull();

    // Verified Paladin fallback works when confirmedRole is null
    expect(
      resolveEffectiveSpecRole({
        confirmedRole: null,
        className: "Paladin",
        specName: "Holy",
      }),
    ).toBe("healer");
  });

  it("drafts non-Paladin classes cleanly using their immutable signup snapshot roles (confirmedMainRole / confirmedOffRole)", () => {
    const signups: DraftSignupInput[] = [
      {
        signupId: "s1",
        userId: "u1",
        characterId: "c1",
        characterName: "Bear Druid",
        className: "Druid",
        mainSpec: "Feral Combat",
        offSpec: "Restoration",
        confirmedMainRole: "tank",
        confirmedOffRole: "healer",
        claimStatus: "approved",
        signupStatus: "going",
        allowOffspec: true,
        signedAt: "2026-12-16T10:00:00.000Z",
      },
      {
        signupId: "s2",
        userId: "u2",
        characterId: "c2",
        characterName: "Cat Druid",
        className: "Druid",
        mainSpec: "Feral Combat",
        offSpec: null,
        confirmedMainRole: "dps",
        confirmedOffRole: null,
        claimStatus: "approved",
        signupStatus: "going",
        allowOffspec: false,
        signedAt: "2026-12-16T10:01:00.000Z",
      },
      {
        signupId: "s3",
        userId: "u3",
        characterId: "c3",
        characterName: "Holy Priest",
        className: "Priest",
        mainSpec: "Holy",
        offSpec: "Shadow Magic",
        confirmedMainRole: "healer",
        confirmedOffRole: "dps",
        claimStatus: "approved",
        signupStatus: "going",
        allowOffspec: false,
        signedAt: "2026-12-16T10:02:00.000Z",
      },
    ];

    const draft = draftRaidRoster({
      raidSize: 10,
      constraints: {
        roleQuotas: { tank: 1, healer: 1, dps: 8 },
        classConstraints: {},
      },
      signups,
      lockedSlots: [],
    });

    const assigned = draft.slots.filter((s) => s.characterId !== null);
    expect(assigned).toHaveLength(3);
    expect(assigned.find((s) => s.characterId === "c1")?.assignedRole).toBe("tank");
    expect(assigned.find((s) => s.characterId === "c2")?.assignedRole).toBe("dps");
    expect(assigned.find((s) => s.characterId === "c3")?.assignedRole).toBe("healer");
    expect(draft.bench).toHaveLength(0);
  });
});

describe("Phase 6 Slice 1 Zod schemas", () => {
  const guildId = "11111111-1111-4111-8111-111111111111";
  const charId = "22222222-2222-4222-8222-222222222222";

  it("validates Blizzard guild link & rank settings payloads", () => {
    expect(
      linkBlizzardGuildSchema.safeParse({
        guildId,
        region: "eu",
        guildSlug: "Dusk Watch",
        confirmLinkChange: false,
      }).success,
    ).toBe(true);

    expect(
      saveBlizzardRanksSchema.safeParse({
        guildId,
        ranks: [
          { rankIndex: 0, label: "Guild Master", isEligible: true },
          { rankIndex: 2, label: "Raider", isEligible: true },
          { rankIndex: 5, label: "Alt", isEligible: false },
        ],
      }).success,
    ).toBe(true);
  });

  it("requires confirmed mainRole and offRole (when offSpec set) on character claims and role edits", () => {
    // Valid Feral Combat Tank claim with Restoration Healer off-spec
    expect(
      submitCharacterClaimSchema.safeParse({
        guildId,
        region: "eu",
        characterSlug: "wild-claw",
        mainSpec: "Feral Combat",
        mainRole: "tank",
        offSpec: "Restoration",
        offRole: "healer",
      }).success,
    ).toBe(true);

    // Rejects offSpec without offRole
    expect(
      submitCharacterClaimSchema.safeParse({
        guildId,
        region: "eu",
        characterSlug: "wild-claw",
        mainSpec: "Feral Combat",
        mainRole: "tank",
        offSpec: "Restoration",
      }).success,
    ).toBe(false);

    // Valid immediate role update
    expect(
      updateCharacterSpecsAndRolesSchema.safeParse({
        guildId,
        characterId: charId,
        mainSpec: "Feral Combat",
        mainRole: "dps",
        offSpec: "",
      }).success,
    ).toBe(true);

    // Valid officer release (null newOwnerUserId)
    expect(
      officerReleaseOrReassignSchema.safeParse({
        guildId,
        characterId: charId,
        newOwnerUserId: null,
      }).success,
    ).toBe(true);
  });
});
