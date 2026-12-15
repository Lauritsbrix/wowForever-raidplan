import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  previewCharacterSchema,
  registerCharacterSchema,
  reviewClaimSchema,
  updateCharacterSpecsSchema,
} from "@/features/characters/schemas";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

describe("Phase 2 SQL migration security & no-ilvl contract (202612150004)", () => {
  const sql = readFileSync(
    path.join(MIGRATIONS_DIR, "202612150004_phase2_characters.sql"),
    "utf8",
  );
  const sqlWithoutComments = sql.replace(/--.*$/gm, "");

  it("contains zero ilvl or equipment columns", () => {
    expect(sqlWithoutComments).not.toMatch(/\bilvl\b|item_level|equipment_json/i);
  });

  it("enables and forces RLS and applies least-privilege SELECT-only table grants to authenticated", () => {
    expect(sql).toContain("ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("ALTER TABLE public.characters FORCE ROW LEVEL SECURITY;");
    expect(sql).toContain(
      "ALTER TABLE public.character_snapshots ENABLE ROW LEVEL SECURITY;",
    );
    expect(sql).toContain(
      "ALTER TABLE public.character_snapshots FORCE ROW LEVEL SECURITY;",
    );

    expect(sql).toContain(
      "GRANT SELECT ON TABLE public.characters TO authenticated;",
    );
    expect(sql).toContain(
      "GRANT SELECT ON TABLE public.character_snapshots TO authenticated;",
    );

    expect(sqlWithoutComments).not.toMatch(
      /GRANT\s+[^;]*(INSERT|UPDATE|DELETE)[^;]*ON\s+TABLE\s+public\.character/i,
    );
    expect(sqlWithoutComments).not.toMatch(/GRANT[^;]+TO[^;]*\banon\b/i);
  });

  it("hardens all Phase 2 SECURITY DEFINER RPCs with search_path = public, pg_temp and revokes PUBLIC, anon", () => {
    const expectedRpcs = [
      "public.register_guild_character(",
      "public.update_character_specs(",
      "public.record_character_sync_success(",
      "public.record_character_sync_failure(",
      "public.review_character_claim(",
      "public.delete_guild_character(",
    ];

    for (const prefix of expectedRpcs) {
      expect(sql).toContain(prefix);
    }

    const createMatches = sqlWithoutComments.match(/SECURITY DEFINER/g) ?? [];
    const searchPathMatches =
      sqlWithoutComments.match(/SET search_path = public, pg_temp/g) ?? [];
    expect(createMatches.length).toBe(6);
    expect(searchPathMatches.length).toBe(6);
  });
});

describe("Character feature validation schemas", () => {
  it("validates character preview and registration inputs cleanly", () => {
    expect(
      previewCharacterSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        firstName: "Aldric",
        surname: "Dawnblade",
        region: "eu",
      }).success,
    ).toBe(true);

    expect(
      registerCharacterSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        firstName: "Aldric",
        surname: "Dawnblade",
        region: "eu",
        mainSpec: "Retribution",
        offSpec: "Protection",
      }).success,
    ).toBe(true);

    expect(
      updateCharacterSpecsSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        characterId: "22222222-2222-4222-8222-222222222222",
        mainSpec: "Protection",
        offSpec: "",
      }).success,
    ).toBe(true);

    expect(
      reviewClaimSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        characterId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
      }).success,
    ).toBe(true);
  });
});
