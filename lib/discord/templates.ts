import type { DraftRosterSlot } from "@/lib/draft/engine";

export type ReminderTemplateType = "signup_reminder" | "raid_reminder";

export const DEFAULT_REMINDER_TEMPLATES: Record<ReminderTemplateType, string> =
  {
    signup_reminder:
      "Hey! You haven't responded yet for **{raid_name}** on {raid_time}. Please sign up here: {raid_link}",
    raid_reminder:
      "**{raid_name}** starts on {raid_time} (pull {pull_time}). Check your group and personal consumes: {raid_link}",
  };

export function renderReminderTemplate(
  template: string,
  vars: {
    raidName: string;
    startAtIso: string;
    raidLink: string;
  },
): string {
  const unix = Math.floor(Date.parse(vars.startAtIso) / 1000);
  const fullTimestamp = Number.isFinite(unix) ? `<t:${unix}:F>` : vars.startAtIso;
  const pullTimestamp = Number.isFinite(unix) ? `<t:${unix}:t>` : vars.startAtIso;

  return template
    .replace(/\{raid_name\}/gi, vars.raidName)
    .replace(/\{raid_time\}/gi, fullTimestamp)
    .replace(/\{pull_time\}/gi, pullTimestamp)
    .replace(/\{raid_link\}/gi, vars.raidLink)
    .trim();
}

export function formatDiscordAnnouncementPayload(input: {
  raidId: string;
  raidName: string;
  catalogName: string;
  raidSize: number;
  startAtIso: string;
  signupDeadlineIso: string;
  raidLink: string;
  description?: string | null;
}) {
  const startUnix = Math.floor(Date.parse(input.startAtIso) / 1000);
  const deadlineUnix = Math.floor(Date.parse(input.signupDeadlineIso) / 1000);

  return {
    content: "",
    allowed_mentions: { parse: [] as never[] },
    embeds: [
      {
        title: input.raidName.slice(0, 256),
        description: input.description?.trim().slice(0, 4096) || undefined,
        color: 0x0a84ff,
        fields: [
          {
            name: "Raid",
            value: `${input.catalogName} (${input.raidSize} players)`.slice(0, 1024),
            inline: true,
          },
          {
            name: "Start Time",
            value: `<t:${startUnix}:F> (<t:${startUnix}:R>)`,
            inline: true,
          },
          {
            name: "Signup Deadline",
            value: `<t:${deadlineUnix}:F>`,
            inline: false,
          },
          {
            name: "Website",
            value: `[Open Raid Workspace](${input.raidLink})`.slice(0, 1024),
            inline: false,
          },
        ],
      },
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3, // Success (green)
            label: "Going",
            custom_id: `raid_signup:${input.raidId}:going`,
          },
          {
            type: 2,
            style: 2, // Secondary
            label: "Tentative",
            custom_id: `raid_signup:${input.raidId}:tentative`,
          },
          {
            type: 2,
            style: 4, // Danger
            label: "Declined",
            custom_id: `raid_signup:${input.raidId}:declined`,
          },
        ],
      },
    ],
  };
}

export function formatDiscordRosterPayload(input: {
  raidName: string;
  catalogName: string;
  raidSize: number;
  publishedRevision: number;
  startAtIso: string;
  raidLink: string;
  slots: readonly DraftRosterSlot[];
}) {
  const startUnix = Math.floor(Date.parse(input.startAtIso) / 1000);
  const groupCount = input.raidSize / 5;
  const fields: { name: string; value: string; inline: boolean }[] = [];

  for (let g = 0; g < groupCount; g++) {
    const groupSlots = input.slots.slice(g * 5, g * 5 + 5);
    const lines = groupSlots.map((slot, idx) => {
      if (!slot.characterId) {
        return `${idx + 1}. *Open slot*`;
      }
      const specLabel = slot.assignedSpec ?? slot.mainSpec ?? "—";
      const roleTag = slot.assignedRole
        ? ` [${slot.assignedRole.toUpperCase()}]`
        : "";
      return `${idx + 1}. **${slot.characterName}** — ${slot.className} (${specLabel}${roleTag})`;
    });
    fields.push({
      name: `Group ${g + 1}`,
      value: lines.join("\n").slice(0, 1024),
      inline: true,
    });
  }

  return {
    content: "",
    allowed_mentions: { parse: [] as never[] },
    embeds: [
      {
        title: `${input.raidName} — Published Roster`.slice(0, 256),
        description: `${input.catalogName} (${input.raidSize} players) · <t:${startUnix}:F>\n[View Roster & Personal Consumes](${input.raidLink})`.slice(
          0,
          4096,
        ),
        color: 0x30d158,
        fields,
        footer: {
          text: `Published Revision #${input.publishedRevision} · Use /consumes for your private checklist`.slice(
            0,
            2048,
          ),
        },
      },
    ],
  };
}
