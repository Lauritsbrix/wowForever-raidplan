import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  draftRaidRoster,
  currentRosterBench,
  moveBenchPlayerToSlot,
  moveSlotToBench,
  moveOrSwapRosterSlots,
  type DraftRosterSlot,
  type DraftSignupInput,
  type RaidGroupBlueprint,
} from "@/lib/draft/engine";
import {
  computeReadinessIndicator,
  resolvePersonalConsumes,
  type ConsumeRuleInput,
} from "@/lib/consumes/engine";
import {
  createConsumeTemplateSchema,
  updateConsumeTemplateSchema,
} from "@/features/consumes/schemas";
import { saveRaidGroupBlueprintSchema } from "@/features/raids/schemas";

const SLICE2_MIGRATION_PATH = path.resolve(
  process.cwd(),
  "supabase/migrations/202612170003_phase6_slice2_builder_consumes_and_claims.sql",
);

const GUILD_ID = "11111111-1111-4111-8111-111111111111";
const TEMPLATE_ID = "22222222-2222-4222-8222-222222222222";

function makeSignup(
  idx: number,
  overrides: Partial<DraftSignupInput> = {},
): DraftSignupInput {
  const padded = String(idx).padStart(3, "0");
  return {
    signupId: `signup-${padded}`,
    userId: `user-${padded}`,
    characterId: `char-${padded}`,
    characterName: `Raider ${padded}`,
    className: "Warrior",
    mainSpec: "Arms",
    offSpec: null,
    confirmedMainRole: "dps",
    confirmedOffRole: null,
    claimStatus: "approved",
    signupStatus: "going",
    allowOffspec: false,
    signedAt: new Date(Date.UTC(2026, 11, 17, 10, idx)).toISOString(),
    ...overrides,
  };
}

describe("Phase 6 Slice 2 migration security & contract invariants", () => {
  const sql = readFileSync(SLICE2_MIGRATION_PATH, "utf8");

  it("never inserts actor_user_id into public.audit_log", () => {
    expect(sql).not.toMatch(/INSERT INTO public\.audit_log\s*\([^)]*actor_user_id/i);
    expect(sql).toMatch(/INSERT INTO public\.audit_log\s*\(guild_id,\s*actor_id,/i);
  });

  it("removes automatic staff approval from legacy register_guild_character", () => {
    const fnStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.register_guild_character(");
    const fnEnd = sql.indexOf("CREATE OR REPLACE FUNCTION public.review_character_claim(");
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const body = sql.slice(fnStart, fnEnd);

    expect(body).not.toMatch(/CASE\s+WHEN\s+v_is_staff\s+THEN\s+'approved'/i);
    expect(body).toContain("'pending'::public.character_claim_status");
    expect(body).not.toContain("v_is_staff");
  });

  it("blocks self-approval in review_character_claim and self-assignment in officer_release_or_reassign_character", () => {
    expect(sql).toContain("IF p_decision = 'approved' AND v_target.user_id = v_reviewer_id THEN");
    expect(sql).toContain("Self-approval is not permitted");
    expect(sql).toContain("IF p_new_owner_user_id IS NOT NULL AND p_new_owner_user_id = v_actor_id THEN");
    expect(sql).toContain("Self-assignment is not permitted");
    expect(sql).toContain("IF v_char.claim_status <> 'approved' THEN");
  });

  it("enforces forced RLS and least-privilege grants on raid_group_blueprints and all RPCs", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.raid_group_blueprints");
    expect(sql).toContain("ALTER TABLE public.raid_group_blueprints ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("ALTER TABLE public.raid_group_blueprints FORCE ROW LEVEL SECURITY;");
    expect(sql).toContain("REVOKE ALL ON TABLE public.raid_group_blueprints FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT SELECT ON TABLE public.raid_group_blueprints TO authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.upsert_raid_group_blueprint");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.update_consume_template");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS placement_source text NOT NULL DEFAULT 'auto'");
    expect(sql).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)\s+ON\s+TABLE\s+public\.raid_group_blueprints\s+TO\s+(anon|authenticated|PUBLIC)/i);
  });
});

describe("Phase 6 Slice 2 Visual Raid Builder — slot moves, swaps, redraft modes & soft group blueprints", () => {
  it("moves to empty slot, swaps occupied slots, replaces from bench, and benches a rostered player", () => {
    const baseSlots: DraftRosterSlot[] = Array.from({ length: 10 }, (_, idx) => ({
      slotIndex: idx,
      groupIndex: Math.floor(idx / 5),
      characterId: null,
      userId: null,
      characterName: null,
      className: null,
      mainSpec: null,
      offSpec: null,
      assignedSpec: null,
      assignedRole: null,
      usedOffspec: false,
      locked: false,
      placementSource: "auto",
    }));

    const s1 = makeSignup(1, { characterName: "Tank Alpha", className: "Warrior", mainSpec: "Protection", confirmedMainRole: "tank" });
    const s2 = makeSignup(2, { characterName: "Heal Beta", className: "Priest", mainSpec: "Holy", confirmedMainRole: "healer" });
    const s3 = makeSignup(3, { characterName: "DPS Gamma", className: "Mage", mainSpec: "Frost", confirmedMainRole: "dps" });

    // Place s1 into slot 0 and s2 into slot 5
    const afterPlace1 = moveBenchPlayerToSlot(baseSlots, s1, 0, "Protection", "tank");
    const afterPlace2 = moveBenchPlayerToSlot(afterPlace1, s2, 5, "Holy", "healer");
    expect(afterPlace2[0]?.characterId).toBe(s1.characterId);
    expect(afterPlace2[0]?.placementSource).toBe("manual");
    expect(afterPlace2[0]?.locked).toBe(false);
    expect(afterPlace2[5]?.characterId).toBe(s2.characterId);

    // Move s1 to empty slot 1
    const afterMoveEmpty = moveOrSwapRosterSlots(afterPlace2, 0, 1);
    expect(afterMoveEmpty[0]?.characterId).toBeNull();
    expect(afterMoveEmpty[1]?.characterId).toBe(s1.characterId);
    expect(afterMoveEmpty[1]?.placementSource).toBe("manual");

    // Swap s1 (slot 1) with s2 (slot 5) across groups
    const afterSwap = moveOrSwapRosterSlots(afterMoveEmpty, 1, 5);
    expect(afterSwap[1]?.characterId).toBe(s2.characterId);
    expect(afterSwap[1]?.groupIndex).toBe(0);
    expect(afterSwap[1]?.placementSource).toBe("manual");
    expect(afterSwap[5]?.characterId).toBe(s1.characterId);
    expect(afterSwap[5]?.groupIndex).toBe(1);
    expect(afterSwap[5]?.placementSource).toBe("manual");

    // Replace rostered s2 (slot 1) with benched s3 -> s2 automatically displaced to bench
    const afterReplace = moveBenchPlayerToSlot(afterSwap, s3, 1, "Frost", "dps");
    expect(afterReplace[1]?.characterId).toBe(s3.characterId);
    expect(afterReplace.some((s) => s.characterId === s2.characterId)).toBe(false);

    // Move rostered s1 (slot 5) to bench
    const afterBench = moveSlotToBench(afterReplace, 5);
    expect(afterBench[5]?.characterId).toBeNull();
    expect(afterBench[5]?.placementSource).toBe("auto");
  });

  it("supports Redraft: Preserve Manual Placements vs Rebuild Entire Draft and reports conflicts", () => {
    const signups: DraftSignupInput[] = [
      makeSignup(1, { characterName: "Tank One", className: "Warrior", mainSpec: "Protection", confirmedMainRole: "tank" }),
      makeSignup(2, { characterName: "Healer One", className: "Priest", mainSpec: "Holy", confirmedMainRole: "healer" }),
      makeSignup(3, { characterName: "Mage Manual", className: "Mage", mainSpec: "Fire", confirmedMainRole: "dps" }),
      makeSignup(4, { characterName: "Declined Manual", className: "Rogue", mainSpec: "Combat", confirmedMainRole: "dps", signupStatus: "declined" }),
    ];

    // Preserve manual placements: Mage Manual at slot 7 stays at slot 7; Declined Manual at slot 8 produces a conflict
    const preserved = draftRaidRoster({
      raidSize: 10,
      constraints: { roleQuotas: null, classConstraints: {} },
      signups,
      lockedSlots: [],
      manualPlacements: [
        {
          slotIndex: 7,
          characterId: signups[2]!.characterId,
          userId: signups[2]!.userId,
          characterName: signups[2]!.characterName,
          className: signups[2]!.className,
          mainSpec: signups[2]!.mainSpec,
          offSpec: null,
          assignedSpec: "Fire",
          assignedRole: "dps",
        },
        {
          slotIndex: 8,
          characterId: signups[3]!.characterId,
          userId: signups[3]!.userId,
          characterName: signups[3]!.characterName,
          className: signups[3]!.className,
          mainSpec: signups[3]!.mainSpec,
          offSpec: null,
          assignedSpec: "Combat",
          assignedRole: "dps",
        },
      ],
    });

    expect(preserved.slots[7]?.characterId).toBe(signups[2]!.characterId);
    expect(preserved.slots[7]?.placementSource).toBe("manual");
    expect(preserved.slots[7]?.locked).toBe(false);
    expect(preserved.slots[8]?.characterId).toBeNull();
    expect(preserved.manualPlacementConflicts).toHaveLength(1);
    expect(preserved.manualPlacementConflicts[0]?.characterName).toBe("Declined Manual");

    // Rebuild entire draft: ignores manual placements and places deterministically from slot 0
    const rebuilt = draftRaidRoster({
      raidSize: 10,
      constraints: { roleQuotas: null, classConstraints: {} },
      signups,
      lockedSlots: [],
      manualPlacements: [],
    });

    expect(rebuilt.slots[0]?.characterId).toBe(signups[0]!.characterId);
    expect(rebuilt.slots[7]?.characterId).toBeNull();
    expect(rebuilt.slots.every((s) => s.placementSource === "auto")).toBe(true);
    expect(rebuilt.slots.every((s) => s.locked === false)).toBe(true);
  });

  it("applies saved group blueprints as soft placement constraints without forcing off-spec (OD-1 A, OD-2 A)", () => {
    // 10-player Barrow Deeps: 2 tanks, 2 healers, 6 DPS (including 2 Shamans, 2 Mages, 2 Warriors)
    // Blueprint wants Group 2 (slots 5..9) to hold Mages & Healers, Group 1 (slots 0..4) Tanks & Warriors/Shamans.
    // Note: Warrior 3 has off-spec Protection (Tank) with allowOffspec=true, but Tank quota is ALREADY met by 2 main-spec tanks.
    // Blueprint MUST NOT switch Warrior 3 to off-spec solely for group synergy (OD-2 A)!
    const signups: DraftSignupInput[] = [
      makeSignup(1, { characterName: "Tank A", className: "Warrior", mainSpec: "Protection", confirmedMainRole: "tank" }),
      makeSignup(2, { characterName: "Tank B", className: "Paladin", mainSpec: "Protection", confirmedMainRole: "tank" }),
      makeSignup(3, { characterName: "Heal A", className: "Priest", mainSpec: "Holy", confirmedMainRole: "healer" }),
      makeSignup(4, { characterName: "Heal B", className: "Druid", mainSpec: "Restoration", confirmedMainRole: "healer" }),
      makeSignup(5, { characterName: "Mage A", className: "Mage", mainSpec: "Frost", confirmedMainRole: "dps" }),
      makeSignup(6, { characterName: "Mage B", className: "Mage", mainSpec: "Fire", confirmedMainRole: "dps" }),
      makeSignup(7, { characterName: "Shaman A", className: "Shaman", mainSpec: "Enhancement", confirmedMainRole: "dps" }),
      makeSignup(8, { characterName: "Shaman B", className: "Shaman", mainSpec: "Elemental", confirmedMainRole: "dps" }),
      makeSignup(9, {
        characterName: "Warrior Flex",
        className: "Warrior",
        mainSpec: "Fury",
        offSpec: "Protection",
        confirmedMainRole: "dps",
        confirmedOffRole: "tank",
        allowOffspec: true,
      }),
      makeSignup(10, { characterName: "Rogue A", className: "Rogue", mainSpec: "Combat", confirmedMainRole: "dps" }),
    ];

    const blueprint: RaidGroupBlueprint = {
      raidTypeId: "barrow_deeps",
      groups: [
        {
          groupIndex: 0,
          label: "Melee & Tanks",
          slots: [
            { role: "tank", className: "Warrior" },
            { role: "tank", className: "Paladin" },
            { role: "dps", className: "Shaman" },
            { role: "dps", className: "Warrior" },
            { role: "dps", className: "Rogue" },
          ],
        },
        {
          groupIndex: 1,
          label: "Casters & Healers",
          slots: [
            { role: "healer", className: "Priest" },
            { role: "healer", className: "Druid" },
            { role: "dps", className: "Mage" },
            { role: "dps", className: "Mage" },
            { role: "dps", className: "Shaman" },
          ],
        },
      ],
    };

    const result = draftRaidRoster({
      raidSize: 10,
      constraints: {
        roleQuotas: { tank: 2, healer: 2, dps: 6 },
        classConstraints: {},
      },
      signups,
      lockedSlots: [],
      groupBlueprint: blueprint,
    });

    // All 10 placed cleanly; Warrior Flex stayed main-spec DPS (OD-2 A)
    const warriorFlexSlot = result.slots.find((s) => s.characterName === "Warrior Flex");
    expect(warriorFlexSlot?.usedOffspec).toBe(false);
    expect(warriorFlexSlot?.assignedRole).toBe("dps");

    // Group 1 (slots 0..4) received Tanks, Warrior, Rogue, Shaman
    expect(result.slots[0]?.className).toBe("Warrior");
    expect(result.slots[0]?.assignedRole).toBe("tank");
    expect(result.slots[1]?.className).toBe("Paladin");
    expect(result.slots[1]?.assignedRole).toBe("tank");

    // Group 2 (slots 5..9) received Healers and both Mages
    const group2Classes = result.slots.slice(5, 10).map((s) => s.className);
    expect(group2Classes.filter((c) => c === "Mage")).toHaveLength(2);
    expect(group2Classes).toContain("Priest");
    expect(group2Classes).toContain("Druid");
  });

  it("handles a full 40-player Onyxia's Lair roster + 20-player bench deterministically across 8 groups", () => {
    const classes = ["Warrior", "Paladin", "Hunter", "Rogue", "Priest", "Shaman", "Mage", "Warlock", "Druid"];
    const signups: DraftSignupInput[] = [];
    for (let i = 1; i <= 60; i++) {
      const role = i <= 5 ? "tank" : i <= 15 ? "healer" : "dps";
      const cls =
        role === "tank"
          ? i % 2 === 0 ? "Warrior" : "Druid"
          : role === "healer"
            ? i % 2 === 0 ? "Priest" : "Paladin"
            : classes[i % classes.length]!;
      const mainSpec =
        role === "tank"
          ? cls === "Warrior" ? "Protection" : "Feral Combat"
          : role === "healer"
            ? cls === "Priest" ? "Holy" : "Holy"
            : "Arms";
      signups.push(
        makeSignup(i, {
          characterName: `OnyRaider ${String(i).padStart(2, "0")}`,
          className: cls,
          mainSpec,
          confirmedMainRole: role,
        }),
      );
    }

    const res = draftRaidRoster({
      raidSize: 40,
      constraints: {
        roleQuotas: { tank: 4, healer: 10, dps: 26 },
        classConstraints: {},
      },
      signups,
      lockedSlots: [],
    });

    expect(res.slots).toHaveLength(40);
    expect(res.slots.filter((s) => s.characterId !== null)).toHaveLength(40);
    expect(res.bench).toHaveLength(20);
    expect(res.unmetRequirements).toHaveLength(0);
    // Exactly 8 groups (0..7), 5 slots each
    for (let g = 0; g < 8; g++) {
      expect(res.slots.filter((s) => s.groupIndex === g)).toHaveLength(5);
    }
  });
});

describe("Phase 6 Slice 2 Consumes Workspace & Blueprint Schema — 35-item realistic fixture", () => {
  it("validates 35+ item consume templates and deduplicates overlapping class+role rules accurately", () => {
    const items = Array.from({ length: 35 }, (_, idx) => ({
      itemName: idx < 5 ? "Greater Fire Protection Potion" : `Forever Consumable ${idx + 1}`,
      quantity: idx < 5 ? idx + 2 : (idx % 10) + 1,
      targetClass: idx % 3 === 0 ? "Warrior" : undefined,
      targetRole: (idx % 4 === 0 ? "tank" : idx % 4 === 1 ? "healer" : idx % 4 === 2 ? "dps" : "") as
        | ""
        | "tank"
        | "healer"
        | "dps",
      note: idx % 5 === 0 ? "Pop before pull" : undefined,
    }));

    const parsedCreate = createConsumeTemplateSchema.safeParse({
      guildId: GUILD_ID,
      name: "Onyxia 40 Full Progression Pack",
      items,
    });
    expect(parsedCreate.success).toBe(true);

    const parsedUpdate = updateConsumeTemplateSchema.safeParse({
      guildId: GUILD_ID,
      templateId: TEMPLATE_ID,
      name: "Onyxia 40 Full Progression Pack (Updated)",
      items,
    });
    expect(parsedUpdate.success).toBe(true);

    // Check highest-quantity deduplication for Warrior Tank
    const rules: ConsumeRuleInput[] = items.map((it) => ({
      itemName: it.itemName,
      quantity: it.quantity,
      targetClass: it.targetClass ?? null,
      targetRole: it.targetRole || null,
      note: it.note ?? null,
    }));

    const warriorTankConsumes = resolvePersonalConsumes(rules, {
      className: "Warrior",
      assignedRole: "tank",
    });
    const gfpp = warriorTankConsumes.find(
      (i) => i.itemKey === "greater fire protection potion",
    );
    expect(gfpp).toBeDefined();
    // idx=0 (Warrior, tank, qty 2), idx=3 (Warrior, all roles, qty 5), idx=4 (All classes, tank, qty 6) -> max is 6!
    expect(gfpp?.quantity).toBe(6);

    const readiness = computeReadinessIndicator(
      warriorTankConsumes,
      new Set(["greater fire protection potion"]),
    );
    expect(readiness.status).toBe("yellow");
    expect(readiness.checkedCount).toBe(1);
    expect(readiness.totalCount).toBe(warriorTankConsumes.length);
  });

  it("validates per-raid-type group blueprint schema for 10, 20, and 40 player raids", () => {
    const valid = saveRaidGroupBlueprintSchema.safeParse({
      guildId: GUILD_ID,
      raidTypeId: "hyjal_summit",
      groups: [
        {
          groupIndex: 0,
          label: "Main Tank Group",
          slots: [
            { role: "tank", className: "Warrior" },
            { role: "healer", className: "Priest" },
            { role: null, className: null },
            { role: null, className: null },
            { role: null, className: null },
          ],
        },
      ],
    });
    expect(valid.success).toBe(true);

    const tooManyGroups = saveRaidGroupBlueprintSchema.safeParse({
      guildId: GUILD_ID,
      raidTypeId: "barrow_deeps", // max 2 groups
      groups: [
        { groupIndex: 0, label: "G1", slots: [] },
        { groupIndex: 1, label: "G2", slots: [] },
        { groupIndex: 2, label: "G3", slots: [] },
      ],
    });
    expect(tooManyGroups.success).toBe(false);
  });
});

it("registers claims with the notification entity and supported categories", () => {
  const sql = readFileSync(
    path.join(path.dirname(SLICE2_MIGRATION_PATH), "202612170004_phase6_claim_notifications.sql"),
    "utf8",
  );
  expect(sql).toMatch(/INSERT INTO public\.guild_notifications\s*\([^)]*\bentity_id\b/);
  expect(sql).toContain("THEN 'main_change_requested' ELSE 'claim_requested'");
  expect(sql).not.toMatch(/related_character_id|character_claim_pending|main_change_pending/);
});

it("keeps an unassigned player visible even when auto-draft would fill an empty slot", () => {
  const signup = makeSignup(1);
  const reserve = makeSignup(2, { signupStatus: "tentative" });
  const input = {
    raidSize: 10 as const,
    constraints: { roleQuotas: null, classConstraints: {} },
    signups: [signup, reserve],
    lockedSlots: [],
  };
  const draft = draftRaidRoster(input);
  expect(currentRosterBench(input, draft.slots).map(b => b.reason)).toEqual(["tentative_reserve"]);
  const removed = moveSlotToBench(draft.slots, 0);
  const bench = currentRosterBench(input, removed);
  expect(bench).toHaveLength(2);
  expect(bench).toContainEqual(expect.objectContaining({
    characterId: signup.characterId, reason: "unassigned", mainRole: "dps",
  }));
});
