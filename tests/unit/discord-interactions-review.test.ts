import { beforeEach, describe, expect, it, vi } from "vitest";

const afterCallbacks: Array<() => Promise<void> | void> = [];

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: vi.fn((cb: () => Promise<void> | void) => {
      afterCallbacks.push(cb);
    }),
  };
});

const verifyMock = vi.fn<(...args: unknown[]) => Promise<boolean>>(
  async () => true,
);
vi.mock("@/lib/discord/verify", () => ({
  verifyDiscordInteractionSignature: (...args: unknown[]) =>
    verifyMock(...args),
}));

const dbMocks = {
  isDiscordDatabaseConfigured: vi.fn<() => boolean>(() => true),
  discordClaimInteraction: vi.fn<(...args: unknown[]) => Promise<boolean>>(
    async () => true,
  ),
  discordListActiveRaids: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(
    async () => [],
  ),
  discordGetSignupContext: vi.fn<
    (...args: unknown[]) => Promise<Record<string, unknown>>
  >(async () => ({})),
  discordUpsertSignup: vi.fn<
    (...args: unknown[]) => Promise<Record<string, unknown>>
  >(async () => ({ ok: true })),
  discordGetPersonalConsumesContext: vi.fn<
    (...args: unknown[]) => Promise<Record<string, unknown>>
  >(async () => ({})),
  discordToggleConsumeCheck: vi.fn<(...args: unknown[]) => Promise<boolean>>(
    async () => true,
  ),
  discordGetReminderContext: vi.fn<
    (...args: unknown[]) => Promise<Record<string, unknown>>
  >(async () => ({})),
  discordRecordReminderAudit: vi.fn<(...args: unknown[]) => Promise<void>>(
    async () => undefined,
  ),
};

vi.mock("@/lib/discord/db", () => ({
  isDiscordDatabaseConfigured: () => dbMocks.isDiscordDatabaseConfigured(),
  discordClaimInteraction: (...args: unknown[]) =>
    dbMocks.discordClaimInteraction(...args),
  discordListActiveRaids: (...args: unknown[]) =>
    dbMocks.discordListActiveRaids(...args),
  discordGetSignupContext: (...args: unknown[]) =>
    dbMocks.discordGetSignupContext(...args),
  discordUpsertSignup: (...args: unknown[]) =>
    dbMocks.discordUpsertSignup(...args),
  discordGetPersonalConsumesContext: (...args: unknown[]) =>
    dbMocks.discordGetPersonalConsumesContext(...args),
  discordToggleConsumeCheck: (...args: unknown[]) =>
    dbMocks.discordToggleConsumeCheck(...args),
  discordGetReminderContext: (...args: unknown[]) =>
    dbMocks.discordGetReminderContext(...args),
  discordRecordReminderAudit: (...args: unknown[]) =>
    dbMocks.discordRecordReminderAudit(...args),
}));

const restMocks = {
  sendBulkSignupReminderDms: vi.fn<
    (...args: unknown[]) => Promise<{
      totalRecipients: number;
      sentCount: number;
      failed: { discordUserId: string; displayName: string; reason: string }[];
    }>
  >(async () => ({
    totalRecipients: 2,
    sentCount: 1,
    failed: [
      {
        discordUserId: "999",
        displayName: "ClosedDmRaider",
        reason: "DMs disabled or user does not share a server with the bot",
      },
    ],
  })),
  sendRaidChannelReminder: vi.fn<
    (...args: unknown[]) => Promise<{ ok: true; data: { id: string } }>
  >(async () => ({
    ok: true as const,
    data: { id: "msg-123" },
  })),
  editDiscordInteractionOriginalResponse: vi.fn<
    (...args: unknown[]) => Promise<boolean>
  >(async () => true),
};

vi.mock("@/lib/discord/rest", () => ({
  sendBulkSignupReminderDms: (...args: unknown[]) =>
    restMocks.sendBulkSignupReminderDms(...args),
  sendRaidChannelReminder: (...args: unknown[]) =>
    restMocks.sendRaidChannelReminder(...args),
  editDiscordInteractionOriginalResponse: (...args: unknown[]) =>
    restMocks.editDiscordInteractionOriginalResponse(...args),
}));

import { POST } from "@/app/api/discord/interactions/route";
import {
  formatDiscordAnnouncementPayload,
  formatDiscordRosterPayload,
} from "@/lib/discord/templates";

const RAID_ID = "62115ecd-6b47-4934-88a3-d79eeecb5ff1";
const RAID_ID_2 = "72115ecd-6b47-4934-88a3-d79eeecb5ff2";
const CHAR_ID_1 = "82b21c93-aebd-46c3-a3f4-d41ac74638ac";
const CHAR_ID_2 = "92b21c93-aebd-46c3-a3f4-d41ac74638ad";

async function postInteraction(body: Record<string, unknown> | string) {
  return POST(
    new Request("https://example.org/api/discord/interactions", {
      method: "POST",
      headers: {
        "x-signature-ed25519": "sig",
        "x-signature-timestamp": "123",
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  afterCallbacks.length = 0;
  vi.clearAllMocks();
  verifyMock.mockResolvedValue(true);
  dbMocks.isDiscordDatabaseConfigured.mockReturnValue(true);
  dbMocks.discordClaimInteraction.mockResolvedValue(true);
});

describe("Phase 4 Discord interactions review regressions", () => {
  it("returns 400 on malformed JSON and safe ephemeral error on unexpected DB exceptions", async () => {
    const badJson = await postInteraction("{not-valid-json");
    expect(badJson.status).toBe(400);

    dbMocks.discordListActiveRaids.mockRejectedValueOnce(
      new Error("connection reset"),
    );
    const dbCrash = await postInteraction({
      id: "int-err-1",
      type: 2,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { name: "consumes" },
    });
    expect(dbCrash.status).toBe(200);
    const json = await dbCrash.json();
    expect(json.type).toBe(4);
    expect(json.data.flags).toBe(64);
    expect(json.data.content).not.toContain("connection reset");
  });

  it("rejects malformed non-UUID raid or character IDs cleanly without throwing", async () => {
    const res = await postInteraction({
      id: "int-bad-uuid",
      type: 3,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { custom_id: "raid_signup:not-a-uuid:going" },
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.content).toContain("Invalid signup button");
    expect(dbMocks.discordGetSignupContext).not.toHaveBeenCalled();

    const osRes = await postInteraction({
      id: "int-bad-os",
      type: 3,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { custom_id: `raid_os:${RAID_ID}:bad-char:going:1` },
    });
    const osJson = await osRes.json();
    expect(osJson.data.content).toContain("Invalid off-spec toggle");
    expect(dbMocks.discordUpsertSignup).not.toHaveBeenCalled();
  });

  it("enforces duplicate interaction protection on raid_os off-spec toggle", async () => {
    dbMocks.discordClaimInteraction.mockResolvedValueOnce(false);
    const res = await postInteraction({
      id: "dup-os-1",
      type: 3,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { custom_id: `raid_os:${RAID_ID}:${CHAR_ID_1}:going:1` },
    });
    const json = await res.json();
    expect(json.type).toBe(7);
    expect(json.data.content).toContain("Duplicate interaction ignored");
    expect(dbMocks.discordUpsertSignup).not.toHaveBeenCalled();
  });

  it("preserves existing off-spec consent when re-clicking announcement signup for the same character", async () => {
    dbMocks.discordGetSignupContext.mockResolvedValueOnce({
      guild_slug: "test-guild",
      actor_role: "raider",
      raid_id: RAID_ID,
      raid_name: "Hyjal Summit",
      raid_status: "open",
      deadline_passed: false,
      approved_characters: [
        {
          id: CHAR_ID_1,
          name: "Mc Einar",
          class_name: "Paladin",
          main_spec: "Retribution",
          off_spec: "Protection",
        },
      ],
      current_signup: {
        character_id: CHAR_ID_1,
        status: "tentative",
        allow_offspec: true,
      },
    });
    dbMocks.discordUpsertSignup.mockResolvedValueOnce({
      ok: true,
      guild_slug: "test-guild",
      raid_name: "Hyjal Summit",
      character_name: "Mc Einar",
      main_spec: "Retribution",
      off_spec: "Protection",
      status: "going",
      allow_offspec: true,
    });

    const res = await postInteraction({
      id: "signup-preserve-1",
      type: 3,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { custom_id: `raid_signup:${RAID_ID}:going` },
    });

    expect(dbMocks.discordUpsertSignup).toHaveBeenCalledWith(
      expect.objectContaining({
        raidId: RAID_ID,
        characterId: CHAR_ID_1,
        status: "going",
        allowOffspec: true,
      }),
    );

    const json = await res.json();
    const button = json.data.components[0].components[0];
    expect(button.style).toBe(3);
    expect(button.label).toContain("ON");
    expect(button.label.length).toBeLessThanOrEqual(80);
    expect(button.custom_id).toBe(`raid_os:${RAID_ID}:${CHAR_ID_1}:going:0`);
    expect(button.custom_id.length).toBeLessThanOrEqual(100);
  });

  it("prompts character selection when user has multiple approved characters", async () => {
    dbMocks.discordGetSignupContext.mockResolvedValueOnce({
      guild_slug: "test-guild",
      actor_role: "raider",
      raid_id: RAID_ID,
      raid_name: "Onyxia's Lair",
      raid_status: "open",
      deadline_passed: false,
      approved_characters: [
        {
          id: CHAR_ID_1,
          name: "Mc Einar",
          class_name: "Paladin",
          main_spec: "Retribution",
          off_spec: "Protection",
        },
        {
          id: CHAR_ID_2,
          name: "Alt Knight",
          class_name: "Paladin",
          main_spec: "Holy",
          off_spec: null,
        },
      ],
    });

    const res = await postInteraction({
      id: "signup-multi-1",
      type: 3,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { custom_id: `raid_signup:${RAID_ID}:going` },
    });
    const json = await res.json();
    expect(json.type).toBe(4);
    expect(json.data.flags).toBe(64);
    const select = json.data.components[0].components[0];
    expect(select.type).toBe(3);
    expect(select.custom_id).toBe(`raid_signup_pick:${RAID_ID}:going`);
    expect(select.custom_id.length).toBeLessThanOrEqual(100);
    expect(select.options).toHaveLength(2);
    for (const opt of select.options) {
      expect(opt.label.length).toBeLessThanOrEqual(100);
      expect(opt.description.length).toBeLessThanOrEqual(100);
    }
  });

  it("uses DEFERRED_UPDATE_MESSAGE (type 6) for button-triggered bulk DMs and removes buttons in follow-up", async () => {
    dbMocks.discordGetReminderContext.mockResolvedValueOnce({
      guild_id: "g-1",
      guild_slug: "test-guild",
      channel_id: "ch-1",
      mention_role_id: null,
      raid_id: RAID_ID,
      raid_name: "Barrow Deeps",
      start_at: "2026-12-20T19:00:00.000Z",
      raid_status: "open",
      template_body: "Sign up for {raid_name} at {raid_link}",
      recipients: [
        { user_id: "u1", discord_user_id: "111", display_name: "Alice" },
        { user_id: "u2", discord_user_id: "999", display_name: "ClosedDmRaider" },
      ],
    });

    const res = await postInteraction({
      id: "remind-btn-1",
      type: 3,
      application_id: "app-1",
      token: "tok-1",
      guild_id: "guild-1",
      user: { id: "officer-1" },
      data: { custom_id: `remind_send:signup_reminder:${RAID_ID}:0` },
    });
    const json = await res.json();
    expect(json.type).toBe(6); // DEFERRED_UPDATE_MESSAGE (in-place update, prevents double click)
    expect(afterCallbacks).toHaveLength(1);

    await afterCallbacks[0]!();
    expect(restMocks.sendBulkSignupReminderDms).toHaveBeenCalledTimes(1);
    expect(dbMocks.discordRecordReminderAudit).toHaveBeenCalledTimes(1);
    expect(
      restMocks.editDiscordInteractionOriginalResponse,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationId: "app-1",
        interactionToken: "tok-1",
        payload: expect.objectContaining({
          components: [],
          content: expect.stringContaining("ClosedDmRaider"),
        }),
      }),
    );
  });

  it("uses DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE (type 5) for modal-triggered bulk DMs and catches after() errors", async () => {
    dbMocks.discordGetReminderContext.mockResolvedValueOnce({
      guild_id: "g-1",
      guild_slug: "test-guild",
      channel_id: "ch-1",
      mention_role_id: null,
      raid_id: RAID_ID,
      raid_name: "Barrow Deeps",
      start_at: "2026-12-20T19:00:00.000Z",
      raid_status: "open",
      template_body: "Default",
      recipients: [
        { user_id: "u1", discord_user_id: "111", display_name: "Alice" },
      ],
    });
    restMocks.sendBulkSignupReminderDms.mockRejectedValueOnce(
      new Error("unexpected discord outage"),
    );

    const res = await postInteraction({
      id: "remind-modal-1",
      type: 5,
      application_id: "app-1",
      token: "tok-2",
      guild_id: "guild-1",
      user: { id: "officer-1" },
      data: {
        custom_id: `remind_modal:signup_reminder:${RAID_ID}:0`,
        components: [
          {
            components: [
              { custom_id: "reminder_message", value: "Custom reminder text!" },
            ],
          },
        ],
      },
    });
    const json = await res.json();
    expect(json.type).toBe(5);
    expect(json.data.flags).toBe(64);
    expect(afterCallbacks).toHaveLength(1);

    await afterCallbacks[0]!();
    expect(
      restMocks.editDiscordInteractionOriginalResponse,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          components: [],
          content: expect.stringContaining("unexpected error"),
        }),
      }),
    );
  });

  it("blocks non-officers immediately on /remind even when multiple active raids exist", async () => {
    dbMocks.discordListActiveRaids.mockResolvedValueOnce([
      {
        raid_id: RAID_ID,
        raid_name: "Raid 1",
        raid_type_id: "barrow_deeps",
        start_at: "2026-12-20T19:00:00.000Z",
        signup_deadline: "2026-12-20T18:00:00.000Z",
        status: "open",
        guild_slug: "test-guild",
      },
      {
        raid_id: RAID_ID_2,
        raid_name: "Raid 2",
        raid_type_id: "hyjal_summit",
        start_at: "2026-12-21T19:00:00.000Z",
        signup_deadline: "2026-12-21T18:00:00.000Z",
        status: "open",
        guild_slug: "test-guild",
      },
    ]);
    dbMocks.discordGetReminderContext.mockResolvedValueOnce({
      error: "forbidden",
    });

    const res = await postInteraction({
      id: "remind-raider-block",
      type: 2,
      guild_id: "guild-1",
      user: { id: "raider-1" },
      data: {
        name: "remind",
        options: [{ name: "type", value: "raid_reminder" }],
      },
    });
    const json = await res.json();
    expect(json.type).toBe(4);
    expect(json.data.flags).toBe(64);
    expect(json.data.content).toContain("Only guild Officers");
    expect(json.data.components).toBeUndefined();
  });

  it("keeps remind_edit modal title, label, placeholder, and custom_id within Discord limits", async () => {
    dbMocks.discordGetReminderContext.mockResolvedValueOnce({
      raid_id: RAID_ID,
      template_body: "Custom body",
    });

    const res = await postInteraction({
      id: "remind-edit-1",
      type: 3,
      guild_id: "guild-1",
      user: { id: "officer-1" },
      data: { custom_id: `remind_edit:signup_reminder:${RAID_ID}:0` },
    });
    const json = await res.json();
    expect(json.type).toBe(9);
    expect(json.data.title.length).toBeLessThanOrEqual(45);
    expect(json.data.custom_id.length).toBeLessThanOrEqual(100);
    const input = json.data.components[0].components[0];
    expect(input.label.length).toBeLessThanOrEqual(45);
    expect(input.placeholder.length).toBeLessThanOrEqual(100);
  });

  it("updates /consumes checklist state without redundant second DB context fetch and stays private", async () => {
    dbMocks.discordGetPersonalConsumesContext.mockResolvedValueOnce({
      guild_slug: "test-guild",
      raid_id: RAID_ID,
      raid_name: "Hyjal Summit",
      source: "preliminary",
      character_name: "Mc Einar",
      class_name: "Paladin",
      assigned_spec: "Retribution",
      assigned_role: "dps",
      rules: [
        {
          itemName: "Elixir of the Mongoose",
          quantity: 5,
          targetClass: "Paladin",
          targetRole: "dps",
          note: null,
        },
      ],
      checked_keys: [],
    });
    dbMocks.discordToggleConsumeCheck.mockResolvedValueOnce(true);

    const res = await postInteraction({
      id: "consume-toggle-1",
      type: 3,
      guild_id: "guild-1",
      user: { id: "user-1" },
      data: { custom_id: `consume_toggle:${RAID_ID}:0` },
    });

    expect(dbMocks.discordGetPersonalConsumesContext).toHaveBeenCalledTimes(1);
    expect(dbMocks.discordToggleConsumeCheck).toHaveBeenCalledTimes(1);
    const json = await res.json();
    expect(json.type).toBe(7);
    expect(json.data.flags).toBe(64);
    expect(json.data.content).toContain("🟢");
    expect(json.data.content).toContain("(1/1)");
    expect(json.data.components[0].components[0].style).toBe(3);
  });

  it("clamps Discord announcement and roster embed lengths defensively", () => {
    const longName = "R".repeat(320);
    const announcement = formatDiscordAnnouncementPayload({
      raidId: RAID_ID,
      raidName: longName,
      catalogName: "Onyxia's Lair",
      raidSize: 40,
      startAtIso: "2026-12-20T19:00:00.000Z",
      signupDeadlineIso: "2026-12-20T18:00:00.000Z",
      raidLink: "https://example.org/g/test/raids/1",
      description: "D".repeat(5000),
    });
    expect(announcement.embeds[0]!.title.length).toBeLessThanOrEqual(256);
    expect(announcement.embeds[0]!.description!.length).toBeLessThanOrEqual(
      4096,
    );

    const roster = formatDiscordRosterPayload({
      raidName: longName,
      catalogName: "Onyxia's Lair",
      raidSize: 40,
      publishedRevision: 12,
      startAtIso: "2026-12-20T19:00:00.000Z",
      raidLink: "https://example.org/g/test/raids/1",
      slots: Array.from({ length: 40 }, (_, i) => ({
        slotIndex: i,
        groupIndex: Math.floor(i / 5),
        characterId: CHAR_ID_1,
        userId: "u1",
        characterName: "VeryLongCharacterName".repeat(5),
        className: "Paladin",
        mainSpec: "Retribution",
        offSpec: "Protection",
        assignedSpec: "Retribution",
        assignedRole: "dps",
        usedOffspec: false,
        locked: false,
      })),
    });
    expect(roster.embeds[0]!.title.length).toBeLessThanOrEqual(256);
    for (const field of roster.embeds[0]!.fields) {
      expect(field.value.length).toBeLessThanOrEqual(1024);
    }
  });
});
