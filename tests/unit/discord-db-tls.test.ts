import { X509Certificate } from "node:crypto";
import { expect, it, vi } from "vitest";
import { Pool } from "pg";
import { discordClaimInteraction } from "@/lib/discord/db";

vi.mock("pg", () => ({
  Pool: vi.fn(class {
    async query() { return { rows: [{ claimed: true }] }; }
  }),
}));

it("keeps Supabase certificate verification enabled despite URL SSL options", async () => {
  vi.stubEnv("DISCORD_DATABASE_URL", "postgresql://bot:fake@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require&application_name=raid");
  try {
    await discordClaimInteraction({ interactionId: "1", discordServerId: "2", actorDiscordId: "3", actionType: "raid.signup" });
    const config = vi.mocked(Pool).mock.calls[0]![0]!;
    const url = new URL(config.connectionString!);
    expect(url.searchParams.has("sslmode")).toBe(false);
    expect(url.searchParams.get("application_name")).toBe("raid");
    expect(config.ssl).toMatchObject({ rejectUnauthorized: true });
    const cert = new X509Certificate((config.ssl as { ca: string }).ca);
    expect(cert.subject).toContain("Supabase Root 2021 CA");
  } finally {
    vi.unstubAllEnvs();
  }
});
