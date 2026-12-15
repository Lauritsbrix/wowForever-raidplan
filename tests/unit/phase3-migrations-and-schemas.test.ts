import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createRaidSchema,
  createRaidTemplateSchema,
  upsertSignupSchema,
} from "@/features/raids/schemas";
import {
  getRaidCatalogEntry,
  RAID_CATALOG,
} from "@/lib/wow/raid-catalog";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

describe("Phase 3 fixed raid catalog contract", () => {
  it("supports exclusively Barrow Deeps (10/2), Hyjal Summit (20/4), and Onyxia's Lair (40/8)", () => {
    expect(RAID_CATALOG).toEqual([
      { id: "barrow_deeps", name: "Barrow Deeps", size: 10, groupSize: 5, groups: 2 },
      { id: "hyjal_summit", name: "Hyjal Summit", size: 20, groupSize: 5, groups: 4 },
      { id: "onyxias_lair", name: "Onyxia's Lair", size: 40, groupSize: 5, groups: 8 },
    ]);

    expect(getRaidCatalogEntry("barrow_deeps")?.size).toBe(10);
    expect(getRaidCatalogEntry("hyjal_summit")?.size).toBe(20);
    expect(getRaidCatalogEntry("onyxias_lair")?.size).toBe(40);
    expect(getRaidCatalogEntry("molten_core")).toBeNull();
  });

  it("rejects mismatched raid_type / size combinations and role quotas not summing to raid size", () => {
    expect(
      createRaidSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        raidTypeId: "barrow_deeps",
        name: "Barrow Deeps — Sunday",
        startAt: "2026-12-20T19:00:00.000Z",
        signupDeadline: "2026-12-20T17:00:00.000Z",
        useRoleQuotas: true,
        tankQuota: 2,
        healerQuota: 2,
        dpsQuota: 6,
        classConstraints: [],
      }).success,
    ).toBe(true);

    // Role quotas summing to 12 for 10-player Barrow Deeps must fail
    expect(
      createRaidSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        raidTypeId: "barrow_deeps",
        name: "Invalid Quotas",
        startAt: "2026-12-20T19:00:00.000Z",
        signupDeadline: "2026-12-20T17:00:00.000Z",
        useRoleQuotas: true,
        tankQuota: 2,
        healerQuota: 4,
        dpsQuota: 6,
        classConstraints: [],
      }).success,
    ).toBe(false);

    // Unknown raid type must fail
    expect(
      createRaidTemplateSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        raidTypeId: "custom_25",
        name: "Bad Template",
        useRoleQuotas: false,
        classConstraints: [],
      }).success,
    ).toBe(false);

    // Signup deadline after raid start must fail
    expect(
      createRaidSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        raidTypeId: "hyjal_summit",
        name: "Bad Deadline",
        startAt: "2026-12-20T19:00:00.000Z",
        signupDeadline: "2026-12-20T21:00:00.000Z",
        useRoleQuotas: false,
        classConstraints: [],
      }).success,
    ).toBe(false);

    expect(
      upsertSignupSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        raidId: "22222222-2222-4222-8222-222222222222",
        characterId: "33333333-3333-4333-8333-333333333333",
        status: "going",
        allowOffspec: true,
      }).success,
    ).toBe(true);
  });
});

describe("Phase 3 SQL migration security, fixed catalog & concurrency contract (202612150005)", () => {
  const sql = readFileSync(
    path.join(MIGRATIONS_DIR, "202612150005_phase3_raids.sql"),
    "utf8",
  );
  const sqlWithoutComments = sql.replace(/--.*$/gm, "");

  it("contains zero ilvl or equipment references", () => {
    expect(sqlWithoutComments).not.toMatch(/\bilvl\b|item_level|equipment_json/i);
  });

  it("seeds the exact 3 raid_types and enforces CHECK (size IN (10, 20, 40)) + composite FK (raid_type_id, size)", () => {
    expect(sql).toContain("'barrow_deeps'");
    expect(sql).toContain("'hyjal_summit'");
    expect(sql).toContain("'onyxias_lair'");
    expect(sql).toMatch(/CHECK\s*\(\s*size\s+IN\s*\(\s*10\s*,\s*20\s*,\s*40\s*\)\s*\)/i);
    expect(sql).toMatch(
      /FOREIGN KEY\s*\(\s*raid_type_id\s*,\s*size\s*\)\s*REFERENCES\s+public\.raid_types\s*\(\s*id\s*,\s*size\s*\)/i,
    );
  });

  it("enables and forces RLS and grants SELECT-only table privileges to authenticated (zero anon grants)", () => {
    const tables = [
      "public.raid_types",
      "public.raid_templates",
      "public.raids",
      "public.raid_signups",
      "public.raid_roster_versions",
      "public.raid_slots",
    ];
    for (const table of tables) {
      expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`GRANT SELECT ON TABLE ${table} TO authenticated;`);
    }

    expect(sqlWithoutComments).not.toMatch(
      /GRANT\s+[^;]*(INSERT|UPDATE|DELETE)[^;]*ON\s+TABLE\s+public\.raid/i,
    );
    expect(sqlWithoutComments).not.toMatch(/GRANT[^;]+TO[^;]*\banon\b/i);
  });

  it("hardens all Phase 3 SECURITY DEFINER RPCs with search_path = public, pg_temp and enforces optimistic concurrency", () => {
    const definerMatches = sqlWithoutComments.match(/SECURITY DEFINER/g) ?? [];
    const searchPathMatches =
      sqlWithoutComments.match(/SET search_path = public, pg_temp/g) ?? [];
    expect(definerMatches.length).toBeGreaterThanOrEqual(8);
    expect(searchPathMatches.length).toBeGreaterThanOrEqual(definerMatches.length);
    expect(sql).toContain("p_expected_revision");
    expect(sql).toContain("REVISION_CONFLICT");
  });
});
