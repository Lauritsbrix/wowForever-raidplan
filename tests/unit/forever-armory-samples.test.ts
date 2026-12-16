import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeSpecializationGroups } from "@/lib/armory/spec-detection";
import {
  FOREVER_CLASSES,
  getForeverClassById,
  getForeverSpecById,
  requiresExplicitRoleSelection,
} from "@/lib/wow/forever-catalog";

interface ArmorySample {
  classId: number;
  specialization_groups: {
    is_active: boolean;
    specializations: {
      specialization: { id: number; name: string };
      specialization_name: string;
      spent_points: number;
    }[];
  }[];
}

const SAMPLE_FILE = JSON.parse(
  readFileSync(
    path.join(
      process.cwd(),
      "tests/fixtures/armory/forever-eu-armory-samples.json",
    ),
    "utf8",
  ),
) as {
  namespace: string;
  locale: string;
  samples: ArmorySample[];
};

describe("Live anonymized WoW Forever EU 9-class Armory specialization samples", () => {
  it("represents all 9 playable classes and all 27 verified specialization IDs without PII", () => {
    expect(SAMPLE_FILE.namespace).toBe("profile-forever-eu");
    expect(SAMPLE_FILE.locale).toBe("en_GB");

    const classIds = new Set(SAMPLE_FILE.samples.map((s) => s.classId));
    expect(classIds).toEqual(new Set(FOREVER_CLASSES.map((c) => c.id)));

    const observedSpecIds = new Set<number>();
    for (const sample of SAMPLE_FILE.samples) {
      const cls = getForeverClassById(sample.classId);
      expect(cls).toBeDefined();

      for (const group of sample.specialization_groups) {
        for (const tree of group.specializations) {
          const catalogSpec = getForeverSpecById(tree.specialization.id);
          expect(catalogSpec).toBeDefined();
          expect(catalogSpec!.classId).toBe(sample.classId);
          expect(catalogSpec!.name).toBe(tree.specialization.name);
          expect(tree.specialization_name).toBe(tree.specialization.name);
          observedSpecIds.add(tree.specialization.id);
        }
      }
    }

    expect(observedSpecIds.size).toBe(27);
  });

  it("parses active & alternative talent groups accurately regardless of array ordering", () => {
    // Warrior (classId 1): active Protection (257), alt Fury (256)
    const warrior = SAMPLE_FILE.samples.find((s) => s.classId === 1)!;
    const warriorAnalysis = analyzeSpecializationGroups("Warrior", warrior);
    expect(warriorAnalysis.activeGroup?.detectedSpec).toBe("Protection");
    expect(warriorAnalysis.activeGroup?.detectedSpecId).toBe(257);
    expect(warriorAnalysis.alternativeGroup?.detectedSpec).toBe("Fury");
    expect(warriorAnalysis.alternativeGroup?.detectedSpecId).toBe(256);

    // Mage (classId 8): is_active: false appears FIRST in the payload, is_active: true SECOND
    const mage = SAMPLE_FILE.samples.find((s) => s.classId === 8)!;
    expect(mage.specialization_groups[0]?.is_active).toBe(false);
    expect(mage.specialization_groups[1]?.is_active).toBe(true);
    const mageAnalysis = analyzeSpecializationGroups("Mage", mage);
    expect(mageAnalysis.activeGroup?.isActive).toBe(true);
    expect(mageAnalysis.activeGroup?.detectedSpec).toBe("Arcane");
    expect(mageAnalysis.activeGroup?.detectedSpecId).toBe(237);
    expect(mageAnalysis.alternativeGroup?.isActive).toBe(false);

    // Warlock (classId 9): single specialization group only
    const warlock = SAMPLE_FILE.samples.find((s) => s.classId === 9)!;
    const warlockAnalysis = analyzeSpecializationGroups("Warlock", warlock);
    expect(warlockAnalysis.activeGroup?.detectedSpec).toBe("Affliction");
    expect(warlockAnalysis.activeGroup?.detectedSpecId).toBe(355);
    expect(warlockAnalysis.alternativeGroup).toBeNull();

    // Priest (classId 5): official "Shadow Magic" (78) active, "Holy" (56) alt
    const priest = SAMPLE_FILE.samples.find((s) => s.classId === 5)!;
    const priestAnalysis = analyzeSpecializationGroups("Priest", priest);
    expect(priestAnalysis.activeGroup?.detectedSpec).toBe("Shadow Magic");
    expect(priestAnalysis.activeGroup?.detectedSpecId).toBe(78);
    expect(priestAnalysis.alternativeGroup?.detectedSpec).toBe("Holy");
    expect(priestAnalysis.alternativeGroup?.detectedSpecId).toBe(56);

    // Shaman (classId 7): Enhancement (373) active, Restoration (374) alt
    const shaman = SAMPLE_FILE.samples.find((s) => s.classId === 7)!;
    const shamanAnalysis = analyzeSpecializationGroups("Shaman", shaman);
    expect(shamanAnalysis.activeGroup?.detectedSpec).toBe("Enhancement");
    expect(shamanAnalysis.activeGroup?.detectedSpecId).toBe(373);
    expect(shamanAnalysis.alternativeGroup?.detectedSpec).toBe("Restoration");
    expect(shamanAnalysis.alternativeGroup?.detectedSpecId).toBe(374);
  });

  it("verifies Druid Feral Combat (134) requires explicit Tank/DPS selection and never assumes a role", () => {
    const druidDual = SAMPLE_FILE.samples.filter((s) => s.classId === 11)[1]!;
    const analysis = analyzeSpecializationGroups("Druid", druidDual);

    expect(analysis.activeGroup?.detectedSpec).toBe("Restoration");
    expect(analysis.activeGroup?.detectedSpecId).toBe(573);
    expect(analysis.alternativeGroup?.detectedSpec).toBe("Feral Combat");
    expect(analysis.alternativeGroup?.detectedSpecId).toBe(134);
    expect(analysis.alternativeGroup?.verifiedRole).toBeNull();
    expect(
      requiresExplicitRoleSelection({
        specId: analysis.alternativeGroup?.detectedSpecId,
      }),
    ).toBe(true);
  });
});
