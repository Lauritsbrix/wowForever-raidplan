import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { detectSpecFromTalentGroup } from "@/lib/armory/spec-detection";
import {
  FOREVER_CLASSES,
  FOREVER_SPECIALIZATIONS,
  getForeverClassById,
  getForeverClassByName,
  getForeverSpecById,
  getForeverSpecForClass,
  getForeverSpecsForClass,
  requiresExplicitRoleSelection,
} from "@/lib/wow/forever-catalog";
import { resolveVerifiedSpecRole } from "@/lib/wow/spec-roles";
import nextConfig from "@/next.config";

const ROOT = process.cwd();

describe("Phase 6A production Forever catalog & verified icon integration", () => {
  it("keeps production catalog completely decoupled from tests/fixtures at runtime", () => {
    const src = readFileSync(
      path.join(ROOT, "lib/wow/forever-catalog.ts"),
      "utf8",
    );
    expect(src).not.toContain("tests/fixtures");
    expect(src).not.toContain("forever-eu-catalog.json");
    expect(src).not.toContain("forever-eu-icons.json");
  });

  it("matches all 9 classes, 27 specializations, and 36 verified icon URLs from Blizzard EU fixtures", () => {
    const fixtureCatalog = JSON.parse(
      readFileSync(
        path.join(ROOT, "tests/fixtures/armory/forever-eu-catalog.json"),
        "utf8",
      ),
    ) as {
      classes: {
        id: number;
        name: string;
        specializations: { id: number; name: string }[];
      }[];
    };
    const fixtureIcons = JSON.parse(
      readFileSync(
        path.join(ROOT, "tests/fixtures/armory/forever-eu-icons.json"),
        "utf8",
      ),
    ) as {
      icons: Record<string, { name: string; url: string }>;
    };

    expect(FOREVER_CLASSES).toHaveLength(9);
    expect(FOREVER_SPECIALIZATIONS).toHaveLength(27);

    for (const cls of fixtureCatalog.classes) {
      const prodClass = getForeverClassById(cls.id);
      expect(prodClass).toBeDefined();
      expect(prodClass!.name).toBe(cls.name);
      expect(prodClass!.iconUrl).toBe(
        fixtureIcons.icons[`/data/wow/media/playable-class/${cls.id}`]?.url,
      );
      expect(getForeverClassByName(cls.name)?.id).toBe(cls.id);

      for (const spec of cls.specializations) {
        const prodSpec = getForeverSpecById(spec.id);
        expect(prodSpec).toBeDefined();
        expect(prodSpec!.name).toBe(spec.name);
        expect(prodSpec!.classId).toBe(cls.id);
        expect(prodSpec!.className).toBe(cls.name);
        expect(prodSpec!.iconUrl).toBe(
          fixtureIcons.icons[`/data/wow/media/playable-specialization/${spec.id}`]
            ?.url,
        );
      }
    }
  });

  it("disambiguates shared spec names and shared icon URLs strictly by official ID and class", () => {
    // Shared names across different classes
    const warriorProt = getForeverSpecForClass("Warrior", "Protection");
    const paladinProt = getForeverSpecForClass("Paladin", "Protection");
    expect(warriorProt?.id).toBe(257);
    expect(paladinProt?.id).toBe(267);
    expect(warriorProt?.iconUrl).not.toBe(paladinProt?.iconUrl);

    const priestHoly = getForeverSpecForClass("Priest", "Holy");
    const paladinHoly = getForeverSpecForClass("Paladin", "Holy");
    expect(priestHoly?.id).toBe(56);
    expect(paladinHoly?.id).toBe(594);
    // Priest Holy and Paladin Holy share icon URL 135920.jpg, yet remain distinct IDs
    expect(priestHoly?.iconUrl).toBe(paladinHoly?.iconUrl);

    const shamanResto = getForeverSpecForClass("Shaman", "Restoration");
    const druidResto = getForeverSpecForClass("Druid", "Restoration");
    expect(shamanResto?.id).toBe(374);
    expect(druidResto?.id).toBe(573);
    expect(shamanResto?.iconUrl).not.toBe(druidResto?.iconUrl);

    // Shared icon URL 132292.jpg between Warrior Arms (26) and Rogue Assassination (253)
    const arms = getForeverSpecById(26);
    const assassination = getForeverSpecById(253);
    expect(arms?.name).toBe("Arms");
    expect(assassination?.name).toBe("Assassination");
    expect(arms?.iconUrl).toBe(assassination?.iconUrl);
  });

  it("preserves exact official Forever names while resolving shorthand fallbacks for icons", () => {
    expect(getForeverSpecById(78)?.name).toBe("Shadow Magic");
    expect(getForeverSpecById(375)?.name).toBe("Elemental Combat");
    expect(getForeverSpecById(134)?.name).toBe("Feral Combat");

    expect(getForeverSpecForClass("Priest", "Shadow")?.id).toBe(78);
    expect(getForeverSpecForClass("Shaman", "Elemental")?.id).toBe(375);
    expect(getForeverSpecForClass("Druid", "Feral")?.id).toBe(134);
    expect(getForeverSpecsForClass("Druid").map((s) => s.name)).toEqual([
      "Balance",
      "Feral Combat",
      "Restoration",
    ]);
  });

  it("flags Druid Feral Combat (134) for explicit Tank/DPS choice and never fabricates unverified roles", () => {
    expect(requiresExplicitRoleSelection({ specId: 134 })).toBe(true);
    expect(
      requiresExplicitRoleSelection({
        className: "Druid",
        specName: "Feral Combat",
      }),
    ).toBe(true);
    expect(requiresExplicitRoleSelection({ specId: 184 })).toBe(false);

    // Verified Paladin roles remain intact
    expect(resolveVerifiedSpecRole("Paladin", "Holy")).toBe("healer");
    expect(resolveVerifiedSpecRole("Paladin", "Protection")).toBe("tank");
    expect(resolveVerifiedSpecRole("Paladin", "Retribution")).toBe("dps");

    // Static catalog does NOT verify roles — non-Paladin classes must NOT silently invent roles
    expect(resolveVerifiedSpecRole("Warrior", "Protection")).toBeNull();
    expect(resolveVerifiedSpecRole("Druid", "Feral Combat")).toBeNull();
    expect(resolveVerifiedSpecRole("Priest", "Shadow Magic")).toBeNull();
    expect(resolveVerifiedSpecRole("Shaman", "Elemental Combat")).toBeNull();
  });

  it("captures detectedSpecId alongside detectedSpec in talent group detection", () => {
    const paladinFixture = JSON.parse(
      readFileSync(
        path.join(ROOT, "tests/fixtures/armory/paladin-specializations.json"),
        "utf8",
      ),
    );
    const active = detectSpecFromTalentGroup(
      "Paladin",
      paladinFixture.specialization_groups[0],
    );
    expect(active.detectedSpec).toBe("Retribution");
    expect(active.detectedSpecId).toBe(184);
    expect(active.verifiedRole).toBe("dps");

    const alt = detectSpecFromTalentGroup(
      "Paladin",
      paladinFixture.specialization_groups[1],
    );
    expect(alt.detectedSpec).toBe("Protection");
    expect(alt.detectedSpecId).toBe(267);
    expect(alt.verifiedRole).toBe("tank");
  });

  it("restricts Next.js remote image patterns strictly to Forever EU 56px Blizzard icon paths", () => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    const blizzardPattern = patterns.find(
      (p) => "hostname" in p && p.hostname === "render.worldofwarcraft.com",
    );
    expect(blizzardPattern).toBeDefined();
    expect(blizzardPattern).toMatchObject({
      protocol: "https",
      hostname: "render.worldofwarcraft.com",
      pathname: "/forever-eu/icons/56/**",
    });
  });
});
