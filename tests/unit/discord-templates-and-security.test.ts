import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildAllowedMentions,
  hasDiscordServerManagePermission,
  sanitizeReminderMessage,
} from "@/lib/discord/permissions";
import { sendBulkSignupReminderDms } from "@/lib/discord/rest";
import { renderReminderTemplate } from "@/lib/discord/templates";
import { verifyDiscordInteractionSignature } from "@/lib/discord/verify";

describe("Discord reminder template rendering & mention security", () => {
  it("renders {raid_name}, {raid_time}, {pull_time}, and {raid_link} from single start_at timestamp (decision 5B)", () => {
    const startIso = "2026-12-20T19:00:00.000Z";
    const unix = Math.floor(Date.parse(startIso) / 1000);

    const rendered = renderReminderTemplate(
      "Reminder for {raid_name}: {raid_time} (pull {pull_time}). Details: {raid_link}",
      {
        raidName: "Barrow Deeps",
        startAtIso: startIso,
        raidLink: "https://project-7bj55.vercel.app/g/duskwatch/raids/r1",
      },
    );

    expect(rendered).toContain("Barrow Deeps");
    expect(rendered).toContain(`<t:${unix}:F>`);
    expect(rendered).toContain(`<t:${unix}:t>`);
    expect(rendered).toContain(
      "https://project-7bj55.vercel.app/g/duskwatch/raids/r1",
    );
  });

  it("blocks @everyone, @here, and unauthorized role mentions via sanitizer and allowed_mentions", () => {
    const sanitized = sanitizeReminderMessage(
      "Hey @everyone and @here <@&999999999999999999> sign up!",
    );
    expect(sanitized).not.toContain("@everyone");
    expect(sanitized).not.toContain("@here");
    expect(sanitized).not.toContain("<@&999999999999999999>");

    // Role mention disabled by default -> parse: []
    expect(buildAllowedMentions(false, "123456789012345678")).toEqual({
      parse: [],
    });

    // Role mention explicitly enabled -> ONLY the guild's single configured role
    expect(buildAllowedMentions(true, "123456789012345678")).toEqual({
      parse: [],
      roles: ["123456789012345678"],
    });

    // Enabled without a configured role -> still blocks all mentions
    expect(buildAllowedMentions(true, null)).toEqual({
      parse: [],
    });
  });

  it("verifies Discord server management permissions (owner, ADMINISTRATOR 0x8, or MANAGE_GUILD 0x20)", () => {
    expect(
      hasDiscordServerManagePermission({
        discordUserId: "100",
        guildOwnerId: "100",
        memberRoleIds: [],
        guildRoles: [],
      }),
    ).toBe(true);

    expect(
      hasDiscordServerManagePermission({
        discordUserId: "200",
        guildOwnerId: "100",
        memberRoleIds: ["r1"],
        guildRoles: [{ id: "r1", permissions: String(0x20) }], // MANAGE_GUILD
      }),
    ).toBe(true);

    expect(
      hasDiscordServerManagePermission({
        discordUserId: "201",
        guildOwnerId: "100",
        memberRoleIds: ["r2"],
        guildRoles: [{ id: "r2", permissions: String(0x8) }], // ADMINISTRATOR
      }),
    ).toBe(true);

    // Ordinary member with only SEND_MESSAGES (0x800) must be denied
    expect(
      hasDiscordServerManagePermission({
        discordUserId: "300",
        guildOwnerId: "100",
        memberRoleIds: ["r3"],
        guildRoles: [{ id: "r3", permissions: String(0x800) }],
      }),
    ).toBe(false);
  });
});

describe("Discord Ed25519 signature verification via discord-interactions (decision 10B)", () => {
  it("accepts valid Ed25519 signatures and rejects tampered payloads or missing headers", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pubDer = publicKey.export({ type: "spki", format: "der" });
    const rawPublicKeyHex = pubDer.subarray(pubDer.length - 32).toString("hex");

    const timestamp = "1765879200";
    const body = JSON.stringify({ type: 1 });
    const signature = sign(
      null,
      Buffer.from(timestamp + body),
      privateKey,
    ).toString("hex");

    expect(
      await verifyDiscordInteractionSignature({
        rawBody: body,
        signature,
        timestamp,
        publicKey: rawPublicKeyHex,
      }),
    ).toBe(true);

    // Tampered payload fails
    expect(
      await verifyDiscordInteractionSignature({
        rawBody: JSON.stringify({ type: 2 }),
        signature,
        timestamp,
        publicKey: rawPublicKeyHex,
      }),
    ).toBe(false);

    // Missing signature fails
    expect(
      await verifyDiscordInteractionSignature({
        rawBody: body,
        signature: null,
        timestamp,
        publicKey: rawPublicKeyHex,
      }),
    ).toBe(false);
  });
});

describe("Bulk Signup Reminder DM delivery & failure reporting", () => {
  it("sends private DMs to each recipient, records per-user privacy failures, and never posts to a public channel", async () => {
    const calledUrls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      calledUrls.push(url);

      if (url.endsWith("/users/@me/channels")) {
        const callIndex = calledUrls.filter((u) =>
          u.endsWith("/users/@me/channels"),
        ).length;
        return new Response(JSON.stringify({ id: `dm-${callIndex}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/channels/dm-1/messages")) {
        return new Response(JSON.stringify({ id: "msg-1" }), { status: 200 });
      }
      if (url.endsWith("/channels/dm-2/messages")) {
        // Discord 50007: Cannot send messages to this user (DMs disabled)
        return new Response(
          JSON.stringify({ code: 50007, message: "Cannot send messages to this user" }),
          { status: 403 },
        );
      }
      return new Response("Unexpected", { status: 500 });
    });

    const report = await sendBulkSignupReminderDms({
      botToken: "test-bot-token",
      message: "Please sign up for Barrow Deeps",
      recipients: [
        { discordUserId: "111", displayName: "Player One" },
        { discordUserId: "222", displayName: "Private Player" },
      ],
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(report.sentCount).toBe(1);
    expect(report.failed).toEqual([
      expect.objectContaining({
        discordUserId: "222",
        displayName: "Private Player",
      }),
    ]);
    // Never falls back to any non-DM public channel
    expect(
      calledUrls.every(
        (u) => u.endsWith("/users/@me/channels") || u.includes("/channels/dm-"),
      ),
    ).toBe(true);
  });
});
