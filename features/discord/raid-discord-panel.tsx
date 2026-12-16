"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  Bot,
  CheckCircle2,
  Megaphone,
  Send,
  Users,
} from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import {
  postRaidAnnouncementAction,
  publishRosterToDiscordAction,
  sendWebsiteRaidReminderAction,
  sendWebsiteSignupReminderAction,
} from "@/features/discord/actions";
import type {
  GuildDiscordSettingsData,
  RaidDiscordMessageMeta,
} from "@/features/discord/queries";
import type { BulkDmDeliveryReport } from "@/lib/discord/rest";

interface RaidDiscordPanelProps {
  guildId: string;
  guildSlug: string;
  raidId: string;
  raidName: string;
  isPublished: boolean;
  isCancelled: boolean;
  discordSettings: GuildDiscordSettingsData;
  messageMeta: RaidDiscordMessageMeta;
}

export function RaidDiscordPanel({
  guildId,
  guildSlug,
  raidId,
  raidName,
  isPublished,
  isCancelled,
  discordSettings,
  messageMeta,
}: RaidDiscordPanelProps) {
  const router = useRouter();
  const integration = discordSettings.integration;

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Signup Reminder modal
  const [signupModalOpen, setSignupModalOpen] = React.useState(false);
  const [signupMessage, setSignupMessage] = React.useState(
    discordSettings.templates.signup_reminder,
  );
  const [dmReport, setDmReport] = React.useState<BulkDmDeliveryReport | null>(
    null,
  );

  // Raid Reminder modal
  const [raidModalOpen, setRaidModalOpen] = React.useState(false);
  const [raidMessage, setRaidMessage] = React.useState(
    discordSettings.templates.raid_reminder,
  );
  const [mentionRole, setMentionRole] = React.useState(false);

  async function handlePostAnnouncement() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await postRaidAnnouncementAction({ guildId, raidId });
    if (!res.ok) {
      setError(res.error ?? "Could not post announcement.");
    } else {
      setNotice("Raid announcement posted to Discord.");
      router.refresh();
    }
    setBusy(false);
  }

  async function handlePublishRoster() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await publishRosterToDiscordAction({ guildId, raidId });
    if (!res.ok || !res.data) {
      setError(res.error ?? "Could not publish roster to Discord.");
    } else {
      setNotice(
        res.data.updatedExisting
          ? "Existing Discord roster message updated."
          : "Published roster posted to Discord.",
      );
      router.refresh();
    }
    setBusy(false);
  }

  async function handleSendSignupReminder(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setDmReport(null);

    const res = await sendWebsiteSignupReminderAction({
      guildId,
      raidId,
      message: signupMessage,
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Could not send signup reminder DMs.");
      setBusy(false);
      return;
    }

    setDmReport(res.data);
    setBusy(false);
  }

  async function handleSendRaidReminder(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await sendWebsiteRaidReminderAction({
      guildId,
      raidId,
      message: raidMessage,
      mentionRole,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not post raid reminder.");
      setBusy(false);
      return;
    }

    setRaidModalOpen(false);
    setMentionRole(false);
    setNotice("Raid reminder posted to the configured Discord channel.");
    setBusy(false);
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-[#0a84ff]" />
          <div>
            <CardTitle className="text-sm">Discord Actions (Manual)</CardTitle>
            <CardDescription>
              {integration
                ? `Linked to ${integration.discordServerName ?? integration.discordServerId} (#${integration.channelName ?? integration.channelId})`
                : "Connect your guild's Discord server in Settings to post announcements, rosters, and reminders."}
            </CardDescription>
          </div>
        </div>
        {integration ? (
          <Badge variant="success">Linked</Badge>
        ) : (
          <Button asChild size="sm" variant="secondary">
            <Link href={`/g/${guildSlug}/settings`}>Configure Discord</Link>
          </Button>
        )}
      </CardHeader>

      {integration ? (
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || isCancelled}
              onClick={handlePostAnnouncement}
            >
              <Megaphone className="h-3.5 w-3.5" />
              Post announcement
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || !isPublished || isCancelled}
              onClick={handlePublishRoster}
            >
              <Users className="h-3.5 w-3.5" />
              {messageMeta.rosterMessageId
                ? "Update Discord roster"
                : "Post roster to Discord"}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || isCancelled}
              onClick={() => {
                setSignupMessage(discordSettings.templates.signup_reminder);
                setDmReport(null);
                setSignupModalOpen(true);
              }}
            >
              <Send className="h-3.5 w-3.5" />
              Signup reminder (DMs)
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || isCancelled}
              onClick={() => {
                setRaidMessage(discordSettings.templates.raid_reminder);
                setMentionRole(false);
                setRaidModalOpen(true);
              }}
            >
              <Bell className="h-3.5 w-3.5" />
              Raid reminder (Channel)
            </Button>
          </div>

          {error ? <ErrorBanner message={error} /> : null}
          {notice ? (
            <div className="flex items-center gap-2 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 px-3.5 py-2.5 text-xs font-medium text-[#5ee17d]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          ) : null}
        </CardContent>
      ) : null}

      {/* Signup Reminder (Private DMs) Modal */}
      <AppClipDialog
        open={signupModalOpen}
        onOpenChange={setSignupModalOpen}
        eyebrow="Manual Signup Reminder"
        title="Send private"
        accentWord="DMs."
        subtitle={`Targets ONLY active guild members with approved characters who have not responded to ${raidName}. Never falls back to a public channel.`}
      >
        <form onSubmit={handleSendSignupReminder} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="web-signup-msg">
              Message (supports {"{raid_name}"}, {"{raid_time}"},{" "}
              {"{pull_time}"}, {"{raid_link}"})
            </Label>
            <textarea
              id="web-signup-msg"
              rows={4}
              required
              minLength={5}
              maxLength={1800}
              value={signupMessage}
              onChange={(e) => setSignupMessage(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#101014] p-3 text-sm text-[#f5f5f7] focus:border-[#0a84ff] focus:outline-none"
            />
          </div>

          {dmReport ? (
            <div className="space-y-2 rounded-2xl border border-white/10 bg-[#141419] p-3.5 text-xs">
              <p className="font-semibold text-[#f5f5f7]">
                Delivery report: {dmReport.sentCount} / {dmReport.totalRecipients}{" "}
                DM(s) sent
              </p>
              {dmReport.totalRecipients === 0 ? (
                <p className="text-[#a1a1aa]">
                  Every active member with an approved character has already
                  responded.
                </p>
              ) : null}
              {dmReport.failed.length > 0 ? (
                <div className="space-y-1 text-[#ff7b72]">
                  <p className="font-semibold">
                    Failed deliveries ({dmReport.failed.length}):
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {dmReport.failed.map((f) => (
                      <li key={f.discordUserId}>
                        {f.displayName}: {f.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSignupModalOpen(false)}
            >
              Close
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Sending DMs…" : "Send DMs"}
            </Button>
          </div>
        </form>
      </AppClipDialog>

      {/* Raid Reminder (Channel) Modal */}
      <AppClipDialog
        open={raidModalOpen}
        onOpenChange={setRaidModalOpen}
        eyebrow="Manual Raid Reminder"
        title="Post to raid"
        accentWord="channel."
        subtitle="Posts to your guild's configured raid channel. @everyone, @here, and unauthorized mentions are always blocked."
      >
        <form onSubmit={handleSendRaidReminder} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="web-raid-msg">
              Message (supports {"{raid_name}"}, {"{raid_time}"},{" "}
              {"{pull_time}"}, {"{raid_link}"})
            </Label>
            <textarea
              id="web-raid-msg"
              rows={4}
              required
              minLength={5}
              maxLength={1800}
              value={raidMessage}
              onChange={(e) => setRaidMessage(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#101014] p-3 text-sm text-[#f5f5f7] focus:border-[#0a84ff] focus:outline-none"
            />
          </div>

          {integration?.mentionRoleId ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d4d4dc]">
              <input
                type="checkbox"
                checked={mentionRole}
                onChange={(e) => setMentionRole(e.target.checked)}
                className="h-4 w-4 accent-[#0a84ff]"
              />
              <span>
                Mention configured role{" "}
                <strong className="text-[#f5f5f7]">
                  @{integration.mentionRoleName ?? integration.mentionRoleId}
                </strong>{" "}
                (OFF by default)
              </span>
            </label>
          ) : (
            <p className="text-[11px] text-[#6e6e76]">
              No role mention configured in Settings — message will post with
              zero mentions.
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRaidModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Posting…" : "Send to channel"}
            </Button>
          </div>
        </form>
      </AppClipDialog>
    </Card>
  );
}
