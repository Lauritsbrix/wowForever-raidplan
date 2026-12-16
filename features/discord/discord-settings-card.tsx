"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Search,
  Unlink,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import {
  inspectDiscordServerAction,
  saveDiscordIntegrationAction,
  saveReminderTemplateAction,
  unlinkDiscordIntegrationAction,
} from "@/features/discord/actions";
import type { GuildDiscordSettingsData } from "@/features/discord/queries";
import type { VerifiedDiscordServerInfo } from "@/lib/discord/rest";

interface DiscordSettingsCardProps {
  guildId: string;
  botInstallUrl: string | null;
  botConfigured: boolean;
  settings: GuildDiscordSettingsData;
}

export function DiscordSettingsCard({
  guildId,
  botInstallUrl,
  botConfigured,
  settings,
}: DiscordSettingsCardProps) {
  const router = useRouter();
  const [serverId, setServerId] = React.useState(
    settings.integration?.discordServerId ?? "",
  );
  const [verifiedServer, setVerifiedServer] =
    React.useState<VerifiedDiscordServerInfo | null>(null);
  const [channelId, setChannelId] = React.useState(
    settings.integration?.channelId ?? "",
  );
  const [mentionRoleId, setMentionRoleId] = React.useState(
    settings.integration?.mentionRoleId ?? "",
  );

  const [signupTemplate, setSignupTemplate] = React.useState(
    settings.templates.signup_reminder,
  );
  const [raidTemplate, setRaidTemplate] = React.useState(
    settings.templates.raid_reminder,
  );

  const [busy, setBusy] = React.useState(false);
  const [unlinkOpen, setUnlinkOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  async function handleInspectServer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await inspectDiscordServerAction({
      guildId,
      discordServerId: serverId,
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Could not verify Discord server permissions.");
      setVerifiedServer(null);
      setBusy(false);
      return;
    }

    setVerifiedServer(res.data);
    setChannelId(
      res.data.channels.find((c) => c.id === channelId)?.id ??
        res.data.channels[0]?.id ??
        "",
    );
    setNotice(
      `Verified Manage Server permissions on "${res.data.serverName}". Select your raid channel below and save.`,
    );
    setBusy(false);
  }

  async function handleSaveLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await saveDiscordIntegrationAction({
      guildId,
      discordServerId: serverId,
      channelId,
      mentionRoleId,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save Discord link.");
      setBusy(false);
      return;
    }

    setNotice("Discord server, raid channel, and optional role saved.");
    setBusy(false);
    router.refresh();
  }

  async function handleConfirmUnlink() {
    setBusy(true);
    setError(null);
    const res = await unlinkDiscordIntegrationAction(guildId);
    if (!res.ok) {
      setError(res.error ?? "Could not unlink Discord server.");
    } else {
      setVerifiedServer(null);
      setServerId("");
      setChannelId("");
      setMentionRoleId("");
      setNotice("Discord server unlinked.");
      router.refresh();
    }
    setBusy(false);
    setUnlinkOpen(false);
  }

  async function handleSaveTemplate(
    templateType: "signup_reminder" | "raid_reminder",
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await saveReminderTemplateAction({
      guildId,
      templateType,
      bodyTemplate:
        templateType === "signup_reminder" ? signupTemplate : raidTemplate,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save template.");
    } else {
      setNotice(
        templateType === "signup_reminder"
          ? "Signup reminder template saved."
          : "Raid reminder template saved.",
      );
      router.refresh();
    }
    setBusy(false);
  }

  return (
    <div className="space-y-6">
      {/* Discord Server Link Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-[#0a84ff]" />
            <div>
              <CardTitle>Discord Server Integration</CardTitle>
              <CardDescription>
                Strict 1:1 link between this guild and your Discord server.
                Server management permissions are verified server-side.
              </CardDescription>
            </div>
          </div>
          {settings.integration ? (
            <Badge variant="success">Connected</Badge>
          ) : (
            <Badge variant="neutral">Not linked</Badge>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {!botConfigured ? (
            <ErrorBanner
              title="Discord bot environment variables missing"
              message="Configure DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN, DISCORD_PUBLIC_KEY, and DISCORD_DATABASE_URL on the server."
            />
          ) : null}

          {botInstallUrl ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#111115] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#f5f5f7]">
                  Step 1 · Install bot on your guild&apos;s Discord server
                </p>
                <p className="mt-0.5 text-[11px] text-[#a1a1aa]">
                  Least-privilege permissions only: View Channel, Send Messages,
                  Embed Links, Slash Commands.
                </p>
              </div>
              <Button asChild size="sm" variant="secondary" className="shrink-0">
                <a href={botInstallUrl} target="_blank" rel="noreferrer">
                  Install Bot
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
            </div>
          ) : null}

          {settings.integration ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-[#30d158]/25 bg-[#30d158]/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-[#f5f5f7]">
                  {settings.integration.discordServerName ??
                    settings.integration.discordServerId}
                </p>
                <p className="mt-0.5 text-[#a1a1aa]">
                  Raid channel:{" "}
                  <span className="font-mono text-[#f5f5f7]">
                    #{settings.integration.channelName ?? settings.integration.channelId}
                  </span>
                  {" · "}Optional role mention:{" "}
                  <span className="text-[#f5f5f7]">
                    {settings.integration.mentionRoleName
                      ? `@${settings.integration.mentionRoleName}`
                      : "None"}
                  </span>
                </p>
              </div>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => setUnlinkOpen(true)}
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink
              </Button>
            </div>
          ) : null}

          {/* Step 2: Verify Discord Server ID */}
          <form onSubmit={handleInspectServer} className="space-y-2">
            <Label htmlFor="discord-server-id">
              Step 2 · Discord Server ID (Right-click server → Copy Server ID)
            </Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="discord-server-id"
                required
                placeholder="e.g. 123456789012345678"
                value={serverId}
                onChange={(e) => {
                  setServerId(e.target.value);
                  setVerifiedServer(null);
                }}
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={busy || !botConfigured}
                className="shrink-0"
              >
                <Search className="h-4 w-4" />
                Verify server
              </Button>
            </div>
          </form>

          {/* Step 3: Select Raid Channel & Optional Role */}
          {verifiedServer ? (
            <form
              onSubmit={handleSaveLink}
              className="space-y-4 rounded-2xl border border-white/10 bg-[#141419] p-4"
            >
              <p className="text-xs font-semibold text-[#f5f5f7]">
                Step 3 · Configure channel &amp; optional role on{" "}
                <span className="text-[#9d6bff]">
                  {verifiedServer.serverName}
                </span>
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="discord-channel-select">Raid channel</Label>
                  <Select
                    id="discord-channel-select"
                    required
                    value={channelId}
                    onChange={(e) => setChannelId(e.target.value)}
                  >
                    {verifiedServer.channels.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        #{ch.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="discord-role-select">
                    Optional raid role mention (OFF by default)
                  </Label>
                  <Select
                    id="discord-role-select"
                    value={mentionRoleId}
                    onChange={(e) => setMentionRoleId(e.target.value)}
                  >
                    <option value="">No role mention configured</option>
                    {verifiedServer.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        @{r.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" disabled={busy || !channelId}>
                  {busy ? "Saving…" : "Save Discord link"}
                </Button>
              </div>
            </form>
          ) : null}

          {error ? <ErrorBanner message={error} /> : null}
          {notice ? (
            <div className="flex items-center gap-2 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 px-4 py-2.5 text-xs font-medium text-[#5ee17d]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Exactly Two Editable Manual Reminder Templates */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#9d6bff]" />
            <div>
              <CardTitle>Manual Reminder Templates</CardTitle>
              <CardDescription>
                Two editable templates per guild (manual sending only — no
                scheduled cron). Placeholders:{" "}
                <span className="font-mono text-[#f5f5f7]">
                  {"{raid_name}"}, {"{raid_time}"}, {"{pull_time}"},{" "}
                  {"{raid_link}"}
                </span>
                .
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Signup Reminder Template */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="tpl-signup-reminder">
                1. Signup Reminder (Private DMs to non-responding members with
                approved characters)
              </Label>
            </div>
            <textarea
              id="tpl-signup-reminder"
              rows={3}
              maxLength={1800}
              value={signupTemplate}
              onChange={(e) => setSignupTemplate(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#101014] p-3 text-sm text-[#f5f5f7] placeholder:text-[#6e6e76] focus:border-[#0a84ff] focus:outline-none"
            />
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => handleSaveTemplate("signup_reminder")}
              >
                Save signup template
              </Button>
            </div>
          </div>

          {/* Raid Reminder Template */}
          <div className="space-y-2 border-t border-white/[0.07] pt-4">
            <Label htmlFor="tpl-raid-reminder">
              2. Raid Reminder (Posted to configured raid channel · @everyone /
              @here always blocked)
            </Label>
            <textarea
              id="tpl-raid-reminder"
              rows={3}
              maxLength={1800}
              value={raidTemplate}
              onChange={(e) => setRaidTemplate(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#101014] p-3 text-sm text-[#f5f5f7] placeholder:text-[#6e6e76] focus:border-[#0a84ff] focus:outline-none"
            />
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => handleSaveTemplate("raid_reminder")}
              >
                Save raid template
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={unlinkOpen}
        onOpenChange={setUnlinkOpen}
        eyebrow="Discord Integration"
        title="Unlink"
        accentWord="Discord?"
        description="Disconnect this Discord server from your guild. Announcements, /consumes, and /remind will stop working until a server is linked again."
        confirmLabel="Unlink server"
        busy={busy}
        onConfirm={handleConfirmUnlink}
      />
    </div>
  );
}
