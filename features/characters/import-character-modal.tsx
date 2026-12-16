"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Plus, Search } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import {
  previewArmoryCharacterAction,
  registerCharacterAction,
} from "@/features/characters/actions";
import { GUILD_REGIONS } from "@/features/guilds/schemas";
import type { RefreshedArmoryCharacter } from "@/lib/armory/provider";
import { getWowClassColor } from "@/lib/wow/class-colors";
import {
  getForeverSpecsForClass,
  requiresExplicitRoleSelection,
} from "@/lib/wow/forever-catalog";

interface ImportCharacterModalProps {
  guildId: string;
  defaultRegion: string;
  armoryConfigured: boolean;
  triggerLabel?: string;
}

export function ImportCharacterModal({
  guildId,
  defaultRegion,
  armoryConfigured,
  triggerLabel = "Import character",
}: ImportCharacterModalProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [firstName, setFirstName] = React.useState("");
  const [surname, setSurname] = React.useState("");
  const [region, setRegion] = React.useState(defaultRegion || "eu");
  const [lookupPending, setLookupPending] = React.useState(false);
  const [savePending, setSavePending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<RefreshedArmoryCharacter | null>(
    null,
  );
  const [mainSpec, setMainSpec] = React.useState("");
  const [offSpec, setOffSpec] = React.useState("");

  function resetState() {
    setError(null);
    setPreview(null);
    setMainSpec("");
    setOffSpec("");
    setLookupPending(false);
    setSavePending(false);
  }

  async function handleLookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLookupPending(true);
    setError(null);
    setPreview(null);

    const res = await previewArmoryCharacterAction({
      guildId,
      firstName,
      surname,
      region,
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Character lookup failed.");
      setLookupPending(false);
      return;
    }

    const data = res.data;
    setPreview(data);

    // Pre-fill only when unambiguous; require manual selection when ambiguous
    const activeGroup = data.specializationAnalysis.activeGroup;
    const altGroup = data.specializationAnalysis.alternativeGroup;
    setMainSpec(
      activeGroup && !activeGroup.isAmbiguous && activeGroup.detectedSpec
        ? activeGroup.detectedSpec
        : "",
    );
    setOffSpec(
      altGroup && !altGroup.isAmbiguous && altGroup.detectedSpec
        ? altGroup.detectedSpec
        : "",
    );
    setLookupPending(false);
  }

  async function handleRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;

    setSavePending(true);
    setError(null);

    const res = await registerCharacterAction({
      guildId,
      firstName,
      surname,
      region,
      mainSpec,
      offSpec,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save character.");
      setSavePending(false);
      return;
    }

    setOpen(false);
    resetState();
    setFirstName("");
    setSurname("");
    router.refresh();
  }

  const specSuggestions = React.useMemo(() => {
    if (!preview) return [];
    const catalogSpecs = getForeverSpecsForClass(preview.className).map(
      (s) => s.name,
    );
    const observedSpecs = preview.specializationAnalysis.availableSpecNames;
    return Array.from(new Set([...catalogSpecs, ...observedSpecs]));
  }, [preview]);

  const feralRoleNotice = Boolean(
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

  return (
    <AppClipDialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          resetState();
        }
      }}
      eyebrow="WoW Forever Armory"
      title="Import"
      accentWord="character."
      subtitle="Lookup uses your WoW Forever First Name and Surname (no realm slug). Confirm your preferred raid specs independently of active talents."
      footerMeta="Specializations API only · No equipment or item-level lookups"
      trigger={
        <Button type="button">
          <Plus className="h-4 w-4" />
          {triggerLabel}
        </Button>
      }
    >
      {!armoryConfigured ? (
        <ErrorBanner
          title="Blizzard API credentials not configured"
          message="Set server-only BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET in Vercel / .env.local to enable live WoW Forever Armory lookups."
        />
      ) : null}

      {/* Step 1: Character Lookup */}
      <form onSubmit={handleLookup} className="mt-2 space-y-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="char-first-name">First name</Label>
            <Input
              id="char-first-name"
              required
              minLength={2}
              maxLength={32}
              placeholder="e.g. Aldric"
              value={firstName}
              onChange={(e) => {
                setFirstName(e.target.value);
                setPreview(null);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="char-surname">Surname</Label>
            <Input
              id="char-surname"
              required
              minLength={2}
              maxLength={32}
              placeholder="e.g. Dawnblade"
              value={surname}
              onChange={(e) => {
                setSurname(e.target.value);
                setPreview(null);
              }}
            />
          </div>
        </div>

        <div className="flex items-end gap-3">
          <div className="w-28 space-y-1.5">
            <Label htmlFor="char-region">Region</Label>
            <Select
              id="char-region"
              value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                setPreview(null);
              }}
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

      {error ? (
        <div className="mt-4">
          <ErrorBanner message={error} />
        </div>
      ) : null}

      {/* Step 2: Live Preview & Manual Spec Confirmation */}
      {preview ? (
        <form
          onSubmit={handleRegister}
          className="mt-5 space-y-4 border-t border-white/[0.08] pt-4"
        >
          <div className="rounded-2xl border border-white/10 bg-[#121217] p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <WowClassIcon className={preview.className} size={22} />
                  <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                    {preview.name} {preview.surname}
                  </p>
                </div>
                <p className="mt-1 text-xs text-[#a1a1aa]">
                  {preview.level ? `Level ${preview.level} ` : ""}
                  {preview.raceName ? `${preview.raceName} ` : ""}
                  <span
                    className="font-medium"
                    style={{ color: getWowClassColor(preview.className) }}
                  >
                    {preview.className}
                  </span>
                </p>
              </div>
              {preview.ruleset ? (
                <Badge variant="neutral">{preview.ruleset}</Badge>
              ) : null}
            </div>

            {preview.armoryGuildName || preview.faction ? (
              <p className="mt-2 text-[11px] text-[#6e6e76]">
                {[preview.faction, preview.armoryGuildName ? `<${preview.armoryGuildName}>` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}

            {/* Observed Talent Groups */}
            <div className="mt-3 space-y-2 border-t border-white/[0.07] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6e76]">
                Observed Talent Groups
              </p>
              {preview.specializationAnalysis.allGroups.length === 0 ? (
                <p className="text-xs text-[#a1a1aa]">
                  No talent groups returned — enter specs manually below.
                </p>
              ) : (
                preview.specializationAnalysis.allGroups.map((group, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-white/[0.07] bg-[#18181f] px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#f5f5f7]">
                        {group.detectedSpec ? (
                          <WowSpecIcon
                            specId={group.detectedSpecId}
                            className={preview.className}
                            specName={group.detectedSpec}
                            size={16}
                          />
                        ) : null}
                        {group.isActive ? "Active" : "Alternative"}:{" "}
                        {group.detectedSpec ?? "Ambiguous"}
                      </span>
                      {group.verifiedRole ? (
                        <Badge variant="admin">
                          {group.verifiedRole.toUpperCase()}
                        </Badge>
                      ) : group.isAmbiguous ? (
                        <Badge variant="warning">Manual confirmation</Badge>
                      ) : (
                        <Badge variant="neutral">Role unverified</Badge>
                      )}
                    </div>
                    <p className="mt-1 tabular-nums text-[11px] text-[#a1a1aa]">
                      {group.trees
                        .map((t) => `${t.name} ${t.spentPoints}`)
                        .join(" · ") || "No spent points"}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {preview.observedSpecAmbiguous ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[#ff9f0a]/30 bg-[#ff9f0a]/10 px-3.5 py-3 text-xs text-[#ffc266]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ff9f0a]" />
              <span>
                Talent point distribution is ambiguous. Please confirm your main
                and optional off spec manually below.
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="confirm-main-spec"
                className="flex items-center gap-1.5"
              >
                {mainSpec ? (
                  <WowSpecIcon
                    className={preview.className}
                    specName={mainSpec}
                    size={15}
                  />
                ) : null}
                Main spec (required)
              </Label>
              <Input
                id="confirm-main-spec"
                list="observed-spec-options"
                required
                minLength={2}
                maxLength={40}
                placeholder="e.g. Retribution"
                value={mainSpec}
                onChange={(e) => setMainSpec(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label
                htmlFor="confirm-off-spec"
                className="flex items-center gap-1.5"
              >
                {offSpec ? (
                  <WowSpecIcon
                    className={preview.className}
                    specName={offSpec}
                    size={15}
                  />
                ) : null}
                Off spec (optional)
              </Label>
              <Input
                id="confirm-off-spec"
                list="observed-spec-options"
                maxLength={40}
                placeholder="e.g. Protection"
                value={offSpec}
                onChange={(e) => setOffSpec(e.target.value)}
              />
            </div>
          </div>

          {feralRoleNotice ? (
            <div className="rounded-2xl border border-[#9d6bff]/30 bg-[#9d6bff]/10 px-3.5 py-2.5 text-xs text-[#d7c4ff]">
              <strong>Feral Combat</strong> supports both Tank and DPS roles — no
              role is assumed automatically.
            </div>
          ) : null}

          {specSuggestions.length > 0 ? (
            <datalist id="observed-spec-options">
              {specSuggestions.map((specName) => (
                <option key={specName} value={specName} />
              ))}
            </datalist>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
              disabled={savePending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savePending}>
              {savePending ? "Saving…" : "Confirm & register"}
            </Button>
          </div>
        </form>
      ) : null}
    </AppClipDialog>
  );
}
