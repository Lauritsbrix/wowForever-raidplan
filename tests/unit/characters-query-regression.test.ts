import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  CHARACTERS_SELECT_QUERY,
  loadGuildCharacters,
} from "@/features/characters/queries";

function listSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Characters query PostgREST FK disambiguation & error surfacing", () => {
  it("explicitly disambiguates characters -> profiles via characters_user_id_fkey", () => {
    expect(CHARACTERS_SELECT_QUERY).toContain(
      "owner:profiles!characters_user_id_fkey(display_name)",
    );
    expect(CHARACTERS_SELECT_QUERY).not.toMatch(/(?<![:!a-z_])profiles\(/i);

    // Verify exact FK constraint definition exists in migration 0004 (unnamed column FK -> characters_user_id_fkey)
    const migration004 = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/202612150004_phase2_characters.sql",
      ),
      "utf8",
    );
    expect(migration004).toMatch(
      /user_id\s+uuid\s+NOT\s+NULL\s+REFERENCES\s+public\.profiles\(user_id\)/i,
    );
    expect(migration004).toMatch(
      /claim_reviewed_by\s+uuid\s+REFERENCES\s+public\.profiles\(user_id\)/i,
    );
  });

  it("maps character owner display_name cleanly when query succeeds", async () => {
    const order = vi.fn().mockResolvedValue({
      data: [
        {
          id: "char-1",
          user_id: "user-1",
          region: "eu",
          character_slug: "mc-einar",
          name: "Mc",
          surname: "Einar",
          level: 60,
          class_name: "Paladin",
          race_name: "Human",
          faction: "Alliance",
          ruleset: "PvP",
          main_spec: "Retribution",
          off_spec: "Protection",
          observed_active_spec: "Retribution",
          observed_alt_spec: "Protection",
          observed_spec_ambiguous: false,
          claim_status: "approved",
          sync_status: "ok",
          last_sync_error: null,
          fetched_at: "2026-12-15T22:00:00.000Z",
          owner: { display_name: "Laurits" },
        },
      ],
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ order });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    const result = await loadGuildCharacters(
      { from } as unknown as Pick<SupabaseClient, "from">,
      "guild-1",
      new Date("2026-12-15T23:00:00.000Z").getTime(),
    );

    expect(from).toHaveBeenCalledWith("characters");
    expect(select).toHaveBeenCalledWith(CHARACTERS_SELECT_QUERY);
    expect(result.loadError).toBeNull();
    expect(result.characters).toHaveLength(1);
    expect(result.characters[0]).toMatchObject({
      id: "char-1",
      name: "Mc",
      surname: "Einar",
      ownerDisplayName: "Laurits",
      mainSpec: "Retribution",
      offSpec: "Protection",
      claimStatus: "approved",
      syncStatus: "ok",
      isStale: false,
    });
  });

  it("surfaces database errors instead of silently returning an empty array", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const order = vi.fn().mockResolvedValue({
      data: null,
      error: {
        code: "PGRST201",
        message:
          "Could not embed because more than one relationship was found for 'characters' and 'profiles'",
      },
    });
    const eq = vi.fn().mockReturnValue({ order });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    const result = await loadGuildCharacters(
      { from } as unknown as Pick<SupabaseClient, "from">,
      "guild-1",
    );

    expect(result.characters).toEqual([]);
    expect(result.loadError).toContain("PGRST201");
    expect(result.loadError).toContain("more than one relationship");
    consoleSpy.mockRestore();
  });

  it("has no ambiguous PostgREST embeds against multi-FK tables across app/, features/, and lib/", () => {
    // Tables with >1 FK to the same target table:
    //   characters -> profiles (user_id, claim_reviewed_by)
    const files = [
      ...listSourceFiles(path.resolve(process.cwd(), "app")),
      ...listSourceFiles(path.resolve(process.cwd(), "features")),
      ...listSourceFiles(path.resolve(process.cwd(), "lib")),
    ];

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      const matches = content.matchAll(
        /\.from\(["']characters["']\)[\s\S]{0,400}\.select\(([\s\S]{0,400})\)/g,
      );
      for (const match of matches) {
        const selectArg = match[1] ?? "";
        if (selectArg.includes("profiles")) {
          expect(selectArg).toMatch(
            /profiles!characters_(user_id|claim_reviewed_by)_fkey\(/,
          );
        }
      }
    }
  });
});
