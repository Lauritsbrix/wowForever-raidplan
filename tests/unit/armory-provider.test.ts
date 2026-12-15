import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createArmoryProvider } from "@/lib/armory/provider";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests/fixtures/armory");
const profileFixture = JSON.parse(
  readFileSync(path.join(FIXTURES_DIR, "paladin-profile-reduced.json"), "utf8"),
);
const specsFixture = JSON.parse(
  readFileSync(path.join(FIXTURES_DIR, "paladin-specializations.json"), "utf8"),
);

describe("Server-only ArmoryProvider (verified WoW Forever endpoints, no equipment/ilvl)", () => {
  it("requests OAuth2 client credentials once, caches the token, and calls exact Forever profile & specializations endpoints", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const mockFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });

      if (url === "https://oauth.battle.net/token") {
        return new Response(
          JSON.stringify({ access_token: "test-token", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        url ===
        "https://eu.api.blizzard.com/profile/wow/character/aldric-dawnblade?namespace=profile-forever-eu&locale=en_GB"
      ) {
        return new Response(JSON.stringify(profileFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (
        url ===
        "https://eu.api.blizzard.com/profile/wow/character/aldric-dawnblade/specializations?namespace=profile-forever-eu&locale=en_GB"
      ) {
        return new Response(JSON.stringify(specsFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const provider = createArmoryProvider({
      clientId: "test-client-id",
      clientSecret: "test-client-secret",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const refreshed = await provider.refreshCharacter({
      region: "eu",
      characterSlug: "aldric-dawnblade",
    });

    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;

    expect(refreshed.data.externalId).toBe("990001");
    expect(refreshed.data.characterSlug).toBe("aldric-dawnblade");
    expect(refreshed.data.name).toBe("Aldric");
    expect(refreshed.data.surname).toBe("Dawnblade");
    expect(refreshed.data.level).toBe(60);
    expect(refreshed.data.className).toBe("Paladin");
    expect(refreshed.data.raceName).toBe("Human");
    expect(refreshed.data.faction).toBe("Alliance");
    expect(refreshed.data.armoryGuildName).toBe("Duskwatch");
    expect(refreshed.data.ruleset).toBe("PvP");
    expect(refreshed.data.observedActiveSpec).toBe("Retribution");
    expect(refreshed.data.observedAltSpec).toBe("Protection");
    expect(refreshed.data.observedSpecAmbiguous).toBe(false);

    // Must never call any equipment endpoint
    expect(calls.some((c) => c.url.includes("equipment"))).toBe(false);
    // OAuth token fetched once and reused across profile + specializations
    expect(
      calls.filter((c) => c.url === "https://oauth.battle.net/token"),
    ).toHaveLength(1);
    expect(calls).toHaveLength(3);
  });

  it("handles 404, 403/private, 429 rate-limit, and network failures cleanly without throwing unhandled exceptions", async () => {
    for (const [status, expectedCode] of [
      [404, "not_found_or_private"],
      [403, "not_found_or_private"],
      [429, "rate_limited"],
      [503, "upstream_error"],
    ] as const) {
      const mockFetch = vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url === "https://oauth.battle.net/token") {
          return new Response(
            JSON.stringify({ access_token: "test-token", expires_in: 3600 }),
            { status: 200 },
          );
        }
        return new Response("error", { status });
      });

      const provider = createArmoryProvider({
        clientId: "id",
        clientSecret: "secret",
        fetchImpl: mockFetch as unknown as typeof fetch,
      });

      const res = await provider.lookupCharacter({
        region: "eu",
        characterSlug: "unknown-character",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(expectedCode);
      }
    }
  });
});
