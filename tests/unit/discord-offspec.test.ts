import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/discord/interactions/route";
import { discordUpsertSignup } from "@/lib/discord/db";

const raid = "62115ecd-6b47-4934-88a3-d79eeecb5ff1";
const character = "82b21c93-aebd-46c3-a3f4-d41ac74638ac";

vi.mock("@/lib/discord/verify", () => ({
  verifyDiscordInteractionSignature: () => true,
}));
vi.mock("@/lib/discord/db", () => ({
  isDiscordDatabaseConfigured: () => true,
  discordClaimInteraction: async () => true,
  discordGetSignupContext: async () => ({ approved_characters: [{ id: character }] }),
  discordUpsertSignup: vi.fn(async () => ({ ok: true, off_spec: "Protection" })),
}));

async function interact(customId: string) {
  const response = await POST(new Request("https://example.org", {
    method: "POST",
    body: JSON.stringify({
      id: "1", type: 3, guild_id: "2", user: { id: "3" },
      data: { custom_id: customId, values: [character] },
    }),
  }));
  return (await response.json()).data;
}

for (const flow of ["raid_signup", "raid_signup_pick"]) {
  it.each(["going", "tentative", "declined"])(flow + " keeps %s buttons within Discord limits", async (status) => {
    let data = await interact(`${flow}:${raid}:${status}`);
    expect(discordUpsertSignup).toHaveBeenLastCalledWith(expect.objectContaining({
      raidId: raid, characterId: character, status, allowOffspec: false,
    }));
    if (status === "declined") {
      expect(data.components ?? []).toHaveLength(0);
      return;
    }
    for (const allowOffspec of [true, false]) {
      const id = data.components[0].components[0].custom_id;
      expect(id.length).toBeLessThanOrEqual(100);
      data = await interact(id);
      expect(discordUpsertSignup).toHaveBeenLastCalledWith(expect.objectContaining({
        raidId: raid, characterId: character, status, allowOffspec,
      }));
    }
  });
}
