import { describe, expect, it } from "vitest";
import {
  computeReadinessIndicator,
  normalizeConsumeItemKey,
  resolvePersonalConsumes,
  type ConsumeRuleInput,
} from "@/lib/consumes/engine";

const SAMPLE_RULES: ConsumeRuleInput[] = [
  {
    id: "r1",
    itemName: "Major Healing Potion",
    quantity: 5,
    targetClass: null,
    targetRole: null,
    note: "Emergency healing",
  },
  {
    id: "r2",
    itemName: "major healing potion",
    quantity: 10,
    targetClass: null,
    targetRole: "tank",
    note: "Tanks bring extra",
  },
  {
    id: "r3",
    itemName: "Greater Arcane Elixir",
    quantity: 3,
    targetClass: "Paladin",
    targetRole: "healer",
    note: null,
  },
  {
    id: "r4",
    itemName: "Elixir of the Mongoose",
    quantity: 4,
    targetClass: "Paladin",
    targetRole: "dps",
    note: "Physical DPS",
  },
];

describe("Consume matching, deduplication & readiness engine (Phase 4)", () => {
  it("matches class AND assigned role (including off-spec) and deduplicates overlapping items by highest quantity", () => {
    // Paladin assigned to Tank (e.g., Protection off-spec)
    const tankItems = resolvePersonalConsumes(SAMPLE_RULES, {
      className: "Paladin",
      assignedRole: "tank",
    });

    expect(tankItems).toHaveLength(1);
    expect(tankItems[0]).toMatchObject({
      itemKey: normalizeConsumeItemKey("Major Healing Potion"),
      quantity: 10, // deduplicated to highest quantity (10 > 5)
    });

    // Paladin assigned to DPS (Retribution)
    const dpsItems = resolvePersonalConsumes(SAMPLE_RULES, {
      className: "Paladin",
      assignedRole: "dps",
    });

    expect(dpsItems.map((i) => [i.itemName, i.quantity])).toEqual([
      ["Elixir of the Mongoose", 4],
      ["Major Healing Potion", 5],
    ]);
  });

  it("returns NO consume checklist when role is unknown (decision 6d-B -> grey readiness)", () => {
    const items = resolvePersonalConsumes(SAMPLE_RULES, {
      className: "Warrior",
      assignedRole: null,
    });

    expect(items).toEqual([]);
    expect(computeReadinessIndicator(items, new Set())).toEqual({
      status: "grey",
      checkedCount: 0,
      totalCount: 0,
    });
  });

  it("computes Green, Yellow, Red, and Grey officer readiness indicators accurately", () => {
    const items = resolvePersonalConsumes(SAMPLE_RULES, {
      className: "Paladin",
      assignedRole: "dps",
    });
    const keys = items.map((i) => i.itemKey);

    expect(computeReadinessIndicator(items, new Set())).toEqual({
      status: "red",
      checkedCount: 0,
      totalCount: 2,
    });

    expect(computeReadinessIndicator(items, new Set([keys[0]!]))).toEqual({
      status: "yellow",
      checkedCount: 1,
      totalCount: 2,
    });

    expect(computeReadinessIndicator(items, new Set(keys))).toEqual({
      status: "green",
      checkedCount: 2,
      totalCount: 2,
    });
  });

  it("preserves existing checked items when new rules are added (decision 6b-C) and on roster republication (decision 6c-C)", () => {
    const initialItems = resolvePersonalConsumes(SAMPLE_RULES, {
      className: "Paladin",
      assignedRole: "dps",
    });
    const checkedKeys = new Set(initialItems.map((i) => i.itemKey));
    expect(computeReadinessIndicator(initialItems, checkedKeys).status).toBe(
      "green",
    );

    // Officer adds a new requirement after publish -> existing checks stay checked, only new item starts unchecked
    const updatedRules: ConsumeRuleInput[] = [
      ...SAMPLE_RULES,
      {
        id: "r5",
        itemName: "Free Action Potion",
        quantity: 2,
        targetClass: null,
        targetRole: null,
        note: "Boss mechanic",
      },
    ];

    const updatedItems = resolvePersonalConsumes(updatedRules, {
      className: "Paladin",
      assignedRole: "dps",
    });
    expect(computeReadinessIndicator(updatedItems, checkedKeys)).toEqual({
      status: "yellow",
      checkedCount: 2,
      totalCount: 3,
    });
  });
});
