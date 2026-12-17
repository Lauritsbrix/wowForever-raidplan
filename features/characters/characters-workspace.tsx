"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Pencil,
  RefreshCw,
  Swords,
  Trash2,
  UserCog,
  X,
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
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { EmptyStateCard, ErrorBanner } from "@/components/ui/states";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import type {
  BlizzardGuildIntegrationRecord,
  BlizzardGuildRankRecord,
  SyncedRosterCandidateRecord,
} from "@/features/blizzard-guild/queries";
import {
  deleteCharacterAction,
  officerReleaseOrReassignCharacterAction,
  refreshCharacterAction,
  reviewCharacterClaimAction,
  updateCharacterSpecsAndRolesAction,
} from "@/features/characters/actions";
import { ClaimCharacterModal } from "@/features/characters/claim-character-modal";
import { isStaffRole, type GuildRole } from "@/lib/auth/permissions";
import { getWowClassColor } from "@/lib/wow/class-colors";
import {
  FOREVER_CLASSES,
  getForeverSpecsForClass,
  requiresExplicitRoleSelection,
} from "@/lib/wow/forever-catalog";
import { resolveVerifiedSpecRole, type RaidRole } from "@/lib/wow/spec-roles";

export interface GuildCharacterItem {
  id: string;
  userId: string;
  externalId: string;
  ownerDisplayName: string;
  region: string;
  characterSlug: string;
  name: string;
  surname: string;
  level: number | null;
  classId: number | null;
  className: string;
  raceName: string | null;
  faction: string | null;
  ruleset: string | null;
  blizzardRank: number | null;
  mainSpec: string;
  mainSpecId: number | null;
  mainRole: RaidRole | null;
  offSpec: string | null;
  offSpecId: number | null;
  offRole: RaidRole | null;
  observedActiveSpec: string | null;
  observedAltSpec: string | null;
  observedSpecAmbiguous: boolean;
  claimStatus: "pending" | "approved" | "rejected" | "released";
  requestKind: "initial_claim" | "main_change";
  releasedAt: string | null;
  releasedReason: string | null;
  syncStatus: "ok" | "stale" | "error";
  isStale: boolean;
  lastSyncError: string | null;
  fetchedAt: string;
  createdAt: string;
}

export interface GuildMemberOption {
  userId: string;
  displayName: string;
  discordUserId: string;
}

interface CharactersWorkspaceProps {
  guildId: string;
  defaultRegion: string;
  currentUserId: string;
  currentUserRole: GuildRole;
  armoryConfigured: boolean;
  characters: GuildCharacterItem[];
  loadError?: string | null;
  blizzardIntegration?: BlizzardGuildIntegrationRecord | null;
  blizzardRanks?: BlizzardGuildRankRecord[];
  syncedRosterMembers?: SyncedRosterCandidateRecord[];
  guildMembers?: GuildMemberOption[];
}

function formatUtc(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

function RolePill({ role }: { role: RaidRole | null }) {
  if (!role) return <Badge variant="warning">Role unset</Badge>;
  return (
    <Badge
      variant={
        role === "tank" ? "admin" : role === "healer" ? "success" : "neutral"
      }
    >
      {role.toUpperCase()}
    </Badge>
  );
}

function ClaimBadge({
  status,
  requestKind,
}: {
  status: GuildCharacterItem["claimStatus"];
  requestKind?: GuildCharacterItem["requestKind"];
}) {
  if (status === "approved") {
    return <Badge variant="success">Approved</Badge>;
  }
  if (status === "pending") {
    return (
      <Badge variant="warning">
        {requestKind === "main_change"
          ? "Main change pending"
          : "Pending approval"}
      </Badge>
    );
  }
  if (status === "released") {
    return <Badge variant="neutral">Released</Badge>;
  }
  return <Badge variant="danger">Rejected</Badge>;
}

function SyncBadge({
  syncStatus,
  isStale,
}: {
  syncStatus: GuildCharacterItem["syncStatus"];
  isStale: boolean;
}) {
  if (syncStatus === "error") {
    return <Badge variant="danger">Sync error</Badge>;
  }
  if (syncStatus === "stale" || isStale) {
    return <Badge variant="warning">Stale (&gt;24h)</Badge>;
  }
  return <Badge variant="neutral">Synced</Badge>;
}

export function CharactersWorkspace({
  guildId,
  defaultRegion,
  currentUserId,
  currentUserRole,
  armoryConfigured,
  characters,
  loadError,
  blizzardIntegration = null,
  blizzardRanks = [],
  syncedRosterMembers = [],
  guildMembers = [],
}: CharactersWorkspaceProps) {
  const router = useRouter();
  const staff = isStaffRole(currentUserRole);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // Roster filters
  const [searchQuery, setSearchQuery] = React.useState("");
  const [classFilter, setClassFilter] = React.useState("");
  const [rankFilter, setRankFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"approved" | "all">(
    "approved",
  );

  // Edit Specs & Roles App Clip Dialog (immediate, no officer approval needed)
  const [editing, setEditing] = React.useState<GuildCharacterItem | null>(null);
  const [editMainSpec, setEditMainSpec] = React.useState("");
  const [editMainRole, setEditMainRole] = React.useState<"" | RaidRole>("");
  const [editOffSpec, setEditOffSpec] = React.useState("");
  const [editOffRole, setEditOffRole] = React.useState<"" | RaidRole>("");
  const [editPending, setEditPending] = React.useState(false);

  // Officer Release / Reassign dialog
  const [reassigning, setReassigning] =
    React.useState<GuildCharacterItem | null>(null);
  const [reassignTargetUserId, setReassignTargetUserId] = React.useState("");
  const [reassignPending, setReassignPending] = React.useState(false);

  // Delete confirmation dialog
  const [deletingChar, setDeletingChar] =
    React.useState<GuildCharacterItem | null>(null);

  const rankLabelByIndex = React.useMemo(
    () => new Map(blizzardRanks.map((r) => [r.rankIndex, r.label])),
    [blizzardRanks],
  );
  const discordIdByUserId = React.useMemo(
    () => new Map(guildMembers.map((m) => [m.userId, m.discordUserId])),
    [guildMembers],
  );

  const myApprovedMain =
    characters.find(
      (c) => c.userId === currentUserId && c.claimStatus === "approved",
    ) ?? null;
  const myPendingRequest =
    characters.find(
      (c) => c.userId === currentUserId && c.claimStatus === "pending",
    ) ?? null;

  const pendingClaims = React.useMemo(
    () => (staff ? characters.filter((c) => c.claimStatus === "pending") : []),
    [staff, characters],
  );

  // Detect competing pending claims on the same Blizzard external_id
  const pendingCountByExternalId = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const c of pendingClaims) {
      if (!c.externalId) continue;
      map.set(c.externalId, (map.get(c.externalId) ?? 0) + 1);
    }
    return map;
  }, [pendingClaims]);

  const approvedExternalIds = React.useMemo(
    () =>
      new Set(
        characters
          .filter((c) => c.claimStatus === "approved" && c.externalId)
          .map((c) => c.externalId),
      ),
    [characters],
  );

  const eligibleUnclaimedRoster = React.useMemo(
    () =>
      syncedRosterMembers.filter(
        (m) => m.isEligible && !approvedExternalIds.has(m.externalId),
      ),
    [syncedRosterMembers, approvedExternalIds],
  );

  const filteredGuildCharacters = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return characters.filter((c) => {
      if (statusFilter === "approved" && c.claimStatus !== "approved") {
        return false;
      }
      if (classFilter && c.className !== classFilter) return false;
      if (rankFilter !== "" && String(c.blizzardRank ?? "") !== rankFilter) {
        return false;
      }
      if (!q) return true;
      const hay =
        `${c.name} ${c.surname} ${c.ownerDisplayName} ${c.mainSpec}`.toLowerCase();
      return hay.includes(q);
    });
  }, [characters, statusFilter, classFilter, rankFilter, searchQuery]);

  async function handleRefresh(characterId: string) {
    setBusyId(characterId);
    setError(null);
    const res = await refreshCharacterAction({ guildId, characterId });
    if (!res.ok) {
      setError(res.error ?? "Refresh failed.");
    }
    router.refresh();
    setBusyId(null);
  }

  async function handleReview(
    characterId: string,
    decision: "approved" | "rejected",
  ) {
    setBusyId(characterId);
    setError(null);
    const res = await reviewCharacterClaimAction({
      guildId,
      characterId,
      decision,
    });
    if (!res.ok) {
      setError(res.error ?? "Could not review character claim.");
    } else {
      router.refresh();
    }
    setBusyId(null);
  }

  async function handleConfirmDelete() {
    if (!deletingChar) return;
    const character = deletingChar;
    setBusyId(character.id);
    setError(null);
    const res = await deleteCharacterAction({
      guildId,
      characterId: character.id,
    });
    if (!res.ok) {
      setError(res.error ?? "Could not delete character.");
    } else {
      router.refresh();
    }
    setBusyId(null);
    setDeletingChar(null);
  }

  async function handleSaveSpecsAndRoles(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!editing || !editMainRole) return;
    setEditPending(true);
    setError(null);

    const res = await updateCharacterSpecsAndRolesAction({
      guildId,
      characterId: editing.id,
      mainSpec: editMainSpec,
      mainRole: editMainRole,
      offSpec: editOffSpec.trim() || undefined,
      offRole: editOffSpec.trim() ? (editOffRole || undefined) : null,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not update specs and roles.");
      setEditPending(false);
      return;
    }

    setEditing(null);
    setEditPending(false);
    router.refresh();
  }

  async function handleConfirmReassign(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (!reassigning) return;
    setReassignPending(true);
    setError(null);

    const res = await officerReleaseOrReassignCharacterAction({
      guildId,
      characterId: reassigning.id,
      newOwnerUserId: reassignTargetUserId || null,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not update character ownership.");
      setReassignPending(false);
      return;
    }

    setReassigning(null);
    setReassignTargetUserId("");
    setReassignPending(false);
    router.refresh();
  }

  function openEditModal(char: GuildCharacterItem) {
    setEditing(char);
    setEditMainSpec(char.mainSpec);
    setEditMainRole(
      char.mainRole ??
        resolveVerifiedSpecRole(char.className, char.mainSpec) ??
        "",
    );
    setEditOffSpec(char.offSpec ?? "");
    setEditOffRole(
      char.offRole ??
        (char.offSpec
          ? resolveVerifiedSpecRole(char.className, char.offSpec)
          : null) ??
        "",
    );
  }

  const editFeralNotice = Boolean(
    editing &&
      (requiresExplicitRoleSelection({
        className: editing.className,
        specName: editMainSpec,
      }) ||
        requiresExplicitRoleSelection({
          className: editing.className,
          specName: editOffSpec,
        })),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#9d6bff]">
            Ownership, Armory &amp; Confirmed Roles
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
            My Character &amp; Guild Roster
          </h1>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            One officer-approved main character per player. Confirm your raid
            role independently for main and off specs.
          </p>
        </div>

        <ClaimCharacterModal
          guildId={guildId}
          defaultRegion={defaultRegion}
          armoryConfigured={armoryConfigured}
          mode={myApprovedMain ? "main_change" : "initial_claim"}
          disabled={Boolean(myPendingRequest)}
          blizzardIntegration={blizzardIntegration}
          ranks={blizzardRanks}
          eligibleUnclaimedRoster={eligibleUnclaimedRoster}
        />
      </div>

      {loadError ? (
        <ErrorBanner
          title="Could not load guild characters"
          message={loadError}
        />
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}

      {/* Active Pending Request Notice for Current Player */}
      {myPendingRequest ? (
        <Card className="border-[#ff9f0a]/30">
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2.5">
              <WowClassIcon
                classId={myPendingRequest.classId}
                className={myPendingRequest.className}
                size={22}
              />
              <div>
                <CardTitle className="text-sm">
                  {myPendingRequest.requestKind === "main_change"
                    ? "Main Character Change Pending"
                    : "Character Claim Pending Officer Approval"}
                </CardTitle>
                <CardDescription>
                  {myPendingRequest.name} {myPendingRequest.surname} (
                  {myPendingRequest.className} · {myPendingRequest.mainSpec}{" "}
                  {myPendingRequest.mainRole?.toUpperCase() ?? ""})
                </CardDescription>
              </div>
            </div>
            <ClaimBadge
              status={myPendingRequest.claimStatus}
              requestKind={myPendingRequest.requestKind}
            />
          </CardHeader>
          <CardContent className="text-xs text-[#a1a1aa]">
            {myPendingRequest.requestKind === "main_change"
              ? "Your current approved main remains active for raid signups until an officer reviews this request. This requested character cannot sign up before approval."
              : "A pending claim does not grant raid signup access until an officer approves ownership."}
          </CardContent>
        </Card>
      ) : null}

      {/* Officer Pending Claim & Main-Change Approval Queue */}
      {staff && pendingClaims.length > 0 ? (
        <Card className="border-[#ff9f0a]/30">
          <CardHeader>
            <div>
              <CardTitle>Pending Claims &amp; Main Changes</CardTitle>
              <CardDescription>
                Manual officer ownership check. Approving a main change releases
                the player&apos;s previous main and clears its upcoming signups.
              </CardDescription>
            </div>
            <Badge variant="warning" className="tabular-nums">
              {pendingClaims.length} pending
            </Badge>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.07]">
            {pendingClaims.map((char) => {
              const hasConflict =
                Boolean(char.externalId) &&
                (pendingCountByExternalId.get(char.externalId) ?? 0) > 1;
              const discordId = discordIdByUserId.get(char.userId);
              const rankLabel =
                char.blizzardRank !== null
                  ? (rankLabelByIndex.get(char.blizzardRank) ??
                    `Rank ${char.blizzardRank}`)
                  : null;

              return (
                <div
                  key={char.id}
                  className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <WowClassIcon
                        classId={char.classId}
                        className={char.className}
                        size={20}
                      />
                      <span className="font-semibold text-[#f5f5f7]">
                        {char.name} {char.surname}
                      </span>
                      <span
                        className="text-xs font-medium"
                        style={{ color: getWowClassColor(char.className) }}
                      >
                        {char.level ? `Lv ${char.level} ` : ""}
                        {char.className}
                      </span>
                      <ClaimBadge
                        status={char.claimStatus}
                        requestKind={char.requestKind}
                      />
                      {rankLabel ? (
                        <Badge variant="neutral">{rankLabel}</Badge>
                      ) : null}
                      {hasConflict ? (
                        <Badge variant="danger">Competing claim</Badge>
                      ) : null}
                    </div>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-[#a1a1aa]">
                      <span>
                        Requested by{" "}
                        <strong className="text-[#f5f5f7]">
                          {char.ownerDisplayName}
                        </strong>
                        {discordId ? (
                          <span className="font-mono text-[10px] text-[#8a8a94]">
                            {" "}
                            (Discord {discordId})
                          </span>
                        ) : null}
                      </span>
                      <span>·</span>
                      <WowSpecIcon
                        specId={char.mainSpecId}
                        className={char.className}
                        specName={char.mainSpec}
                        size={14}
                      />
                      <span>
                        Main: {char.mainSpec} (
                        {char.mainRole?.toUpperCase() ?? "Unset"})
                      </span>
                      {char.offSpec ? (
                        <>
                          <span>·</span>
                          <WowSpecIcon
                            specId={char.offSpecId}
                            className={char.className}
                            specName={char.offSpec}
                            size={14}
                          />
                          <span>
                            Off: {char.offSpec} (
                            {char.offRole?.toUpperCase() ?? "Unset"})
                          </span>
                        </>
                      ) : null}
                    </p>
                    <p className="text-[11px] text-[#8a8a94]">
                      Requested {formatUtc(char.createdAt)} UTC
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {char.userId === currentUserId ? (
                      <Badge
                        variant="neutral"
                        title="Another authorized Officer, Admin, or Owner must approve your claim."
                      >
                        Awaiting another officer
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === char.id}
                        onClick={() => handleReview(char.id, "approved")}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={busyId === char.id}
                      onClick={() => handleReview(char.id, "rejected")}
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {/* My Approved Main Character */}
      {loadError ? null : !myApprovedMain ? (
        <EmptyStateCard
          icon={<Swords className="h-5 w-5 text-[#9d6bff]" />}
          title="No approved main character yet"
          description={
            myPendingRequest
              ? "Your claim request is currently awaiting officer approval."
              : "Claim your main WoW Forever character from the guild's eligible Blizzard roster and confirm your raid roles."
          }
          action={
            !myPendingRequest ? (
              <ClaimCharacterModal
                guildId={guildId}
                defaultRegion={defaultRegion}
                armoryConfigured={armoryConfigured}
                mode="initial_claim"
                triggerLabel="Claim your main character"
                blizzardIntegration={blizzardIntegration}
                ranks={blizzardRanks}
                eligibleUnclaimedRoster={eligibleUnclaimedRoster}
              />
            ) : undefined
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>My Approved Main Character</CardTitle>
              <CardDescription>
                Spec and role changes take effect immediately for future signups
                without officer approval. Existing signups keep their snapshot
                until you update them.
              </CardDescription>
            </div>
            <Badge variant="success">Active Main</Badge>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <WowClassIcon
                    classId={myApprovedMain.classId}
                    className={myApprovedMain.className}
                    size={24}
                  />
                  <span className="text-base font-semibold text-[#f5f5f7]">
                    {myApprovedMain.name} {myApprovedMain.surname}
                  </span>
                  <span
                    className="text-xs font-medium"
                    style={{
                      color: getWowClassColor(myApprovedMain.className),
                    }}
                  >
                    {myApprovedMain.level ? `Lv ${myApprovedMain.level} ` : ""}
                    {myApprovedMain.className}
                  </span>
                  {myApprovedMain.blizzardRank !== null ? (
                    <Badge variant="neutral">
                      {rankLabelByIndex.get(myApprovedMain.blizzardRank) ??
                        `Rank ${myApprovedMain.blizzardRank}`}
                    </Badge>
                  ) : null}
                  <SyncBadge
                    syncStatus={myApprovedMain.syncStatus}
                    isStale={myApprovedMain.isStale}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-[#d4d4dc]">
                  <span className="inline-flex items-center gap-1.5">
                    <WowSpecIcon
                      specId={myApprovedMain.mainSpecId}
                      className={myApprovedMain.className}
                      specName={myApprovedMain.mainSpec}
                      size={15}
                    />
                    Main:{" "}
                    <strong className="text-[#f5f5f7]">
                      {myApprovedMain.mainSpec}
                    </strong>
                    <RolePill role={myApprovedMain.mainRole} />
                  </span>
                  <span className="text-[#8a8a94]">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    {myApprovedMain.offSpec ? (
                      <>
                        <WowSpecIcon
                          specId={myApprovedMain.offSpecId}
                          className={myApprovedMain.className}
                          specName={myApprovedMain.offSpec}
                          size={15}
                        />
                        Off:{" "}
                        <strong className="text-[#f5f5f7]">
                          {myApprovedMain.offSpec}
                        </strong>
                        <RolePill role={myApprovedMain.offRole} />
                      </>
                    ) : (
                      <span className="text-[#8a8a94]">No off-spec</span>
                    )}
                  </span>
                </div>

                <p className="text-[11px] text-[#8a8a94]">
                  Armory observed: Active{" "}
                  {myApprovedMain.observedActiveSpec ?? "ambiguous"}
                  {myApprovedMain.observedAltSpec
                    ? ` / Alt ${myApprovedMain.observedAltSpec}`
                    : ""}{" "}
                  · Last synced {formatUtc(myApprovedMain.fetchedAt)} UTC
                </p>

                {myApprovedMain.lastSyncError ? (
                  <p className="inline-flex items-center gap-1.5 text-[11px] text-[#ff7b72]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Last refresh failed (snapshot preserved):{" "}
                    {myApprovedMain.lastSyncError}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busyId === myApprovedMain.id || !armoryConfigured}
                  onClick={() => handleRefresh(myApprovedMain.id)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => openEditModal(myApprovedMain)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Specs &amp; Roles
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Searchable & Filterable Guild Roster Characters */}
      {loadError ? null : (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Guild Characters</CardTitle>
              <CardDescription className="tabular-nums">
                {filteredGuildCharacters.length} shown ·{" "}
                {
                  characters.filter((c) => c.claimStatus === "approved").length
                }{" "}
                approved main(s)
                {blizzardIntegration
                  ? ` · ${eligibleUnclaimedRoster.length} unclaimed eligible in ${blizzardIntegration.guildName}`
                  : ""}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Search & Filter Bar */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <Input
                  aria-label="Search guild characters"
                  placeholder="Search name, player, or spec…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3">
                <Select
                  aria-label="Filter guild characters by class"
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
                  aria-label="Filter guild characters by Blizzard rank"
                  value={rankFilter}
                  onChange={(e) => setRankFilter(e.target.value)}
                >
                  <option value="">All ranks</option>
                  {blizzardRanks.map((r) => (
                    <option key={r.rankIndex} value={String(r.rankIndex)}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Select
                  aria-label="Filter guild characters by status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as "approved" | "all")
                  }
                >
                  <option value="approved">Approved</option>
                  <option value="all">All states</option>
                </Select>
              </div>
            </div>

            {filteredGuildCharacters.length === 0 ? (
              <p className="text-xs text-[#8a8a94]">
                No characters match the current filters.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.07]">
                {filteredGuildCharacters.map((char) => (
                  <div
                    key={char.id}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <WowClassIcon
                          classId={char.classId}
                          className={char.className}
                          size={20}
                        />
                        <span className="text-sm font-semibold text-[#f5f5f7]">
                          {char.name} {char.surname}
                        </span>
                        <span
                          className="text-xs font-medium"
                          style={{ color: getWowClassColor(char.className) }}
                        >
                          {char.className}
                        </span>
                        <span className="text-xs text-[#8a8a94]">
                          ({char.ownerDisplayName})
                        </span>
                        {char.blizzardRank !== null ? (
                          <Badge variant="neutral">
                            {rankLabelByIndex.get(char.blizzardRank) ??
                              `Rank ${char.blizzardRank}`}
                          </Badge>
                        ) : null}
                        {statusFilter === "all" ? (
                          <ClaimBadge
                            status={char.claimStatus}
                            requestKind={char.requestKind}
                          />
                        ) : null}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#a1a1aa]">
                        <WowSpecIcon
                          specId={char.mainSpecId}
                          className={char.className}
                          specName={char.mainSpec}
                          size={14}
                        />
                        <span>
                          Main:{" "}
                          <strong className="text-[#f5f5f7]">
                            {char.mainSpec}
                          </strong>
                        </span>
                        <RolePill role={char.mainRole} />
                        {char.offSpec ? (
                          <>
                            <span>·</span>
                            <WowSpecIcon
                              specId={char.offSpecId}
                              className={char.className}
                              specName={char.offSpec}
                              size={14}
                            />
                            <span>Off: {char.offSpec}</span>
                            <RolePill role={char.offRole} />
                          </>
                        ) : null}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <SyncBadge
                        syncStatus={char.syncStatus}
                        isStale={char.isStale}
                      />
                      {staff ? (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busyId === char.id || !armoryConfigured}
                            onClick={() => handleRefresh(char.id)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Sync
                          </Button>
                          {char.claimStatus === "approved" ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Release or reassign ${char.name} ${char.surname}`}
                              title="Release or reassign ownership"
                              disabled={busyId === char.id}
                              onClick={() => {
                                setReassigning(char);
                                setReassignTargetUserId("");
                              }}
                            >
                              <UserCog className="h-3.5 w-3.5" />
                              Ownership
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Remove ${char.name} ${char.surname}`}
                            title={`Remove ${char.name} ${char.surname}`}
                            disabled={busyId === char.id}
                            onClick={() => setDeletingChar(char)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#ff6961]" />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Edit Specs & Independent Roles Modal */}
      <AppClipDialog
        open={Boolean(editing)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditing(null);
        }}
        eyebrow="Specs & Confirmed Roles"
        title={editing ? `${editing.name}` : "Update"}
        accentWord={editing ? `${editing.surname}.` : "roles."}
        subtitle="Changes take effect immediately and notify officers on the dashboard (no Discord alert). Existing raid signups keep their previous snapshot until you re-save your signup."
      >
        <form onSubmit={handleSaveSpecsAndRoles} className="space-y-4">
          {editFeralNotice ? (
            <div className="flex items-start gap-2 rounded-2xl border border-[#9d6bff]/35 bg-[#9d6bff]/10 px-3 py-2.5 text-xs text-[#d7c4ff]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#9d6bff]" />
              <span>
                <strong>Feral Combat</strong> requires an explicit{" "}
                <strong>Tank</strong> or <strong>DPS</strong> role selection.
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="edit-main-spec"
                className="flex items-center gap-1.5"
              >
                {editing && editMainSpec ? (
                  <WowSpecIcon
                    className={editing.className}
                    specName={editMainSpec}
                    size={15}
                  />
                ) : null}
                Main spec
              </Label>
              <Input
                id="edit-main-spec"
                list="edit-class-spec-options"
                required
                minLength={2}
                maxLength={40}
                value={editMainSpec}
                onChange={(e) => setEditMainSpec(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-main-role">Main role</Label>
              <Select
                id="edit-main-role"
                required
                value={editMainRole}
                onChange={(e) => setEditMainRole(e.target.value as "" | RaidRole)}
              >
                <option value="" disabled>
                  Select role…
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
                htmlFor="edit-off-spec"
                className="flex items-center gap-1.5"
              >
                {editing && editOffSpec ? (
                  <WowSpecIcon
                    className={editing.className}
                    specName={editOffSpec}
                    size={15}
                  />
                ) : null}
                Off spec (optional)
              </Label>
              <Input
                id="edit-off-spec"
                list="edit-class-spec-options"
                maxLength={40}
                placeholder="Leave blank if none"
                value={editOffSpec}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditOffSpec(val);
                  if (!val.trim()) setEditOffRole("");
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-off-role">Off-spec role</Label>
              <Select
                id="edit-off-role"
                disabled={!editOffSpec.trim()}
                required={Boolean(editOffSpec.trim())}
                value={editOffRole}
                onChange={(e) => setEditOffRole(e.target.value as "" | RaidRole)}
              >
                <option value="">
                  {editOffSpec.trim() ? "Select role…" : "No off-spec"}
                </option>
                <option value="tank">Tank</option>
                <option value="healer">Healer</option>
                <option value="dps">DPS</option>
              </Select>
            </div>
          </div>

          {editing ? (
            <datalist id="edit-class-spec-options">
              {getForeverSpecsForClass(editing.className).map((spec) => (
                <option key={spec.id} value={spec.name} />
              ))}
            </datalist>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditing(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={editPending || !editMainRole}>
              {editPending ? "Saving…" : "Save specs & roles"}
            </Button>
          </div>
        </form>
      </AppClipDialog>

      {/* Officer Release / Reassign Character Modal */}
      <AppClipDialog
        open={Boolean(reassigning)}
        onOpenChange={(next) => {
          if (!next) setReassigning(null);
        }}
        eyebrow="Officer Ownership Control"
        title="Release or"
        accentWord="reassign."
        subtitle={
          reassigning
            ? `Release ${reassigning.name} ${reassigning.surname} back to unclaimed, or assign it to another guild member. Upcoming signups/slots are cleared; historical raids remain preserved.`
            : ""
        }
      >
        <form onSubmit={handleConfirmReassign} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="reassign-target-member">Action / New owner</Label>
            <Select
              id="reassign-target-member"
              value={reassignTargetUserId}
              onChange={(e) => setReassignTargetUserId(e.target.value)}
            >
              <option value="">Release ownership (set Unclaimed)</option>
              {guildMembers
                .filter((m) => m.userId !== reassigning?.userId)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    Reassign to {m.displayName}
                  </option>
                ))}
            </Select>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={reassignPending}
              onClick={() => setReassigning(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={reassignTargetUserId ? "primary" : "danger"}
              disabled={reassignPending}
            >
              {reassignPending
                ? "Updating…"
                : reassignTargetUserId
                  ? "Reassign character"
                  : "Release character"}
            </Button>
          </div>
        </form>
      </AppClipDialog>

      <ConfirmDialog
        open={Boolean(deletingChar)}
        onOpenChange={(next) => {
          if (!next) setDeletingChar(null);
        }}
        eyebrow="Character Roster"
        title="Remove"
        accentWord={deletingChar ? `${deletingChar.name}?` : "character?"}
        description={
          deletingChar
            ? `Permanently delete ${deletingChar.name} ${deletingChar.surname} (${deletingChar.className}) from this guild? Use Release Ownership instead if you want to preserve historical records.`
            : ""
        }
        confirmLabel="Remove character"
        busy={Boolean(deletingChar && busyId === deletingChar.id)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
