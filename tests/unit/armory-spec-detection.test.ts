import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeSpecializationGroups,
  detectSpecFromTalentGroup,
  parseCharacterIdentifier,
  resolveVerifiedSpecRole,
} from "@/lib/armory/spec-detection";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests/fixtures/armory");

describe("WoW Forever character identifier parsing (firstname-surname without realm)", () => {
  it("normalizes first name and surname into lowercase hyphenated slug", () => {
    expect(parseCharacterIdentifier("Aldric", "Dawnblade")).toEqual({
      ok: true,
      slug: "aldric-dawnblade",
      firstName: "aldric",
      surname: "dawnblade",
    });

    expect(parseCharacterIdentifier("  Aldric-Dawnblade  ")).toEqual({
      ok: true,
      slug: "aldric-dawnblade",
      firstName: "aldric",
      surname: "dawnblade",
    });
  });

  it("rejects missing surname, path traversal, URLs, or unsafe characters", () => {
    expect(parseCharacterIdentifier("Aldric").ok).toBe(false);
    expect(parseCharacterIdentifier("../etc/passwd").ok).toBe(false);
    expect(parseCharacterIdentifier("aldric/dawnblade").ok).toBe(false);
    expect(parseCharacterIdentifier("https://armory.example/aldric-dawnblade").ok).toBe(false);
    expect(parseCharacterIdentifier("aldric-dawnblade?foo=bar").ok).toBe(false);
    expect(parseCharacterIdentifier("aldric--dawnblade").ok).toBe(false);
  });
});

describe("WoW Forever specialization detection from verified fixture", () => {
  const fixture = JSON.parse(
    readFileSync(path.join(FIXTURES_DIR, "paladin-specializations.json"), "utf8"),
  );

  it("detects Active = Retribution (DPS) and Alternative = Protection (Tank) unambiguously", () => {
    const analysis = analyzeSpecializationGroups("Paladin", fixture);

    expect(analysis.activeGroup).not.toBeNull();
    expect(analysis.activeGroup?.detectedSpec).toBe("Retribution");
    expect(analysis.activeGroup?.verifiedRole).toBe("dps");
    expect(analysis.activeGroup?.isAmbiguous).toBe(false);
    expect(analysis.activeGroup?.totalPoints).toBe(51);

    expect(analysis.alternativeGroup).not.toBeNull();
    expect(analysis.alternativeGroup?.detectedSpec).toBe("Protection");
    expect(analysis.alternativeGroup?.verifiedRole).toBe("tank");
    expect(analysis.alternativeGroup?.isAmbiguous).toBe(false);
    expect(analysis.alternativeGroup?.totalPoints).toBe(51);

    expect(analysis.hasAmbiguity).toBe(false);
    expect(analysis.availableSpecNames).toEqual([
      "Holy",
      "Protection",
      "Retribution",
    ]);
  });

  it("marks tied, hybrid, or zero-point talent splits as ambiguous requiring manual confirmation", () => {
    // Exact tie
    const tied = detectSpecFromTalentGroup("Paladin", {
      is_active: true,
      specializations: [
        { specialization_name: "Holy", spent_points: 25 },
        { specialization_name: "Protection", spent_points: 25 },
      ],
    });
    expect(tied.isAmbiguous).toBe(true);
    expect(tied.detectedSpec).toBeNull();

    // Hybrid split without majority (< 50% of total points)
    const hybrid = detectSpecFromTalentGroup("Paladin", {
      is_active: true,
      specializations: [
        { specialization_name: "Holy", spent_points: 20 },
        { specialization_name: "Protection", spent_points: 18 },
        { specialization_name: "Retribution", spent_points: 13 },
      ],
    });
    expect(hybrid.isAmbiguous).toBe(true);
    expect(hybrid.detectedSpec).toBeNull();

    // Zero points spent
    const unspent = detectSpecFromTalentGroup("Paladin", {
      is_active: true,
      specializations: [
        { specialization_name: "Holy", spent_points: 0 },
        { specialization_name: "Protection", spent_points: 0 },
      ],
    });
    expect(unspent.isAmbiguous).toBe(true);
    expect(unspent.detectedSpec).toBeNull();
  });

  it("only resolves verified Forever class-to-role mappings and returns null for unverified classes", () => {
    expect(resolveVerifiedSpecRole("Paladin", "Holy")).toBe("healer");
    expect(resolveVerifiedSpecRole("Paladin", "Protection")).toBe("tank");
    expect(resolveVerifiedSpecRole("Paladin", "Retribution")).toBe("dps");

    // Must not invent unverified class mappings
    expect(resolveVerifiedSpecRole("Warrior", "Arms")).toBeNull();
    expect(resolveVerifiedSpecRole("Druid", "Feral")).toBeNull();
  });
});
