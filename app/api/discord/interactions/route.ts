import { after, NextResponse } from "next/server";
import {
  computeReadinessIndicator,
  resolvePersonalConsumes,
} from "@/lib/consumes/engine";
import {
  discordClaimInteraction,
  discordGetPersonalConsumesContext,
  discordGetReminderContext,
  discordGetSignupContext,
  discordListActiveRaids,
  discordRecordReminderAudit,
  discordToggleConsumeCheck,
  discordUpsertSignup,
  isDiscordDatabaseConfigured,
} from "@/lib/discord/db";
import { sanitizeReminderMessage } from "@/lib/discord/permissions";
import {
  editDiscordInteractionOriginalResponse,
  sendBulkSignupReminderDms,
  sendRaidChannelReminder,
} from "@/lib/discord/rest";
import {
  DEFAULT_REMINDER_TEMPLATES,
  renderReminderTemplate,
  type ReminderTemplateType,
} from "@/lib/discord/templates";
import { verifyDiscordInteractionSignature } from "@/lib/discord/verify";
import { getAppUrl } from "@/lib/supabase/env";
import { resolveVerifiedSpecRole } from "@/lib/wow/spec-roles";

export const runtime = "nodejs";
export const maxDuration = 60;

const EPHEMERAL_FLAG = 64;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function buildOffspecToggleComponents(input: {
  raidId: string;
  characterId: string;
  status: "going" | "tentative" | "declined";
  offSpec: string | null | undefined;
  allowOffspec: boolean;
}): Record<string, unknown>[] {
  if (!input.offSpec || input.status === "declined") {
    return [];
  }
  const suffix = input.allowOffspec ? ": ON" : ": OFF";
  const label = `Allow Off-Spec (${input.offSpec})${suffix}`.slice(0, 80);
  return [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: input.allowOffspec ? 3 : 2,
          label,
          custom_id: `raid_os:${input.raidId}:${input.characterId}:${input.status}:${input.allowOffspec ? "0" : "1"}`,
        },
      ],
    },
  ];
}

interface DiscordInteractionBody {
  id: string;
  type: number;
  application_id?: string;
  token?: string;
  guild_id?: string;
  member?: {
    user?: { id: string; username?: string };
  };
  user?: { id: string; username?: string };
  data?: {
    name?: string;
    custom_id?: string;
    values?: string[];
    options?: { name: string; value: string }[];
    components?: {
      components?: { custom_id?: string; value?: string }[];
    }[];
  };
}

function ephemeralMessage(
  content: string,
  components?: Record<string, unknown>[],
  updateExisting = false,
) {
  return NextResponse.json({
    type: updateExisting ? 7 : 4,
    data: {
      content: content.slice(0, 2000),
      flags: EPHEMERAL_FLAG,
      allowed_mentions: { parse: [] },
      ...(components ? { components } : {}),
    },
  });
}

function buildPersonalConsumesResponse(
  payload: Awaited<ReturnType<typeof discordGetPersonalConsumesContext>>,
  updateExisting = false,
) {
  if (payload.error === "server_not_linked") {
    return ephemeralMessage(
      "This Discord server is not linked to a guild in WoW Forever Raid Manager.",
      undefined,
      updateExisting,
    );
  }
  if (payload.error === "not_guild_member") {
    const loginUrl = `${getAppUrl()}/login`;
    return ephemeralMessage(
      `Your Discord account is not linked to an active guild member yet. Sign in on the website first: ${loginUrl}`,
      undefined,
      updateExisting,
    );
  }
  if (payload.error || !payload.raid_id || !payload.guild_slug) {
    return ephemeralMessage(
      "Could not load consume checklist for this raid.",
      undefined,
      updateExisting,
    );
  }

  const raidLink = `${getAppUrl()}/g/${payload.guild_slug}/raids/${payload.raid_id}`;

  if (payload.source === "none" || !payload.class_name) {
    return ephemeralMessage(
      `You are not signed up or rostered for **${payload.raid_name}** yet.\nSign up on the website or announcement card: ${raidLink}`,
      undefined,
      updateExisting,
    );
  }

  // Decision 6a-B & 6d-B: use published assigned role or preliminary main-spec role; no checklist until role is known
  const effectiveRole =
    payload.assigned_role ??
    resolveVerifiedSpecRole(payload.class_name, payload.assigned_spec);

  const items = resolvePersonalConsumes(payload.rules ?? [], {
    className: payload.class_name,
    assignedRole: effectiveRole,
  });

  if (!effectiveRole) {
    return ephemeralMessage(
      `**${payload.raid_name}** (${payload.character_name} · ${payload.class_name})\nNo consume checklist yet because your raid role is not yet known.\nView raid: ${raidLink}`,
      undefined,
      updateExisting,
    );
  }

  if (items.length === 0) {
    return ephemeralMessage(
      `**${payload.raid_name}** (${payload.character_name} · ${effectiveRole.toUpperCase()})\nNo applicable consume requirements configured for your class and role.\nView raid: ${raidLink}`,
      undefined,
      updateExisting,
    );
  }

  const checkedSet = new Set(payload.checked_keys ?? []);
  const readiness = computeReadinessIndicator(items, checkedSet);
  const statusEmoji =
    readiness.status === "green"
      ? "🟢"
      : readiness.status === "yellow"
        ? "🟡"
        : "🔴";

  const lines = items.map((item) => {
    const isChecked = checkedSet.has(item.itemKey);
    const notePart =
      item.notes.length > 0 ? ` _(${item.notes.join("; ")})_` : "";
    return `${isChecked ? "✅" : "⬜"} **${item.quantity}× ${item.itemName}**${notePart}`;
  });

  const headerTag =
    payload.source === "published" ? "Published Role" : "Preliminary (Signup)";

  const overflowNote =
    items.length > 20
      ? ["_Showing quick-toggle buttons for the first 20 items — use the website link for the full list._"]
      : [];

  const content = [
    `${statusEmoji} **${payload.raid_name} — Personal Consumes** (${readiness.checkedCount}/${readiness.totalCount})`,
    `${payload.character_name} · ${payload.class_name} · ${effectiveRole.toUpperCase()} (${headerTag})`,
    "",
    ...lines,
    ...overflowNote,
    "",
    `Website checklist: ${raidLink}`,
  ].join("\n");

  // Discord allows up to 5 ActionRows × 5 Buttons = 25 buttons max
  const interactiveItems = items.slice(0, 20);
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < interactiveItems.length; i += 5) {
    const slice = interactiveItems.slice(i, i + 5);
    rows.push({
      type: 1,
      components: slice.map((item, offset) => {
        const idx = i + offset;
        const isChecked = checkedSet.has(item.itemKey);
        return {
          type: 2,
          style: isChecked ? 3 : 2,
          label: `${isChecked ? "✓ " : ""}${item.itemName}`.slice(0, 80),
          custom_id: `consume_toggle:${payload.raid_id}:${idx}`,
        };
      }),
    });
  }

  return ephemeralMessage(content, rows, updateExisting);
}

function buildReminderPreviewResponse(input: {
  templateType: ReminderTemplateType;
  raidId: string;
  raidName: string;
  startAtIso: string;
  guildSlug: string;
  mentionRole: boolean;
  hasConfiguredRole: boolean;
  templateBody: string;
  recipientCount: number;
  updateExisting?: boolean;
}) {
  const raidLink = `${getAppUrl()}/g/${input.guildSlug}/raids/${input.raidId}`;
  const rendered = sanitizeReminderMessage(
    renderReminderTemplate(input.templateBody, {
      raidName: input.raidName,
      startAtIso: input.startAtIso,
      raidLink,
    }),
  );

  const mentionFlag = input.mentionRole ? "1" : "0";
  const label =
    input.templateType === "signup_reminder"
      ? `Signup Reminder (Private DMs · ${input.recipientCount} non-responding approved member(s))`
      : `Raid Reminder (Raid Channel · Role mention: ${input.mentionRole ? "ON" : "OFF"})`;

  const buttons: Record<string, unknown>[] = [
    {
      type: 2,
      style: 3,
      label:
        input.templateType === "signup_reminder"
          ? `Send DMs (${input.recipientCount})`
          : "Send to Channel",
      custom_id: `remind_send:${input.templateType}:${input.raidId}:${mentionFlag}`,
      disabled:
        input.templateType === "signup_reminder" && input.recipientCount === 0,
    },
    {
      type: 2,
      style: 1,
      label: "Edit Message",
      custom_id: `remind_edit:${input.templateType}:${input.raidId}:${mentionFlag}`,
    },
  ];

  if (input.templateType === "raid_reminder" && input.hasConfiguredRole) {
    buttons.push({
      type: 2,
      style: 2,
      label: input.mentionRole ? "Role Mention: ON" : "Role Mention: OFF",
      custom_id: `remind_toggle_role:${input.raidId}:${input.mentionRole ? "0" : "1"}`,
    });
  }

  const content = [
    `**Preview — ${label}**`,
    "",
    rendered,
  ].join("\n");

  return ephemeralMessage(
    content,
    [{ type: 1, components: buttons }],
    Boolean(input.updateExisting),
  );
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");
  const publicKey = process.env.DISCORD_PUBLIC_KEY;

  const isValid = await verifyDiscordInteractionSignature({
    rawBody,
    signature,
    timestamp,
    publicKey,
  });

  if (!isValid) {
    return NextResponse.json({ error: "Invalid request signature" }, { status: 401 });
  }

  let interaction: DiscordInteractionBody;
  try {
    interaction = JSON.parse(rawBody) as DiscordInteractionBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  // 1. Discord PING verification
  if (interaction.type === 1) {
    return NextResponse.json({ type: 1 });
  }

  try {
    return await handleVerifiedInteraction(interaction);
  } catch {
    return ephemeralMessage(
      "Something went wrong while processing your Discord interaction. Please try again or use the website.",
    );
  }
}

async function handleVerifiedInteraction(interaction: DiscordInteractionBody) {
  if (!isDiscordDatabaseConfigured()) {
    return ephemeralMessage(
      "Discord database runtime (`DISCORD_DATABASE_URL`) is not configured on the server yet.",
    );
  }

  const discordServerId = interaction.guild_id;
  const actorDiscordId = interaction.member?.user?.id ?? interaction.user?.id;

  if (!discordServerId || !actorDiscordId) {
    return ephemeralMessage(
      "Commands and raid buttons must be used inside a linked guild Discord server.",
    );
  }

  // 2. Slash Commands (/consumes, /remind)
  if (interaction.type === 2) {
    const commandName = interaction.data?.name;

    if (commandName === "consumes") {
      const raids = await discordListActiveRaids(
        discordServerId,
        actorDiscordId,
      );
      if (raids.length === 0) {
        return ephemeralMessage(
          `No upcoming raids found for your guild (or your Discord account is not linked yet). Visit ${getAppUrl()}/guilds`,
        );
      }
      if (raids.length === 1) {
        const ctx = await discordGetPersonalConsumesContext(
          discordServerId,
          actorDiscordId,
          raids[0]!.raid_id,
        );
        return buildPersonalConsumesResponse(ctx, false);
      }

      return ephemeralMessage(
        "Select a raid to view your private consume checklist:",
        [
          {
            type: 1,
            components: [
              {
                type: 3, // String Select
                custom_id: "consumes_select_raid",
                placeholder: "Choose a raid",
                options: raids.slice(0, 25).map((r) => ({
                  label: r.raid_name.slice(0, 100),
                  value: r.raid_id,
                  description: `${r.status.toUpperCase()} · ${new Date(r.start_at).toUTCString().slice(0, 22)}`.slice(
                    0,
                    100,
                  ),
                })),
              },
            ],
          },
        ],
      );
    }

    if (commandName === "remind") {
      const typeOpt = interaction.data?.options?.find((o) => o.name === "type")
        ?.value as ReminderTemplateType | undefined;
      const templateType: ReminderTemplateType =
        typeOpt === "raid_reminder" ? "raid_reminder" : "signup_reminder";

      const raids = await discordListActiveRaids(
        discordServerId,
        actorDiscordId,
      );
      if (raids.length === 0) {
        return ephemeralMessage(
          "No active raids found for this guild, or you are not an active guild member.",
        );
      }

      if (raids.length === 1) {
        const ctx = await discordGetReminderContext(
          discordServerId,
          actorDiscordId,
          raids[0]!.raid_id,
          templateType,
        );
        if (ctx.error === "forbidden") {
          return ephemeralMessage(
            "Only guild Officers, Admins, or the Owner can send reminders.",
          );
        }
        if (ctx.error || !ctx.raid_id || !ctx.guild_slug || !ctx.raid_name || !ctx.start_at) {
          return ephemeralMessage("Could not load reminder preview for this raid.");
        }
        return buildReminderPreviewResponse({
          templateType,
          raidId: ctx.raid_id,
          raidName: ctx.raid_name,
          startAtIso: ctx.start_at,
          guildSlug: ctx.guild_slug,
          mentionRole: false,
          hasConfiguredRole: Boolean(ctx.mention_role_id),
          templateBody:
            ctx.template_body ?? DEFAULT_REMINDER_TEMPLATES[templateType],
          recipientCount: ctx.recipients?.length ?? 0,
        });
      }

      // Verify officer authorization up front before exposing the multi-raid reminder picker
      const firstCtx = await discordGetReminderContext(
        discordServerId,
        actorDiscordId,
        raids[0]!.raid_id,
        templateType,
      );
      if (firstCtx.error === "forbidden") {
        return ephemeralMessage(
          "Only guild Officers, Admins, or the Owner can send reminders.",
        );
      }

      return ephemeralMessage(
        `Select a raid to preview your **${templateType === "signup_reminder" ? "Signup Reminder" : "Raid Reminder"}**:`,
        [
          {
            type: 1,
            components: [
              {
                type: 3,
                custom_id: `remind_select_raid:${templateType}`,
                placeholder: "Choose a raid",
                options: raids.slice(0, 25).map((r) => ({
                  label: r.raid_name.slice(0, 100),
                  value: r.raid_id,
                  description: `${r.status.toUpperCase()} · ${new Date(r.start_at).toUTCString().slice(0, 22)}`.slice(
                    0,
                    100,
                  ),
                })),
              },
            ],
          },
        ],
      );
    }

    return ephemeralMessage("Unknown slash command.");
  }

  // 3. Message Components (Buttons & Select Menus)
  if (interaction.type === 3) {
    const customId = interaction.data?.custom_id ?? "";

    // 3a. /consumes raid picker
    if (customId === "consumes_select_raid") {
      const raidId = interaction.data?.values?.[0];
      if (!isUuid(raidId)) {
        return ephemeralMessage("No valid raid selected.", undefined, true);
      }
      const ctx = await discordGetPersonalConsumesContext(
        discordServerId,
        actorDiscordId,
        raidId,
      );
      return buildPersonalConsumesResponse(ctx, true);
    }

    // 3b. /consumes checklist item toggle
    if (customId.startsWith("consume_toggle:")) {
      const [, raidId, idxRaw] = customId.split(":");
      const idx = Number(idxRaw);
      if (!isUuid(raidId) || !Number.isInteger(idx) || idx < 0) {
        return ephemeralMessage("Invalid consume item.", undefined, true);
      }

      const claimed = await discordClaimInteraction({
        interactionId: interaction.id,
        discordServerId,
        actorDiscordId,
        actionType: "consume.toggle",
      });
      if (!claimed) {
        return ephemeralMessage("Duplicate interaction ignored.", undefined, true);
      }

      const beforeCtx = await discordGetPersonalConsumesContext(
        discordServerId,
        actorDiscordId,
        raidId,
      );
      if (beforeCtx.error) {
        return buildPersonalConsumesResponse(beforeCtx, true);
      }
      const effectiveRole =
        beforeCtx.assigned_role ??
        resolveVerifiedSpecRole(beforeCtx.class_name, beforeCtx.assigned_spec);
      const items = resolvePersonalConsumes(beforeCtx.rules ?? [], {
        className: beforeCtx.class_name,
        assignedRole: effectiveRole,
      });
      const targetItem = items[idx];
      if (!targetItem) {
        return ephemeralMessage(
          "Consume list changed — run `/consumes` again to refresh.",
          undefined,
          true,
        );
      }

      const isNowChecked = await discordToggleConsumeCheck({
        discordServerId,
        actorDiscordId,
        raidId,
        itemKey: targetItem.itemKey,
      });

      const nextCheckedKeys = new Set(beforeCtx.checked_keys ?? []);
      if (isNowChecked) {
        nextCheckedKeys.add(targetItem.itemKey);
      } else {
        nextCheckedKeys.delete(targetItem.itemKey);
      }

      return buildPersonalConsumesResponse(
        { ...beforeCtx, checked_keys: Array.from(nextCheckedKeys) },
        true,
      );
    }

    // 3c. Announcement Signup Buttons (Going / Tentative / Declined)
    if (customId.startsWith("raid_signup:")) {
      const [, raidId, status] = customId.split(":");
      if (
        !isUuid(raidId) ||
        (status !== "going" && status !== "tentative" && status !== "declined")
      ) {
        return ephemeralMessage("Invalid signup button.");
      }

      const ctx = await discordGetSignupContext(
        discordServerId,
        actorDiscordId,
        raidId,
      );

      if (ctx.error === "server_not_linked") {
        return ephemeralMessage("This Discord server is not linked to a guild.");
      }
      if (ctx.error === "account_not_linked" || ctx.error === "not_guild_member") {
        return ephemeralMessage(
          `Sign in with Discord and join the guild on the website first: ${getAppUrl()}/login`,
        );
      }
      if (ctx.error === "raid_not_found") {
        return ephemeralMessage("This raid no longer exists.");
      }
      if (ctx.raid_status === "cancelled") {
        return ephemeralMessage("This raid has been cancelled.");
      }

      const isStaff =
        ctx.actor_role === "owner" ||
        ctx.actor_role === "admin" ||
        ctx.actor_role === "officer";
      if (ctx.deadline_passed && !isStaff) {
        return ephemeralMessage(
          "The signup deadline for this raid has passed.",
        );
      }

      const approvedChars = ctx.approved_characters ?? [];
      if (approvedChars.length === 0) {
        const charUrl = `${getAppUrl()}/g/${ctx.guild_slug}/characters`;
        return ephemeralMessage(
          `You need an **approved WoW Forever character** registered on the website before signing up via Discord.\nRegister your character here: ${charUrl}`,
        );
      }

      if (approvedChars.length === 1) {
        const claimed = await discordClaimInteraction({
          interactionId: interaction.id,
          discordServerId,
          actorDiscordId,
          actionType: "raid.signup",
        });
        if (!claimed) {
          return ephemeralMessage("Duplicate signup interaction ignored.");
        }

        const char = approvedChars[0]!;
        // Preserve existing off-spec consent when re-confirming the same character; default OFF for new signups or declined
        const preserveOffspec =
          status !== "declined" &&
          ctx.current_signup?.character_id === char.id &&
          Boolean(ctx.current_signup.allow_offspec);

        const saved = await discordUpsertSignup({
          discordServerId,
          actorDiscordId,
          raidId,
          characterId: char.id,
          status,
          allowOffspec: preserveOffspec,
        });
        if (!saved.ok) {
          return ephemeralMessage(saved.error ?? "Signup failed.");
        }

        const effectiveOffspec =
          typeof saved.allow_offspec === "boolean"
            ? saved.allow_offspec
            : preserveOffspec;
        const raidLink = `${getAppUrl()}/g/${saved.guild_slug}/raids/${raidId}`;
        const components = buildOffspecToggleComponents({
          raidId,
          characterId: char.id,
          status,
          offSpec: saved.off_spec,
          allowOffspec: effectiveOffspec,
        });

        return ephemeralMessage(
          `✅ Signed up as **${status.toUpperCase()}** for **${saved.raid_name}** on **${saved.character_name}** (${saved.main_spec}).\nView raid & consumes: ${raidLink}`,
          components.length > 0 ? components : undefined,
        );
      }

      // Multiple approved characters -> prompt character selection menu
      return ephemeralMessage(
        `Select which approved character to sign up as **${status.toUpperCase()}** for **${ctx.raid_name}**:`,
        [
          {
            type: 1,
            components: [
              {
                type: 3,
                custom_id: `raid_signup_pick:${raidId}:${status}`,
                placeholder: "Select your character",
                options: approvedChars.slice(0, 25).map((c) => ({
                  label: c.name.slice(0, 100),
                  value: c.id,
                  description: `${c.class_name} · Main: ${c.main_spec}${c.off_spec ? ` / Off: ${c.off_spec}` : ""}`.slice(
                    0,
                    100,
                  ),
                })),
              },
            ],
          },
        ],
      );
    }

    // 3d. Multi-character selection submit
    if (customId.startsWith("raid_signup_pick:")) {
      const [, raidId, status] = customId.split(":");
      const characterId = interaction.data?.values?.[0];
      if (
        !isUuid(raidId) ||
        !isUuid(characterId) ||
        (status !== "going" && status !== "tentative" && status !== "declined")
      ) {
        return ephemeralMessage("Invalid character selection.", undefined, true);
      }

      const claimed = await discordClaimInteraction({
        interactionId: interaction.id,
        discordServerId,
        actorDiscordId,
        actionType: "raid.signup_pick",
      });
      if (!claimed) {
        return ephemeralMessage("Duplicate interaction ignored.", undefined, true);
      }

      const saved = await discordUpsertSignup({
        discordServerId,
        actorDiscordId,
        raidId,
        characterId,
        status,
        allowOffspec: false,
      });
      if (!saved.ok) {
        return ephemeralMessage(saved.error ?? "Signup failed.", undefined, true);
      }

      const raidLink = `${getAppUrl()}/g/${saved.guild_slug}/raids/${raidId}`;
      const components = buildOffspecToggleComponents({
        raidId,
        characterId,
        status,
        offSpec: saved.off_spec,
        allowOffspec: false,
      });

      return ephemeralMessage(
        `✅ Signed up as **${status.toUpperCase()}** for **${saved.raid_name}** on **${saved.character_name}** (${saved.main_spec}).\nView raid & consumes: ${raidLink}`,
        components,
        true,
      );
    }

    // 3e. Off-spec consent toggle after signup
    if (customId.startsWith("raid_os:")) {
      const [, raidId, characterId, status, nextFlag] = customId.split(":");
      const allowOffspec = nextFlag === "1";
      if (
        !isUuid(raidId) ||
        !isUuid(characterId) ||
        (status !== "going" && status !== "tentative" && status !== "declined") ||
        (nextFlag !== "0" && nextFlag !== "1")
      ) {
        return ephemeralMessage("Invalid off-spec toggle.", undefined, true);
      }

      const claimed = await discordClaimInteraction({
        interactionId: interaction.id,
        discordServerId,
        actorDiscordId,
        actionType: "raid.signup_offspec",
      });
      if (!claimed) {
        return ephemeralMessage("Duplicate interaction ignored.", undefined, true);
      }

      const saved = await discordUpsertSignup({
        discordServerId,
        actorDiscordId,
        raidId,
        characterId,
        status,
        allowOffspec,
      });
      if (!saved.ok) {
        return ephemeralMessage(saved.error ?? "Update failed.", undefined, true);
      }

      const raidLink = `${getAppUrl()}/g/${saved.guild_slug}/raids/${raidId}`;
      const components = buildOffspecToggleComponents({
        raidId,
        characterId,
        status,
        offSpec: saved.off_spec,
        allowOffspec,
      });

      return ephemeralMessage(
        `✅ Signup updated: **${status.toUpperCase()}** for **${saved.raid_name}** on **${saved.character_name}** (Off-spec ${allowOffspec ? "accepted" : "declined"}).\nView raid & consumes: ${raidLink}`,
        components,
        true,
      );
    }

    // 3f. /remind raid picker
    if (customId.startsWith("remind_select_raid:")) {
      const [, rawType] = customId.split(":");
      const templateType: ReminderTemplateType =
        rawType === "raid_reminder" ? "raid_reminder" : "signup_reminder";
      const raidId = interaction.data?.values?.[0];
      if (!isUuid(raidId)) {
        return ephemeralMessage("No valid raid selected.", undefined, true);
      }

      const ctx = await discordGetReminderContext(
        discordServerId,
        actorDiscordId,
        raidId,
        templateType,
      );
      if (ctx.error === "forbidden") {
        return ephemeralMessage(
          "Only guild Officers, Admins, or the Owner can send reminders.",
          undefined,
          true,
        );
      }
      if (ctx.error || !ctx.raid_id || !ctx.guild_slug || !ctx.raid_name || !ctx.start_at) {
        return ephemeralMessage("Could not load reminder preview.", undefined, true);
      }

      return buildReminderPreviewResponse({
        templateType,
        raidId: ctx.raid_id,
        raidName: ctx.raid_name,
        startAtIso: ctx.start_at,
        guildSlug: ctx.guild_slug,
        mentionRole: false,
        hasConfiguredRole: Boolean(ctx.mention_role_id),
        templateBody:
          ctx.template_body ?? DEFAULT_REMINDER_TEMPLATES[templateType],
        recipientCount: ctx.recipients?.length ?? 0,
        updateExisting: true,
      });
    }

    // 3g. /remind role mention toggle (Raid reminder only)
    if (customId.startsWith("remind_toggle_role:")) {
      const [, raidId, nextFlag] = customId.split(":");
      if (!isUuid(raidId)) return ephemeralMessage("Invalid raid.", undefined, true);

      const ctx = await discordGetReminderContext(
        discordServerId,
        actorDiscordId,
        raidId,
        "raid_reminder",
      );
      if (ctx.error || !ctx.raid_id || !ctx.guild_slug || !ctx.raid_name || !ctx.start_at) {
        return ephemeralMessage("Unauthorized or raid not found.", undefined, true);
      }

      return buildReminderPreviewResponse({
        templateType: "raid_reminder",
        raidId: ctx.raid_id,
        raidName: ctx.raid_name,
        startAtIso: ctx.start_at,
        guildSlug: ctx.guild_slug,
        mentionRole: nextFlag === "1",
        hasConfiguredRole: Boolean(ctx.mention_role_id),
        templateBody:
          ctx.template_body ?? DEFAULT_REMINDER_TEMPLATES.raid_reminder,
        recipientCount: 0,
        updateExisting: true,
      });
    }

    // 3h. /remind Edit Message modal trigger (Decision 8B)
    if (customId.startsWith("remind_edit:")) {
      const [, rawType, raidId, mentionFlag] = customId.split(":");
      const templateType: ReminderTemplateType =
        rawType === "raid_reminder" ? "raid_reminder" : "signup_reminder";
      if (!isUuid(raidId)) return ephemeralMessage("Invalid raid.");

      const ctx = await discordGetReminderContext(
        discordServerId,
        actorDiscordId,
        raidId,
        templateType,
      );
      if (ctx.error === "forbidden" || !ctx.raid_id) {
        return ephemeralMessage("Only Officers, Admins, or Owner can edit reminders.");
      }

      const prefill =
        ctx.template_body ?? DEFAULT_REMINDER_TEMPLATES[templateType];

      return NextResponse.json({
        type: 9, // MODAL
        data: {
          custom_id: `remind_modal:${templateType}:${raidId}:${mentionFlag ?? "0"}`,
          title:
            templateType === "signup_reminder"
              ? "Edit Signup Reminder (DMs)"
              : "Edit Raid Reminder (Channel)",
          components: [
            {
              type: 1,
              components: [
                {
                  type: 4, // Text Input
                  custom_id: "reminder_message",
                  label: "Reminder message",
                  placeholder:
                    "Supports {raid_name}, {raid_time}, {pull_time}, {raid_link}",
                  style: 2, // Paragraph
                  required: true,
                  min_length: 5,
                  max_length: 1800,
                  value: prefill.slice(0, 1800),
                },
              ],
            },
          ],
        },
      });
    }

    // 3i. /remind Send button (Synchronous for Raid Channel; Deferred + after() for Bulk Signup DMs)
    if (customId.startsWith("remind_send:")) {
      const [, rawType, raidId, mentionFlag] = customId.split(":");
      const templateType: ReminderTemplateType =
        rawType === "raid_reminder" ? "raid_reminder" : "signup_reminder";
      if (!isUuid(raidId)) return ephemeralMessage("Invalid raid.", undefined, true);

      return handleReminderDispatch({
        interaction,
        discordServerId,
        actorDiscordId,
        raidId,
        templateType,
        mentionRole: mentionFlag === "1",
        customMessageOverride: null,
        updateExistingOnSync: true,
      });
    }

    return ephemeralMessage("Unsupported interaction.");
  }

  // 4. Modal Submit (Edited /remind message)
  if (interaction.type === 5) {
    const customId = interaction.data?.custom_id ?? "";
    if (customId.startsWith("remind_modal:")) {
      const [, rawType, raidId, mentionFlag] = customId.split(":");
      const templateType: ReminderTemplateType =
        rawType === "raid_reminder" ? "raid_reminder" : "signup_reminder";
      const editedText =
        interaction.data?.components?.[0]?.components?.[0]?.value?.trim() ?? "";

      if (!isUuid(raidId) || editedText.length < 5) {
        return ephemeralMessage("Reminder message cannot be empty.");
      }

      return handleReminderDispatch({
        interaction,
        discordServerId,
        actorDiscordId,
        raidId,
        templateType,
        mentionRole: mentionFlag === "1",
        customMessageOverride: editedText,
        updateExistingOnSync: false,
      });
    }
  }

  return ephemeralMessage("Unsupported interaction type.");
}

async function handleReminderDispatch(input: {
  interaction: DiscordInteractionBody;
  discordServerId: string;
  actorDiscordId: string;
  raidId: string;
  templateType: ReminderTemplateType;
  mentionRole: boolean;
  customMessageOverride: string | null;
  updateExistingOnSync: boolean;
}) {
  // Duplicate execution guard
  const claimed = await discordClaimInteraction({
    interactionId: input.interaction.id,
    discordServerId: input.discordServerId,
    actorDiscordId: input.actorDiscordId,
    actionType: `remind.${input.templateType}`,
  });

  if (!claimed) {
    return ephemeralMessage(
      "This reminder interaction was already processed (duplicate prevented).",
      [],
      input.updateExistingOnSync,
    );
  }

  const ctx = await discordGetReminderContext(
    input.discordServerId,
    input.actorDiscordId,
    input.raidId,
    input.templateType,
  );

  if (ctx.error === "forbidden") {
    return ephemeralMessage(
      "Only guild Officers, Admins, or the Owner can send reminders.",
      [],
      input.updateExistingOnSync,
    );
  }

  if (
    ctx.error ||
    !ctx.raid_id ||
    !ctx.guild_slug ||
    !ctx.raid_name ||
    !ctx.start_at ||
    !ctx.channel_id
  ) {
    return ephemeralMessage(
      "Could not resolve guild Discord channel or raid details.",
      [],
      input.updateExistingOnSync,
    );
  }

  const raidLink = `${getAppUrl()}/g/${ctx.guild_slug}/raids/${ctx.raid_id}`;
  const rawBody =
    input.customMessageOverride ??
    ctx.template_body ??
    DEFAULT_REMINDER_TEMPLATES[input.templateType];
  const renderedMessage = renderReminderTemplate(rawBody, {
    raidName: ctx.raid_name,
    startAtIso: ctx.start_at,
    raidLink,
  });

  // Fast synchronous channel post for Raid Reminder (Decision 3B)
  if (input.templateType === "raid_reminder") {
    const sent = await sendRaidChannelReminder({
      channelId: ctx.channel_id,
      rawMessage: renderedMessage,
      mentionRole: input.mentionRole,
      configuredRoleId: ctx.mention_role_id ?? null,
    });

    if (!sent.ok) {
      return ephemeralMessage(
        `❌ Failed to post raid reminder: ${sent.message}`,
        [],
        input.updateExistingOnSync,
      );
    }

    await discordRecordReminderAudit({
      discordServerId: input.discordServerId,
      actorDiscordId: input.actorDiscordId,
      raidId: ctx.raid_id,
      action: "discord.raid_reminder_sent",
      metadata: {
        via: "discord_slash",
        mention_role: input.mentionRole,
        message_id: sent.data.id,
      },
    });

    return ephemeralMessage(
      `✅ Raid reminder posted to <#${ctx.channel_id}> (role mention: ${input.mentionRole ? "ON" : "OFF"}).`,
      [],
      input.updateExistingOnSync,
    );
  }

  // Deferred processing for Bulk Signup Reminder DMs (Decision 3B + 7B)
  const recipients = (ctx.recipients ?? []).map((r) => ({
    discordUserId: r.discord_user_id,
    displayName: r.display_name,
  }));

  const appId =
    input.interaction.application_id ?? process.env.DISCORD_APPLICATION_ID ?? "";
  const interactionToken = input.interaction.token ?? "";

  after(async () => {
    try {
      const report = await sendBulkSignupReminderDms({
        message: renderedMessage,
        recipients,
      });

      await discordRecordReminderAudit({
        discordServerId: input.discordServerId,
        actorDiscordId: input.actorDiscordId,
        raidId: ctx.raid_id!,
        action: "discord.signup_reminder_sent",
        metadata: {
          via: "discord_slash",
          total_recipients: report.totalRecipients,
          sent_count: report.sentCount,
          failed_count: report.failed.length,
        },
      }).catch(() => {});

      const failureLines =
        report.failed.length > 0
          ? [
              "",
              `**Delivery failures (${report.failed.length}):**`,
              ...report.failed
                .slice(0, 15)
                .map((f) => `• ${f.displayName}: ${f.reason}`),
            ]
          : [];

      if (appId && interactionToken) {
        await editDiscordInteractionOriginalResponse({
          applicationId: appId,
          interactionToken,
          payload: {
            content: [
              `✅ **Signup Reminder DMs complete** for **${ctx.raid_name}**`,
              `Delivered: **${report.sentCount}/${report.totalRecipients}** (non-responding members with approved characters).`,
              ...failureLines,
            ]
              .join("\n")
              .slice(0, 2000),
            components: [],
            allowed_mentions: { parse: [] },
          },
        });
      }
    } catch {
      if (appId && interactionToken) {
        await editDiscordInteractionOriginalResponse({
          applicationId: appId,
          interactionToken,
          payload: {
            content:
              "❌ An unexpected error occurred while sending signup reminder DMs. Please check Discord permissions and try again.",
            components: [],
            allowed_mentions: { parse: [] },
          },
        });
      }
    }
  });

  if (input.updateExistingOnSync) {
    // Button click on preview message -> defer updating the existing preview in place (removes double-send risk)
    return NextResponse.json({
      type: 6, // DEFERRED_UPDATE_MESSAGE
    });
  }

  return NextResponse.json({
    type: 5, // DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE (ephemeral)
    data: { flags: EPHEMERAL_FLAG },
  });
}
