import { readFileSync } from "node:fs";
import path from "node:path";
import type { User } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { extractDiscordIdentity } from "@/lib/auth/session";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

function readMigration(filename: string): string {
  return readFileSync(path.join(MIGRATIONS_DIR, filename), "utf8");
}

describe("Phase 1 SQL permissions & hardening contract (202612150003)", () => {
  const migration003 = readMigration("202612150003_phase1_permissions.sql");

  it("revokes baseline privileges from PUBLIC, anon, and authenticated before applying least-privilege table grants", () => {
    const sqlWithoutComments = migration003.replace(/--.*$/gm, "");
    const tableGrantsToAuthenticated =
      sqlWithoutComments.match(
        /GRANT\s+[^;]+\s+ON\s+TABLE\s+[^;]+\s+TO\s+authenticated\s*;/gi,
      ) ?? [];

    expect(migration003).toMatch(
      /REVOKE ALL ON TABLE[\s\S]+public\.profiles[\s\S]+public\.guilds[\s\S]+public\.guild_members[\s\S]+public\.guild_invites[\s\S]+public\.audit_log[\s\S]+FROM PUBLIC, anon, authenticated;/,
    );

    // profiles: SELECT, INSERT, UPDATE only (no DELETE)
    expect(migration003).toContain(
      "GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;",
    );
    for (const stmt of tableGrantsToAuthenticated) {
      expect(stmt).not.toMatch(/\bDELETE\b|\bTRUNCATE\b|\bALL\b/i);
    }

    // All other Phase 1 tables: SELECT-only for authenticated
    for (const table of [
      "public.guilds",
      "public.guild_members",
      "public.guild_invites",
      "public.audit_log",
    ]) {
      expect(migration003).toContain(
        `GRANT SELECT ON TABLE ${table} TO authenticated;`,
      );
      expect(sqlWithoutComments).not.toMatch(
        new RegExp(
          `GRANT\\s+[^;]*(INSERT|UPDATE|DELETE)[^;]*ON\\s+TABLE\\s+${table.replace(".", "\\.")}\\s+TO\\s+authenticated`,
          "i",
        ),
      );
    }

    // Never grant anything to anon
    expect(sqlWithoutComments).not.toMatch(/GRANT[^;]+TO[^;]*\banon\b/i);
  });

  it("hardens search_path to public, pg_temp and revokes PUBLIC/anon execute on every Phase 1 function", () => {
    const expectedFunctions = [
      "public.set_updated_at()",
      "public.prevent_discord_user_id_change()",
      "public.is_active_guild_member(uuid)",
      "public.has_active_guild_role(uuid, public.guild_role[])",
      "public.shares_active_guild_with(uuid)",
      "public.create_guild_with_owner(text, text, text, text)",
      "public.update_guild_settings(uuid, text, text, text)",
      "public.create_guild_invite(uuid, text, text, timestamptz, integer)",
      "public.revoke_guild_invite(uuid, uuid)",
      "public.redeem_guild_invite(text)",
      "public.update_member_role(uuid, uuid, public.guild_role)",
      "public.remove_guild_member(uuid, uuid)",
      "public.leave_guild(uuid)",
      "public.transfer_guild_ownership(uuid, uuid)",
      "public.delete_guild(uuid, text)",
    ];

    for (const fnSig of expectedFunctions) {
      expect(migration003).toContain(
        `REVOKE ALL ON FUNCTION ${fnSig} FROM PUBLIC, anon;`,
      );
      if (fnSig !== "public.prevent_discord_user_id_change()") {
        expect(migration003).toMatch(
          new RegExp(
            `ALTER FUNCTION ${fnSig.replace(/[()[\].]/g, "\\$&")}\\s+SET search_path = public, pg_temp;`,
          ),
        );
      } else {
        expect(migration003).toContain("SET search_path = public, pg_temp");
      }
    }
  });

  it("protects profiles.discord_user_id from being modified on UPDATE", () => {
    expect(migration003).toContain("trg_profiles_immutable_discord_id");
    expect(migration003).toContain("BEFORE UPDATE ON public.profiles");
    expect(migration003).toContain(
      "NEW.discord_user_id IS DISTINCT FROM OLD.discord_user_id",
    );
  });
});

describe("Discord OAuth profile extraction", () => {
  it("preserves full 64-bit Discord snowflake IDs as strings and extracts global_name/avatar", () => {
    const fakeUser = {
      id: "11111111-1111-4111-8111-111111111111",
      identities: [
        {
          id: "1234567890123456789",
          user_id: "11111111-1111-4111-8111-111111111111",
          identity_id: "22222222-2222-4222-8222-222222222222",
          provider: "discord",
          identity_data: {
            provider_id: "1234567890123456789",
            full_name: "RaiderLegacy#0001",
            avatar_url: "https://cdn.discordapp.com/avatars/123/abc.png",
          },
        },
      ],
      user_metadata: {
        custom_claims: { global_name: "Thrall" },
        avatar_url: "https://cdn.discordapp.com/avatars/123/abc.png",
      },
    } as unknown as User;

    const extracted = extractDiscordIdentity(fakeUser);
    expect(extracted).toEqual({
      discordUserId: "1234567890123456789",
      displayName: "Thrall",
      avatarUrl: "https://cdn.discordapp.com/avatars/123/abc.png",
    });
  });

  it("rejects sessions lacking an immutable Discord user ID", () => {
    const brokenUser = {
      id: "11111111-1111-4111-8111-111111111111",
      identities: [],
      user_metadata: {},
    } as unknown as User;

    expect(() => extractDiscordIdentity(brokenUser)).toThrow(
      /immutable Discord user ID/i,
    );
  });
});
