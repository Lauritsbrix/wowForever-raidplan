"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Shield,
  SlidersHorizontal,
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
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import { WowClassIcon } from "@/components/ui/wow-icons";
import {
  linkBlizzardGuildAction,
  saveBlizzardRanksAction,
  syncBlizzardGuildAction,
  type GuildSyncPreviewData,
} from "@/features/blizzard-guild/actions";
import type {
  BlizzardGuildRankRecord,
  GuildBlizzardSettingsData,
} from "@/features/blizzard-guild/queries";
import { GUILD_REGIONS } from "@/features/guilds/schemas";

interface BlizzardGuildSettingsCardProps {
  guildId: string;
  defaultRegion: string;
  armoryConfigured: boolean;
  canChangeExistingLink: boolean;
  settings: GuildBlizzardSettingsData;
}

function formatUtc(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function BlizzardGuildSettingsCard({
  guildId,
  defaultRegion,
  armoryConfigured,
  canChangeExistingLink,
  settings,
}: BlizzardGuildSettingsCardProps) {
  const router = useRouter();
  const integration = settings.integration;

  const [region, setRegion] = React.useState(
    integration?.region ?? defaultRegion ?? "eu",
  );
  const [guildSlug, setGuildSlug] = React.useState(
    integration?.guildSlug ?? "",
  );
  const [editableRanks, setEditableRanks] = React.useState<
    BlizzardGuildRankRecord[]
  >(() => settings.ranks);

  // Resync local ranks when server ranks change after Sync Guild
  const serverRanksSig = React.useMemo(
    () =>
      settings.ranks
        .map(
          (r) =>
            `${r.rankIndex}:${r.label}:${r.isEligible}:${r.lastSeenMemberCount}`,
        )
        .join("|"),
    [settings.ranks],
  );
  const [rankSigState, setRankSigState] = React.useState(serverRanksSig);
  if (rankSigState !== serverRanksSig) {
    setRankSigState(serverRanksSig);
    setEditableRanks(settings.ranks);
  }

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // OD-9 A Owner/Admin link change confirmation dialog
  const [linkConfirmOpen, setLinkConfirmOpen] = React.useState(false);
  const [pendingGuildName, setPendingGuildName] = React.useState<string | null>(
    null,
  );

  // Sync Guild upcoming raid impact confirmation dialog
  const [syncPreview, setSyncPreview] =
    React.useState<GuildSyncPreviewData | null>(null);

  async function submitLink(confirmLinkChange: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await linkBlizzardGuildAction({
      guildId,
      region,
      guildSlug,
      confirmLinkChange,
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Could not link Blizzard guild.");
      setBusy(false);
      return;
    }

    if (res.data.requiresLinkChangeConfirm) {
      setPendingGuildName(res.data.guildName);
      setLinkConfirmOpen(true);
      setBusy(false);
      return;
    }

    setLinkConfirmOpen(false);
    setNotice(
      `Connected Blizzard guild "${res.data.guildName}" (${res.data.memberCount} roster members). Configure eligible ranks below.`,
    );
    setBusy(false);
    router.refresh();
  }

  async function handleLinkSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitLink(false);
  }

  async function handleSaveRanks(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await saveBlizzardRanksAction({
      guildId,
      ranks: editableRanks.map((r) => ({
        rankIndex: r.rankIndex,
        label: r.label,
        isEligible: r.isEligible,
      })),
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save rank settings.");
    } else {
      setNotice(
        "Rank labels and eligibility saved. Run Sync Guild if you want to enforce updated eligibility against current claims.",
      );
      router.refresh();
    }
    setBusy(false);
  }

  async function handleSyncGuild(confirmRaidImpact: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await syncBlizzardGuildAction({
      guildId,
      confirmRaidImpact,
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Guild synchronization failed.");
      setBusy(false);
      return;
    }

    if (!res.data.applied) {
      setSyncPreview(res.data.preview);
      setBusy(false);
      return;
    }

    setSyncPreview(null);
    const s = res.data.summary;
    setNotice(
      `Sync complete: ${s.total_roster_members ?? 0} guild members (${s.eligible_roster_members ?? 0} eligible, ${s.excluded_roster_members ?? 0} excluded${s.released_characters ? `, ${s.released_characters} character(s) released` : ""}).`,
    );
    setBusy(false);
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-[#9d6bff]" />
          <div>
            <CardTitle>Blizzard WoW Forever Guild Sync</CardTitle>
            <CardDescription>
              Connect your in-game WoW Forever guild for searchable character
              claims, rank filtering, and manual Sync Guild verification.
              Blizzard ranks never grant application permissions.
            </CardDescription>
          </div>
        </div>
        {integration ? (
          <Badge
            variant={
              integration.lastSyncStatus === "error" ? "danger" : "success"
            }
          >
            {integration.lastSyncStatus === "error"
              ? "Sync error"
              : "Connected"}
          </Badge>
        ) : (
          <Badge variant="neutral">Not connected</Badge>
        )}
      </CardHeader>

      <CardContent className="space-y-5">
        {!armoryConfigured ? (
          <ErrorBanner
            title="Blizzard API credentials missing"
            message="Configure BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET on the server to validate and sync your Blizzard guild."
          />
        ) : null}

        {integration ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#121217] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-[#f5f5f7]">
                  {integration.guildName}
                </p>
                <Badge variant="neutral">
                  {integration.region.toUpperCase()}
                </Badge>
                {integration.faction ? (
                  <Badge variant="neutral">{integration.faction}</Badge>
                ) : null}
              </div>
              <p className="tabular-nums text-[#a1a1aa]">
                Eligible pool:{" "}
                <strong className="text-[#5ee17d]">
                  {settings.eligibleMemberCount}
                </strong>{" "}
                · Excluded:{" "}
                <strong className="text-[#f5f5f7]">
                  {settings.excludedMemberCount}
                </strong>{" "}
                · Last sync:{" "}
                {integration.lastSyncedAt
                  ? `${formatUtc(integration.lastSyncedAt)} UTC`
                  : "Never"}
              </p>
              {integration.lastSyncError ? (
                <p className="text-[11px] text-[#ff7b72]">
                  Last error (previous snapshot preserved):{" "}
                  {integration.lastSyncError}
                </p>
              ) : null}
            </div>

            <Button
              type="button"
              size="sm"
              disabled={busy || !armoryConfigured}
              onClick={() => handleSyncGuild(false)}
              className="shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`}
              />
              {busy ? "Syncing…" : "Sync Guild"}
            </Button>
          </div>
        ) : null}

        {/* Connect / Change Blizzard Guild Form */}
        <form onSubmit={handleLinkSubmit} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="space-y-1.5 sm:col-span-3">
              <Label htmlFor="blizz-region">Region</Label>
              <Select
                id="blizz-region"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
              >
                {GUILD_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r.toUpperCase()}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-6">
              <Label htmlFor="blizz-guild-slug">
                WoW Forever guild name or slug
              </Label>
              <Input
                id="blizz-guild-slug"
                required
                minLength={2}
                maxLength={80}
                placeholder="e.g. dusk-watch"
                value={guildSlug}
                onChange={(e) => setGuildSlug(e.target.value)}
              />
            </div>
            <div className="flex items-end sm:col-span-3">
              <Button
                type="submit"
                variant="secondary"
                className="w-full"
                disabled={
                  busy ||
                  !armoryConfigured ||
                  (Boolean(integration) && !canChangeExistingLink)
                }
              >
                {integration ? "Validate / Change" : "Validate & Link"}
              </Button>
            </div>
          </div>
          {integration && !canChangeExistingLink ? (
            <p className="text-[11px] text-[#8a8a94]">
              Only the guild Owner or an Admin can change an established
              Blizzard guild link.
            </p>
          ) : null}
        </form>

        {/* Guild Rank Settings */}
        {editableRanks.length > 0 ? (
          <form
            onSubmit={handleSaveRanks}
            className="space-y-3 border-t border-white/[0.08] pt-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#0a84ff]" />
                <div>
                  <p className="text-sm font-semibold text-[#f5f5f7]">
                    Guild Rank Settings
                  </p>
                  <p className="text-[11px] text-[#a1a1aa]">
                    Select which numeric Blizzard ranks are eligible to be
                    claimed and sign up for raids.
                  </p>
                </div>
              </div>
              <Button type="submit" size="sm" variant="secondary" disabled={busy}>
                Save rank settings
              </Button>
            </div>

            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#121217] px-3">
              {editableRanks.map((rank) => (
                <div
                  key={rank.rankIndex}
                  className="grid grid-cols-12 items-center gap-2 py-2.5 text-xs"
                >
                  <label className="col-span-4 flex cursor-pointer items-center gap-2.5 sm:col-span-3">
                    <input
                      type="checkbox"
                      checked={rank.isEligible}
                      onChange={(e) =>
                        setEditableRanks((prev) =>
                          prev.map((r) =>
                            r.rankIndex === rank.rankIndex
                              ? { ...r, isEligible: e.target.checked }
                              : r,
                          ),
                        )
                      }
                      className="h-4 w-4 accent-[#0a84ff]"
                    />
                    <span className="font-mono font-semibold text-[#f5f5f7]">
                      Rank {rank.rankIndex}
                    </span>
                  </label>

                  <div className="col-span-5 sm:col-span-6">
                    <Input
                      aria-label={`Display label for Rank ${rank.rankIndex}`}
                      className="h-8 text-xs"
                      maxLength={40}
                      required
                      value={rank.label}
                      onChange={(e) =>
                        setEditableRanks((prev) =>
                          prev.map((r) =>
                            r.rankIndex === rank.rankIndex
                              ? { ...r, label: e.target.value }
                              : r,
                          ),
                        )
                      }
                    />
                  </div>

                  <div className="col-span-3 text-right tabular-nums text-[11px] text-[#a1a1aa]">
                    {rank.lastSeenMemberCount}{" "}
                    {rank.lastSeenMemberCount === 1
                      ? "character"
                      : "characters"}
                  </div>
                </div>
              ))}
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

      {/* Owner/Admin Confirmation for Changing Established Blizzard Link (OD-9 A) */}
      <AppClipDialog
        open={linkConfirmOpen}
        onOpenChange={setLinkConfirmOpen}
        eyebrow="Change Blizzard Guild Link"
        title="Switch to"
        accentWord={pendingGuildName ? `${pendingGuildName}?` : "new guild?"}
        subtitle="Changing an established Blizzard guild link replaces the searchable roster cache. Existing historical raids remain preserved."
      >
        <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => setLinkConfirmOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() => submitLink(true)}
          >
            {busy ? "Updating…" : "Confirm link change"}
          </Button>
        </div>
      </AppClipDialog>

      {/* Sync Guild Upcoming Raid Impact Confirmation Modal (OD-10 B) */}
      <AppClipDialog
        open={Boolean(syncPreview)}
        onOpenChange={(next) => {
          if (!next && !busy) setSyncPreview(null);
        }}
        eyebrow="Confirm Guild Synchronization"
        title="Upcoming raids"
        accentWord="affected."
        subtitle="Characters losing an eligible rank or leaving the Blizzard guild will have ownership released immediately (OD-10 B) and upcoming raid participation removed. Historical raids remain preserved."
      >
        {syncPreview ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#ff9f0a]/30 bg-[#ff9f0a]/10 p-3.5 text-xs text-[#ffc266]">
              <div className="flex items-center gap-2 font-semibold text-[#f5f5f7]">
                <AlertTriangle className="h-4 w-4 text-[#ff9f0a]" />
                <span>
                  {syncPreview.disqualifiedCharacters.length} character(s) will
                  be released across {syncPreview.affectedRaids.length} upcoming
                  raid assignment(s)
                </span>
              </div>
              <ul className="mt-2 space-y-1.5">
                {syncPreview.disqualifiedCharacters.map((ch) => (
                  <li
                    key={ch.characterId}
                    className="flex items-center justify-between gap-2 text-[#f5f5f7]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <WowClassIcon className={ch.className} size={15} />
                      {ch.name} {ch.surname}
                    </span>
                    <span className="text-[11px] text-[#ffc266]">
                      {ch.reason === "left_guild"
                        ? "Left Blizzard guild"
                        : `Rank ${ch.previousRank ?? "?"} → Rank ${ch.newRank ?? "?"}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1 text-xs text-[#a1a1aa]">
              <p className="font-semibold text-[#f5f5f7]">Affected raids:</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {syncPreview.affectedRaids.map((imp) => (
                  <li key={`${imp.characterId}-${imp.raidId}`}>
                    {imp.raidName} (
                    {[
                      imp.hasSignup ? "signup removed" : null,
                      imp.hasApprovedSlot ? "roster slot vacated" : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    )
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setSyncPreview(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={() => handleSyncGuild(true)}
              >
                {busy ? "Applying sync…" : "Confirm Sync"}
              </Button>
            </div>
          </div>
        ) : null}
      </AppClipDialog>
    </Card>
  );
}
