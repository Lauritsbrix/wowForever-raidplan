import { beforeEach, describe, expect, it } from "vitest";
import {
  createGuildSchema,
  createInviteSchema,
  slugifyGuildName,
  updateMemberRoleSchema,
} from "@/features/guilds/schemas";
import { generateInviteToken, hashInviteToken } from "@/lib/auth/invites";
import {
  checkRateLimit,
  clearRateLimitsForTesting,
} from "@/lib/auth/rate-limit";
import { sanitizeNextPath } from "@/lib/auth/redirects";

describe("Invite tokens & hashing", () => {
  it("generates high-entropy URL-safe tokens and deterministic 64-char SHA-256 hashes", () => {
    const tokenA = generateInviteToken();
    const tokenB = generateInviteToken();

    expect(tokenA).not.toBe(tokenB);
    expect(tokenA.length).toBeGreaterThanOrEqual(24);
    expect(hashInviteToken(tokenA)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashInviteToken(tokenA)).toBe(hashInviteToken(`  ${tokenA}  `));
    expect(hashInviteToken(tokenA)).not.toBe(hashInviteToken(tokenB));
  });
});

describe("Open redirect protection", () => {
  it("allows safe internal relative paths and blocks external or protocol-relative redirects", () => {
    expect(sanitizeNextPath("/guilds")).toBe("/guilds");
    expect(sanitizeNextPath("/invite/abc123")).toBe("/invite/abc123");
    expect(sanitizeNextPath("/g/duskwatch/members")).toBe("/g/duskwatch/members");

    expect(sanitizeNextPath("https://evil.example/phish")).toBe("/guilds");
    expect(sanitizeNextPath("//evil.example/phish")).toBe("/guilds");
    expect(sanitizeNextPath("/\\evil.example")).toBe("/guilds");
    expect(sanitizeNextPath("/guilds\r\nLocation: https://evil.example")).toBe(
      "/guilds",
    );
    expect(sanitizeNextPath(undefined, "/login")).toBe("/login");
  });
});

describe("Sliding-window rate limiter", () => {
  beforeEach(() => {
    clearRateLimitsForTesting();
  });

  it("blocks requests exceeding the limit within the window and allows again after window expiry", () => {
    const t0 = 1_000_000;
    expect(checkRateLimit("invite:user1", 2, 10_000, t0).allowed).toBe(true);
    expect(checkRateLimit("invite:user1", 2, 10_000, t0 + 1000).allowed).toBe(
      true,
    );

    const blocked = checkRateLimit("invite:user1", 2, 10_000, t0 + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(8);

    const afterWindow = checkRateLimit("invite:user1", 2, 10_000, t0 + 10_500);
    expect(afterWindow.allowed).toBe(true);
  });
});

describe("Guild validation schemas", () => {
  it("slugifies guild names cleanly", () => {
    expect(slugifyGuildName("Duskwatch EU")).toBe("duskwatch-eu");
    expect(slugifyGuildName("  Æsir & Friends!!  ")).toBe("sir-friends");
  });

  it("validates guild creation inputs and rejects invalid slugs or regions", () => {
    expect(
      createGuildSchema.safeParse({
        name: "Duskwatch",
        slug: "duskwatch",
        region: "eu",
        timezone: "Europe/Copenhagen",
      }).success,
    ).toBe(true);

    expect(
      createGuildSchema.safeParse({
        name: "Duskwatch",
        slug: "INVALID SLUG!",
        region: "eu",
        timezone: "Europe/Copenhagen",
      }).success,
    ).toBe(false);

    expect(
      createGuildSchema.safeParse({
        name: "Duskwatch",
        slug: "duskwatch",
        region: "mars",
        timezone: "Europe/Copenhagen",
      }).success,
    ).toBe(false);
  });

  it("forbids assigning 'owner' through updateMemberRoleSchema", () => {
    expect(
      updateMemberRoleSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        targetUserId: "22222222-2222-4222-8222-222222222222",
        newRole: "owner",
      }).success,
    ).toBe(false);

    expect(
      updateMemberRoleSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        targetUserId: "22222222-2222-4222-8222-222222222222",
        newRole: "officer",
      }).success,
    ).toBe(true);
  });

  it("validates invite expiry and max uses bounds", () => {
    expect(
      createInviteSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        expiresInHours: 72,
        maxUses: "",
      }).success,
    ).toBe(true);

    expect(
      createInviteSchema.safeParse({
        guildId: "11111111-1111-4111-8111-111111111111",
        expiresInHours: 0,
      }).success,
    ).toBe(false);
  });
});
