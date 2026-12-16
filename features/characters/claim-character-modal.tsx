"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeftRight, Plus, Search } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import type {
  BlizzardGuildIntegrationRecord,
  BlizzardGuildRankRecord,
  SyncedRosterCandidateRecord,
} from "@/features/blizzard-guild/queries";
import {
  previewArmoryCharacterAction,
  submitCharacterClaimAction,
} from "@/features/characters/actions";
import { GUILD_REGIONS } from "@/features/guilds/schemas";
import type { RefreshedArmoryCharacter } from "@/lib/armory/provider";
import { getWowClassColor } from "@/lib/wow/class-colors";
import {
  FOREVER_CLASSES,
  getForeverSpecsForClass,
  requiresExplicitRoleSelection,
} from "@/lib/wow/forever-catalog";
import { resolveVerifiedSpecRole, type RaidRole } from "@/lib/wow/spec-roles";

interface ClaimCharacterModalProps {
  guildId: string;
  defaultRegion: string;
  armoryConfigured: boolean;
  mode: "initial_claim" | "main_change";
  disabled?: boolean;
  triggerLabel?: string;
  blizzardIntegration: BlizzardGuildIntegrationRecord | null;
  ranks: BlizzardGuildRankRecord[];
  eligibleUnclaimedRoster: SyncedRosterCandidateRecord[];
}

export function ClaimCharacterModal({
  guildId,
  defaultRegion,
  armoryConfigured,
  mode,
  disabled = false,
  triggerLabel,
  blizzardIntegration,
  ranks,
  eligibleUnclaimedRoster,
}: ClaimCharacterModalProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);

  // Roster search filters (used when Blizzard Guild Sync is linked)
  const [searchQuery, setSearchQuery] = React.useState("");
  const [classFilter, setClassFilter] = React.useState("");
  const [rankFilter, setRankFilter] = React.useState("");

  // Manual fallback fields (when Blizzard guild is not linked yet)
  const [firstName, setFirstName] = React.useState("");
  const [surname, setSurname] = React.useState("");
  const [region, setRegion] = React.useState(
    blizzardIntegration?.region ?? defaultRegion ?? "eu",
  );

  const [selectedCandidate, setSelectedCandidate] =
    React.useState<SyncedRosterCandidateRecord | null>(null);
  const [lookupPending, setLookupPending] = React.useState(false);
  const [savePending, setSavePending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<RefreshedArmoryCharacter | null>(
    null,
  );

  // Confirmed specs & independent manual roles
  const [mainSpec, setMainSpec] = React.useState("");
  const [mainRole, setMainRole] = React.useState<"" | RaidRole>("");
  const [offSpec, setOffSpec] = React.useState("");
  const [offRole, setOffRole] = React.useState<"" | RaidRole>("");

  const hasGuildRoster = Boolean(blizzardIntegration);

  function resetSelection() {
    setError(null);
    setSelectedCandidate(null);
    setPreview(null);
    setMainSpec("");
    setMainRole("");
    setOffSpec("");
    setOffRole("");
    setLookupPending(false);
    setSavePending(false);
  }

  const filteredCandidates = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return eligibleUnclaimedRoster
      .filter((m) => {
        if (classFilter && m.className !== classFilter) return false;
        if (rankFilter !== "" && String(m.blizzardRank) !== rankFilter)
          return false;
        if (!q) return true;
        const full = `${m.name} ${m.surname}`.toLowerCase();
        return full.includes(q) || m.characterSlug.toLowerCase().includes(q);
      })
      .slice(0, 40);
  }, [eligibleUnclaimedRoster, searchQuery, classFilter, rankFilter]);

  async function loadArmoryPreview(
    lookupRegion: string,
    lookupFirst: string,
    lookupSurname: string,
  ) {
    setLookupPending(true);
    setError(null);
    setPreview(null);

    const res = await previewArmoryCharacterAction({
      guildId,
      region: lookupRegion,
      firstName: lookupFirst,
      surname: lookupSurname,
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Armory lookup failed.");
      setLookupPending(false);
      return;
    }

    const data = res.data;
    setPreview(data);

    const activeGroup = data.specializationAnalysis.activeGroup;
    const altGroup = data.specializationAnalysis.alternativeGroup;
    const detectedMain =
      activeGroup && !activeGroup.isAmbiguous && activeGroup.detectedSpec
        ? activeGroup.detectedSpec
        : "";
    const detectedOff =
      altGroup && !altGroup.isAmbiguous && altGroup.detectedSpec
        ? altGroup.detectedSpec
        : "";

    setMainSpec(detectedMain);
    setOffSpec(detectedOff);

    // Pre-fill ONLY verified role suggestions (never guess Feral Combat or unverified classes)
    const suggestedMainRole = detectedMain
      ? resolveVerifiedSpecRole(data.className, detectedMain)
      : null;
    const suggestedOffRole = detectedOff
      ? resolveVerifiedSpecRole(data.className, detectedOff)
      : null;
    setMainRole(suggestedMainRole ?? "");
    setOffRole(suggestedOffRole ?? "");
    setLookupPending(false);
  }

  async function handleSelectRosterMember(member: SyncedRosterCandidateRecord) {
    setSelectedCandidate(member);
    const parts = member.characterSlug.split("-");
    const f = member.name || parts[0] || "";
    const s = member.surname || parts[1] || "";
    await loadArmoryPreview(
      blizzardIntegration?.region ?? region,
      f,
      s,
    );
  }

  async function handleManualLookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await loadArmoryPreview(region, firstName, surname);
  }

  async function handleSubmitClaim(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;

    setSavePending(true);
    setError(null);

    const res = await submitCharacterClaimAction({
      guildId,
      region: preview.region,
      characterSlug: preview.characterSlug,
      mainSpec,
      mainRole: mainRole || undefined,
      offSpec: offSpec.trim() || undefined,
      offRole: offSpec.trim() ? (offRole || undefined) : null,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not submit claim request.");
      setSavePending(false);
      return;
    }

    setOpen(false);
    resetSelection();
    setFirstName("");
    setSurname("");
    router.refresh();
  }

  const specSuggestions = React.useMemo(() => {
    if (!preview) return [];
    const catalogSpecs = getForeverSpecsForClass(preview.className).map(
      (s) => s.name,
    );
    const observed = preview.specializationAnalysis.availableSpecNames;
    return Array.from(new Set([...catalogSpecs, ...observed]));
  }, [preview]);

  const needsFeralRoleChoice = Boolean(
    preview &&
      (requiresExplicitRoleSelection({
        className: preview.className,
        specName: mainSpec,
      }) ||
        requiresExplicitRoleSelection({
          className: preview.className,
          specName: offSpec,
        })),
  );

  const label =
    triggerLabel ??
    (mode === "main_change" ? "Change Main Character" : "Claim Main Character");

  return (
    <AppClipDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) resetSelection();
      }}
      eyebrow={
        mode === "main_change" ? "Change Main Character" : "Character Ownership"
      }
      title={mode === "main_change" ? "Request new" : "Claim your"}
      accentWord="main."
      subtitle={
        mode === "main_change"
          ? "Your current approved main remains active for raids until an officer approves this change. Once approved, upcoming signups on your previous main are cleared."
          : "Every initial character claim requires officer approval. One approved main character per player per guild."
      }
      footerMeta="Officer approval required · Manual role selection · Zero ilvl"
      trigger={
        <Button
          type="button"
          variant={mode === "main_change" ? "secondary" : "primary"}
          size={mode === "main_change" ? "sm" : "md"}
          disabled={disabled}
        >
          {mode === "main_change" ? (
            <ArrowLeftRight className="h-3.5 w-3.5" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          {label}
        </Button>
      }
    >
      {!armoryConfigured ? (
        <ErrorBanner
          title="Blizzard API credentials not configured"
          message="Configure server-only BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET to preview and claim characters."
        />
      ) : null}

      {/* Step 1: Search synced eligible Blizzard roster OR manual lookup fallback */}
      {!preview ? (
        hasGuildRoster ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <Input
                  aria-label="Search eligible guild characters"
                  placeholder="Search character name…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3">
                <Select
                  aria-label="Filter by class"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                >
                  <option value="">All classes</option>
                  {FOREVER_CLASSES.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-3">
                <Select
                  aria-label="Filter by Blizzard rank"
                  value={rankFilter}
                  onChange={(e) => setRankFilter(e.target.value)}
                >
                  <option value="">All ranks</option>
                  {ranks
                    .filter((r) => r.isEligible)
                    .map((r) => (
                      <option key={r.rankIndex} value={String(r.rankIndex)}>
                        {r.label}
                      </option>
                    ))}
                </Select>
              </div>
            </div>

            {eligibleUnclaimedRoster.length === 0 ? (
              <p className="rounded-2xl border border-white/[0.08] bg-[#121217] p-4 text-xs text-[#a1a1aa]">
                No eligible unclaimed characters found in the synced Blizzard
                roster. Ask an officer to enable eligible ranks and click{" "}
                <strong className="text-[#f5f5f7]">Sync Guild</strong> in
                Settings.
              </p>
            ) : filteredCandidates.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#8a8a94]">
                No characters match your search filters.
              </p>
            ) : (
              <div className="max-h-60 divide-y divide-white/[0.06] overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#121217]">
                {filteredCandidates.map((m) => (
                  <button
                    key={m.externalId}
                    type="button"
                    disabled={lookupPending || !armoryConfigured}
                    onClick={() => handleSelectRosterMember(m)}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-white/[0.05] disabled:opacity-50"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <WowClassIcon
                        classId={m.classId}
                        className={m.className}
                        size={20}
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#f5f5f7]">
                          {m.name} {m.surname}
                        </p>
                        <p className="text-[11px] text-[#a1a1aa]">
                          {m.level ? `Lv ${m.level} ` : ""}
                          <span style={{ color: getWowClassColor(m.className) }}>
                            {m.className}
                          </span>
                          {" · "}
                          {m.rankLabel}
                        </p>
                      </div>
                    </div>
                    <Badge variant="neutral" className="shrink-0">
                      {lookupPending &&
                      selectedCandidate?.externalId === m.externalId
                        ? "Loading…"
                        : "Select"}
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleManualLookup} className="space-y-3">
            <p className="text-xs text-[#a1a1aa]">
              No Blizzard guild is linked in Settings yet. Look up your WoW
              Forever character by First Name &amp; Surname to submit a claim
              for officer review.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="claim-first-name">First name</Label>
                <Input
                  id="claim-first-name"
                  required
                  minLength={2}
                  maxLength={32}
                  placeholder="e.g. Aldric"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="claim-surname">Surname</Label>
                <Input
                  id="claim-surname"
                  required
                  minLength={2}
                  maxLength={32}
                  placeholder="e.g. Dawnblade"
                  value={surname}
                  onChange={(e) => setSurname(e.target.value)}
                />
              </div>
            </div>
            <div className="flex items-end gap-3">
              <div className="w-28 space-y-1.5">
                <Label htmlFor="claim-region">Region</Label>
                <Select
                  id="claim-region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                >
                  {GUILD_REGIONS.map((item) => (
                    <option key={item} value={item}>
                      {item.toUpperCase()}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="submit"
                variant="secondary"
                className="flex-1"
                disabled={lookupPending || !armoryConfigured}
              >
                <Search className="h-4 w-4" />
                {lookupPending ? "Looking up…" : "Preview from Armory"}
              </Button>
            </div>
          </form>
        )
      ) : null}

      {error ? (
        <div className="mt-3">
          <ErrorBanner message={error} />
        </div>
      ) : null}

      {/* Step 2: Review Armory Spec Preview + Confirm Independent Main & Off Roles */}
      {preview ? (
        <form onSubmit={handleSubmitClaim} className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#121217] p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <WowClassIcon className={preview.className} size={24} />
                <div>
                  <p className="text-sm font-semibold text-[#f5f5f7]">
                    {preview.name} {preview.surname}
                  </p>
                  <p className="text-xs text-[#a1a1aa]">
                    {preview.level ? `Lv ${preview.level} ` : ""}
                    <span style={{ color: getWowClassColor(preview.className) }}>
                      {preview.className}
                    </span>
                    {selectedCandidate
                      ? ` · ${selectedCandidate.rankLabel}`
                      : ""}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={resetSelection}
              >
                Change
              </Button>
            </div>

            {preview.specializationAnalysis.allGroups.length > 0 ? (
              <div className="mt-3 space-y-1.5 border-t border-white/[0.07] pt-2.5">
                {preview.specializationAnalysis.allGroups.map((group, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 text-[11px] text-[#a1a1aa]"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[#f5f5f7]">
                      {group.detectedSpec ? (
                        <WowSpecIcon
                          specId={group.detectedSpecId}
                          className={preview.className}
                          specName={group.detectedSpec}
                          size={14}
                        />
                      ) : null}
                      {group.isActive ? "Active" : "Alt"}:{" "}
                      {group.detectedSpec ?? "Ambiguous"}
                    </span>
                    <span className="tabular-nums">
                      {group.trees
                        .map((t) => `${t.name} ${t.spentPoints}`)
                        .join(" · ")}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {needsFeralRoleChoice ? (
            <div className="flex items-start gap-2 rounded-2xl border border-[#9d6bff]/35 bg-[#9d6bff]/10 px-3 py-2.5 text-xs text-[#d7c4ff]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#9d6bff]" />
              <span>
                <strong>Feral Combat</strong> requires an explicit{" "}
                <strong>Tank</strong> or <strong>DPS</strong> role selection
                below.
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="claim-main-spec"
                className="flex items-center gap-1.5"
              >
                {mainSpec ? (
                  <WowSpecIcon
                    className={preview.className}
                    specName={mainSpec}
                    size={14}
                  />
                ) : null}
                Main specialization
              </Label>
              <Input
                id="claim-main-spec"
                list="claim-spec-options"
                required
                minLength={2}
                maxLength={40}
                value={mainSpec}
                onChange={(e) => {
                  const nextSpec = e.target.value;
                  setMainSpec(nextSpec);
                  const suggested = resolveVerifiedSpecRole(
                    preview.className,
                    nextSpec,
                  );
                  if (suggested && !mainRole) setMainRole(suggested);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="claim-main-role">Confirmed main role</Label>
              <Select
                id="claim-main-role"
                required
                value={mainRole}
                onChange={(e) => setMainRole(e.target.value as "" | RaidRole)}
              >
                <option value="" disabled>
                  Select Tank, Healer, or DPS…
                </option>
                <option value="tank">Tank</option>
                <option value="healer">Healer</option>
                <option value="dps">DPS</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="claim-off-spec"
                className="flex items-center gap-1.5"
              >
                {offSpec ? (
                  <WowSpecIcon
                    className={preview.className}
                    specName={offSpec}
                    size={14}
                  />
                ) : null}
                Off specialization (optional)
              </Label>
              <Input
                id="claim-off-spec"
                list="claim-spec-options"
                maxLength={40}
                placeholder="Leave blank if none"
                value={offSpec}
                onChange={(e) => {
                  const nextSpec = e.target.value;
                  setOffSpec(nextSpec);
                  if (!nextSpec.trim()) {
                    setOffRole("");
                  } else {
                    const suggested = resolveVerifiedSpecRole(
                      preview.className,
                      nextSpec,
                    );
                    if (suggested && !offRole) setOffRole(suggested);
                  }
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="claim-off-role">Off-spec role</Label>
              <Select
                id="claim-off-role"
                disabled={!offSpec.trim()}
                required={Boolean(offSpec.trim())}
                value={offRole}
                onChange={(e) => setOffRole(e.target.value as "" | RaidRole)}
              >
                <option value="">
                  {offSpec.trim() ? "Select off-spec role…" : "No off-spec"}
                </option>
                <option value="tank">Tank</option>
                <option value="healer">Healer</option>
                <option value="dps">DPS</option>
              </Select>
            </div>
          </div>

          {specSuggestions.length > 0 ? (
            <datalist id="claim-spec-options">
              {specSuggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={savePending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savePending || !mainRole}>
              {savePending
                ? "Submitting…"
                : mode === "main_change"
                  ? "Submit main change request"
                  : "Submit claim for approval"}
            </Button>
          </div>
        </form>
      ) : null}
    </AppClipDialog>
  );
}
