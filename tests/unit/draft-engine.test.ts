import { describe, expect, it } from "vitest";
import {
  draftRaidRoster,
  validateRosterConstraints,
  type DraftLockedSlot,
  type DraftSignupInput,
  type RaidConstraints,
} from "@/lib/draft/engine";
import { resolveVerifiedSpecRole, type SpecRoleResolver } from "@/lib/wow/spec-roles";

// Test-only resolver used to test multi-role constraint matching cleanly without hardcoding unverified classes in production
const TEST_MULTI_CLASS_RESOLVER: SpecRoleResolver = (className, specName) => {
  if (!className || !specName) return null;
  const verified = resolveVerifiedSpecRole(className, specName);
  if (verified) return verified;
  const key = `${className.toLowerCase()}:${specName.toLowerCase()}`;
  const testMap: Record<string, "tank" | "healer" | "dps"> = {
    "testtank:prot": "tank",
    "testhealer:heal": "healer",
    "testdps:strike": "dps",
    "testflex:strike": "dps",
    "testflex:heal": "healer",
    "testflex:prot": "tank",
  };
  return testMap[key] ?? null;
};

function makeSignup(overrides: Partial<DraftSignupInput> & { id: string }): DraftSignupInput {
  return {
    signupId: overrides.id,
    userId: overrides.userId ?? `user-${overrides.id}`,
    characterId: overrides.characterId ?? `char-${overrides.id}`,
    characterName: overrides.characterName ?? `Player ${overrides.id}`,
    className: overrides.className ?? "Paladin",
    mainSpec: overrides.mainSpec ?? "Retribution",
    offSpec: overrides.offSpec ?? null,
    claimStatus: overrides.claimStatus ?? "approved",
    signupStatus: overrides.signupStatus ?? "going",
    allowOffspec: overrides.allowOffspec ?? false,
    signedAt: overrides.signedAt ?? "2026-12-15T18:00:00.000Z",
  };
}

describe("Deterministic raid draft engine (plan.md Section 6 — no weights, no ilvl)", () => {
  it("handles an empty roster cleanly with exact slot counts (10, 20, 40) and explicit unmet requirements", () => {
    for (const raidSize of [10, 20, 40] as const) {
      const result = draftRaidRoster({
        raidSize,
        constraints: {
          roleQuotas: { tank: 2, healer: 2, dps: raidSize - 4 },
          classConstraints: {},
        },
        signups: [],
        lockedSlots: [],
        specRoleResolver: resolveVerifiedSpecRole,
      });

      expect(result.slots).toHaveLength(raidSize);
      expect(result.slots.every((s) => s.characterId === null)).toBe(true);
      expect(result.unmetRequirements).toEqual(
        expect.arrayContaining([
          { type: "role_shortage", role: "tank", required: 2, assigned: 0, missing: 2 },
          { type: "role_shortage", role: "healer", required: 2, assigned: 0, missing: 2 },
          {
            type: "role_shortage",
            role: "dps",
            required: raidSize - 4,
            assigned: 0,
            missing: raidSize - 4,
          },
        ]),
      );
    }
  });

  it("avoids greedy DPS selection blocking a required healer via augmenting-path reassignment", () => {
    const constraints: RaidConstraints = {
      roleQuotas: { tank: 0, healer: 1, dps: 9 },
      classConstraints: {},
    };

    // Player 1 signed up FIRST with Main=Retribution (DPS) and accepted Off=Holy (Healer).
    // Player 2..10 signed up AFTER with Main=Retribution (DPS) only.
    const signups: DraftSignupInput[] = [
      makeSignup({
        id: "p01",
        mainSpec: "Retribution",
        offSpec: "Holy",
        allowOffspec: true,
        signedAt: "2026-12-15T18:00:00.000Z",
      }),
      ...Array.from({ length: 9 }, (_, i) =>
        makeSignup({
          id: `p${String(i + 2).padStart(2, "0")}`,
          mainSpec: "Retribution",
          offSpec: null,
          allowOffspec: false,
          signedAt: `2026-12-15T18:0${i + 1}:00.000Z`,
        }),
      ),
    ];

    const result = draftRaidRoster({
      raidSize: 10,
      constraints,
      signups,
      lockedSlots: [],
      specRoleResolver: resolveVerifiedSpecRole,
    });

    const filled = result.slots.filter((s) => s.characterId !== null);
    expect(filled).toHaveLength(10);
    expect(result.unmetRequirements).toEqual([]);

    // Player 1 MUST shift to accepted off-spec Holy so all 10 slots fill
    const p1Slot = filled.find((s) => s.characterId === "char-p01");
    expect(p1Slot?.assignedSpec).toBe("Holy");
    expect(p1Slot?.assignedRole).toBe("healer");
    expect(p1Slot?.usedOffspec).toBe(true);
  });

  it("never assigns off-spec without explicit allowOffspec consent and leaves missing healer slot empty", () => {
    const signups: DraftSignupInput[] = [
      makeSignup({
        id: "p01",
        mainSpec: "Retribution",
        offSpec: "Holy",
        allowOffspec: false,
        signedAt: "2026-12-15T18:00:00.000Z",
      }),
      makeSignup({
        id: "p02",
        mainSpec: "Retribution",
        offSpec: null,
        allowOffspec: false,
        signedAt: "2026-12-15T18:01:00.000Z",
      }),
    ];

    const result = draftRaidRoster({
      raidSize: 10,
      constraints: {
        roleQuotas: { tank: 0, healer: 1, dps: 9 },
        classConstraints: {},
      },
      signups,
      lockedSlots: [],
      specRoleResolver: resolveVerifiedSpecRole,
    });

    const healers = result.slots.filter((s) => s.assignedRole === "healer");
    expect(healers).toHaveLength(0);
    expect(result.unmetRequirements).toEqual(
      expect.arrayContaining([
        { type: "role_shortage", role: "healer", required: 1, assigned: 0, missing: 1 },
      ]),
    );
  });

  it("is 100% deterministic regardless of input order, breaking ties by signedAt then stable ID", () => {
    const signups: DraftSignupInput[] = Array.from({ length: 14 }, (_, i) =>
      makeSignup({
        id: `p${String(i + 1).padStart(2, "0")}`,
        signedAt:
          i < 4
            ? "2026-12-15T18:00:00.000Z" // identical timestamp -> stable ID breaks tie
            : `2026-12-15T18:${String(i).padStart(2, "0")}:00.000Z`,
      }),
    );

    const reversed = [...signups].reverse();

    const runA = draftRaidRoster({
      raidSize: 10,
      constraints: { roleQuotas: null, classConstraints: {} },
      signups,
      lockedSlots: [],
      specRoleResolver: resolveVerifiedSpecRole,
    });
    const runB = draftRaidRoster({
      raidSize: 10,
      constraints: { roleQuotas: null, classConstraints: {} },
      signups: reversed,
      lockedSlots: [],
      specRoleResolver: resolveVerifiedSpecRole,
    });

    expect(runA.slots.map((s) => s.characterId)).toEqual(
      runB.slots.map((s) => s.characterId),
    );
    expect(runA.slots.map((s) => s.characterId)).toEqual([
      "char-p01",
      "char-p02",
      "char-p03",
      "char-p04",
      "char-p05",
      "char-p06",
      "char-p07",
      "char-p08",
      "char-p09",
      "char-p10",
    ]);
    expect(runA.bench).toHaveLength(4);
    expect(runA.bench.every((b) => b.reason === "raid_full")).toBe(true);
  });

  it("enforces at most one slot per Discord user, respects locked slots, and excludes tentative/unapproved from auto-draft", () => {
    const locked: DraftLockedSlot[] = [
      {
        slotIndex: 5,
        characterId: "char-locked",
        userId: "user-shared",
        characterName: "Locked Tank",
        className: "Paladin",
        mainSpec: "Protection",
        offSpec: null,
        assignedSpec: "Protection",
        assignedRole: "tank",
      },
    ];

    const signups: DraftSignupInput[] = [
      // Same Discord user with an alt character -> MUST NOT get a second slot
      makeSignup({
        id: "alt-of-locked",
        userId: "user-shared",
        characterId: "char-alt",
        mainSpec: "Retribution",
      }),
      // Tentative -> reserve on bench
      makeSignup({
        id: "tentative-1",
        signupStatus: "tentative",
      }),
      // Pending claim -> not eligible
      makeSignup({
        id: "pending-1",
        claimStatus: "pending",
      }),
      // Eligible going character
      makeSignup({
        id: "ok-1",
        mainSpec: "Retribution",
      }),
    ];

    const result = draftRaidRoster({
      raidSize: 10,
      constraints: { roleQuotas: null, classConstraints: {} },
      signups,
      lockedSlots: locked,
      specRoleResolver: resolveVerifiedSpecRole,
    });

    expect(result.slots[5]?.characterId).toBe("char-locked");
    expect(result.slots[5]?.locked).toBe(true);
    const assignedUsers = result.slots
      .map((s) => s.userId)
      .filter((u): u is string => u !== null);
    expect(new Set(assignedUsers).size).toBe(assignedUsers.length);
    expect(assignedUsers).toEqual(["user-ok-1", "user-shared"]);

    expect(result.bench).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          characterId: "char-alt",
          reason: "user_already_assigned",
        }),
        expect.objectContaining({
          characterId: "char-tentative-1",
          reason: "tentative_reserve",
        }),
        expect.objectContaining({
          characterId: "char-pending-1",
          reason: "character_not_approved",
        }),
      ]),
    );
  });

  it("isolates unverified Forever class/spec mappings cleanly (benches with unverified_spec_role when role quotas are active, allows filling when no role quotas)", () => {
    const unverifiedWarrior = makeSignup({
      id: "w1",
      className: "Warrior",
      mainSpec: "Arms",
    });

    const withQuotas = draftRaidRoster({
      raidSize: 10,
      constraints: {
        roleQuotas: { tank: 2, healer: 2, dps: 6 },
        classConstraints: {},
      },
      signups: [unverifiedWarrior],
      lockedSlots: [],
      specRoleResolver: resolveVerifiedSpecRole,
    });
    expect(withQuotas.slots.every((s) => s.characterId === null)).toBe(true);
    expect(withQuotas.bench[0]?.reason).toBe("unverified_spec_role");

    const withoutQuotas = draftRaidRoster({
      raidSize: 10,
      constraints: { roleQuotas: null, classConstraints: {} },
      signups: [unverifiedWarrior],
      lockedSlots: [],
      specRoleResolver: resolveVerifiedSpecRole,
    });
    expect(withoutQuotas.slots[0]?.characterId).toBe("char-w1");
    expect(withoutQuotas.slots[0]?.assignedRole).toBeNull();
  });

  it("enforces class min and max constraints and validates manual constraint breaks", () => {
    const signups: DraftSignupInput[] = [
      // 3 testdps signed up earlier
      makeSignup({
        id: "d1",
        className: "TestDPS",
        mainSpec: "Strike",
        signedAt: "2026-12-15T18:00:00.000Z",
      }),
      makeSignup({
        id: "d2",
        className: "TestDPS",
        mainSpec: "Strike",
        signedAt: "2026-12-15T18:01:00.000Z",
      }),
      makeSignup({
        id: "d3",
        className: "TestDPS",
        mainSpec: "Strike",
        signedAt: "2026-12-15T18:02:00.000Z",
      }),
      // 2 Paladins signed up later
      makeSignup({
        id: "p1",
        className: "Paladin",
        mainSpec: "Retribution",
        signedAt: "2026-12-15T18:10:00.000Z",
      }),
      makeSignup({
        id: "p2",
        className: "Paladin",
        mainSpec: "Holy",
        signedAt: "2026-12-15T18:11:00.000Z",
      }),
    ];

    const constraints: RaidConstraints = {
      roleQuotas: { tank: 0, healer: 1, dps: 9 },
      classConstraints: {
        testdps: { max: 2 },
        paladin: { min: 2, max: 3 },
      },
    };

    const result = draftRaidRoster({
      raidSize: 10,
      constraints,
      signups,
      lockedSlots: [],
      specRoleResolver: TEST_MULTI_CLASS_RESOLVER,
    });

    const assignedTestDps = result.slots.filter(
      (s) => s.className?.toLowerCase() === "testdps",
    );
    const assignedPaladins = result.slots.filter(
      (s) => s.className?.toLowerCase() === "paladin",
    );

    expect(assignedTestDps).toHaveLength(2);
    expect(assignedPaladins).toHaveLength(2);
    expect(result.bench).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          characterId: "char-d3",
          reason: "class_max_reached",
        }),
      ]),
    );

    // Manual validation flags warnings cleanly when roster has open slots or unmet class min
    const validation = validateRosterConstraints(10, constraints, result.slots);
    expect(validation.hardErrors).toEqual([]);
    expect(validation.warnings.some((w) => w.includes("DPS"))).toBe(true);
  });
});
