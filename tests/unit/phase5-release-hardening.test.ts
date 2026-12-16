import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadRaidWorkspaceData } from "@/features/raids/queries";
import { draftRaidRoster, type DraftSignupInput } from "@/lib/draft/engine";
import { resolveVerifiedSpecRole } from "@/lib/wow/spec-roles";
import nextConfig from "@/next.config";

const ROOT = process.cwd();

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Phase 5 release hardening & regression tests", () => {
  it("loads the published roster version even after >10 subsequent draft revisions", async () => {
    const raidId = "62115ecd-6b47-4934-88a3-d79eeecb5ff1";
    const guildId = "11111111-1111-4111-8111-111111111111";
    const userId = "22222222-2222-4222-8222-222222222222";

    const fakeVersions = [
      // 12 newer drafts (rev 13 down to 2)
      ...Array.from({ length: 12 }, (_, idx) => ({
        id: `draft-${13 - idx}`,
        revision: 13 - idx,
        state: "draft" as const,
        published_at: null,
      })),
      // Published version at rev 1 (beyond limit(10)!)
      {
        id: "pub-1",
        revision: 1,
        state: "published" as const,
        published_at: "2026-12-16T10:00:00.000Z",
      },
    ];

    const fakeSupabase = {
      from(table: string) {
        const filters: Record<string, unknown> = {};
        let limitCount: number | null = null;

        const builder = {
          select() {
            return builder;
          },
          eq(col: string, val: unknown) {
            filters[col] = val;
            return builder;
          },
          in(col: string, vals: unknown[]) {
            filters[col] = vals;
            return builder;
          },
          order() {
            return builder;
          },
          limit(n: number) {
            limitCount = n;
            return builder;
          },
          maybeSingle: async () => {
            if (table === "raids") {
              return {
                data: {
                  id: raidId,
                  raid_type_id: "barrow_deeps",
                  name: "Barrow Deeps",
                  description: null,
                  start_at: "2026-12-20T19:00:00.000Z",
                  signup_deadline: "2026-12-20T18:00:00.000Z",
                  size: 10,
                  group_size: 5,
                  constraints_json: {},
                  status: "published",
                  revision: 13,
                  published_revision: 1,
                },
                error: null,
              };
            }
            if (table === "raid_roster_versions") {
              const filtered = fakeVersions.filter((v) =>
                filters.state ? v.state === filters.state : true,
              );
              return { data: filtered[0] ?? null, error: null };
            }
            return { data: null, error: null };
          },
          then(resolve: (val: unknown) => unknown) {
            if (table === "raid_roster_versions") {
              const filtered = fakeVersions.filter((v) =>
                filters.state ? v.state === filters.state : true,
              );
              const sliced =
                limitCount !== null ? filtered.slice(0, limitCount) : filtered;
              return Promise.resolve({ data: sliced, error: null }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          },
        };
        return builder;
      },
    };

    const workspace = await loadRaidWorkspaceData(
      fakeSupabase as never,
      guildId,
      raidId,
      userId,
      "officer",
    );

    expect(workspace).not.toBeNull();
    expect(workspace!.draftVersion?.revision).toBe(13);
    expect(workspace!.publishedVersion).not.toBeNull();
    expect(workspace!.publishedVersion?.revision).toBe(1);
  });

  it.each([
    { size: 10 as const, groups: 2, tanks: 2, healers: 2, dps: 6, totalSignups: 14 },
    { size: 20 as const, groups: 4, tanks: 2, healers: 5, dps: 13, totalSignups: 26 },
    { size: 40 as const, groups: 8, tanks: 4, healers: 10, dps: 26, totalSignups: 55 },
  ])(
    "drafts a full $size-player raid ($groups groups) deterministically and quickly",
    ({ size, groups, tanks, healers, dps, totalSignups }) => {
      const signups: DraftSignupInput[] = [];
      for (let i = 0; i < totalSignups; i++) {
        const mainSpec =
          i < tanks + 1
            ? "Protection"
            : i < tanks + healers + 2
              ? "Holy"
              : "Retribution";
        signups.push({
          signupId: `su-${String(i).padStart(3, "0")}`,
          userId: `u-${String(i).padStart(3, "0")}`,
          characterId: `c-${String(i).padStart(3, "0")}`,
          characterName: `Paladin ${i + 1}`,
          className: "Paladin",
          mainSpec,
          offSpec: mainSpec === "Retribution" ? "Holy" : "Retribution",
          claimStatus: "approved",
          signupStatus: "going",
          allowOffspec: false,
          signedAt: new Date(Date.UTC(2026, 11, 16, 12, 0, i)).toISOString(),
        });
      }

      const startMs = performance.now();
      const result = draftRaidRoster({
        raidSize: size,
        constraints: {
          roleQuotas: { tank: tanks, healer: healers, dps },
          classConstraints: {},
        },
        signups,
        lockedSlots: [],
        specRoleResolver: resolveVerifiedSpecRole,
      });
      const elapsedMs = performance.now() - startMs;

      expect(result.slots).toHaveLength(size);
      expect(new Set(result.slots.map((s) => s.groupIndex)).size).toBe(groups);
      expect(result.slots.filter((s) => s.characterId !== null)).toHaveLength(size);
      expect(result.bench).toHaveLength(totalSignups - size);
      expect(result.unmetRequirements).toHaveLength(0);
      expect(elapsedMs).toBeLessThan(150);
    },
  );

  it("configures production HTTP security headers in next.config.ts", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const headerRules = await nextConfig.headers!();
    const globalRule = headerRules.find((r) => r.source === "/(.*)");
    expect(globalRule).toBeDefined();
    const map = new Map(
      globalRule!.headers.map((h) => [h.key.toLowerCase(), h.value]),
    );
    expect(map.get("x-content-type-options")).toBe("nosniff");
    expect(map.get("x-frame-options")).toBe("DENY");
    expect(map.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(map.get("permissions-policy")).toBeDefined();
  });

  it("provides Next.js error boundaries, guild loading skeleton, and zero native window.confirm() calls", () => {
    expect(existsSync(path.join(ROOT, "app/error.tsx"))).toBe(true);
    expect(existsSync(path.join(ROOT, "app/global-error.tsx"))).toBe(true);
    expect(existsSync(path.join(ROOT, "app/g/[slug]/loading.tsx"))).toBe(true);

    const files = [
      ...collectTsFiles(path.join(ROOT, "app")),
      ...collectTsFiles(path.join(ROOT, "features")),
      ...collectTsFiles(path.join(ROOT, "components")),
    ];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      expect(src, `${file} should use ConfirmDialog instead of window.confirm`).not.toContain(
        "window.confirm(",
      );
    }
  });

  it("documents all 7 ordered SQL migrations and removes obsolete cron requirements from plan.md Phase 5", () => {
    const migrations = readdirSync(path.join(ROOT, "supabase/migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    expect(migrations.slice(0, 7)).toEqual([
      "202612150001_phase1_core_schema.sql",
      "202612150002_phase1_rls_and_rpcs.sql",
      "202612150003_phase1_permissions.sql",
      "202612150004_phase2_characters.sql",
      "202612150005_phase3_raids.sql",
      "202612160001_phase4_consumes_and_discord.sql",
      "202612160002_discord_consumes_records.sql",
    ]);

    const plan = readFileSync(path.join(ROOT, "plan.md"), "utf8");
    const phase5Section = plan.slice(plan.indexOf("### Fase 5"));
    expect(phase5Section.toLowerCase()).not.toContain("cron smoke test");
    expect(existsSync(path.join(ROOT, "docs/operations.md"))).toBe(true);
  });
});
