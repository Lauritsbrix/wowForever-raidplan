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
  X,
} from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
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
import { Input, Label } from "@/components/ui/form-controls";
import { EmptyStateCard, ErrorBanner } from "@/components/ui/states";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import {
  deleteCharacterAction,
  refreshCharacterAction,
  reviewCharacterClaimAction,
  updateCharacterSpecsAction,
} from "@/features/characters/actions";
import { ImportCharacterModal } from "@/features/characters/import-character-modal";
import { isStaffRole, type GuildRole } from "@/lib/auth/permissions";
import { getWowClassColor } from "@/lib/wow/class-colors";
import { getForeverSpecsForClass } from "@/lib/wow/forever-catalog";

export interface GuildCharacterItem {
  id: string;
  userId: string;
  ownerDisplayName: string;
  region: string;
  characterSlug: string;
  name: string;
  surname: string;
  level: number | null;
  className: string;
  raceName: string | null;
  faction: string | null;
  ruleset: string | null;
  mainSpec: string;
  offSpec: string | null;
  observedActiveSpec: string | null;
  observedAltSpec: string | null;
  observedSpecAmbiguous: boolean;
  claimStatus: "pending" | "approved" | "rejected";
  syncStatus: "ok" | "stale" | "error";
  isStale: boolean;
  lastSyncError: string | null;
  fetchedAt: string;
}

interface CharactersWorkspaceProps {
  guildId: string;
  defaultRegion: string;
  currentUserId: string;
  currentUserRole: GuildRole;
  armoryConfigured: boolean;
  characters: GuildCharacterItem[];
  loadError?: string | null;
}

function formatUtc(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

function ClaimBadge({ status }: { status: GuildCharacterItem["claimStatus"] }) {
  if (status === "approved") {
    return <Badge variant="success">Approved</Badge>;
  }
  if (status === "pending") {
    return <Badge variant="warning">Pending approval</Badge>;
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
}: CharactersWorkspaceProps) {
  const router = useRouter();
  const staff = isStaffRole(currentUserRole);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // Edit Specs App Clip Dialog
  const [editing, setEditing] = React.useState<GuildCharacterItem | null>(null);
  const [editMainSpec, setEditMainSpec] = React.useState("");
  const [editOffSpec, setEditOffSpec] = React.useState("");
  const [editPending, setEditPending] = React.useState(false);
  const [deletingChar, setDeletingChar] =
    React.useState<GuildCharacterItem | null>(null);

  const myCharacters = characters.filter((c) => c.userId === currentUserId);
  const pendingClaims = staff
    ? characters.filter((c) => c.claimStatus === "pending")
    : [];
  const approvedRoster = characters.filter((c) => c.claimStatus === "approved");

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

  async function handleSaveSpecs(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setEditPending(true);
    setError(null);

    const res = await updateCharacterSpecsAction({
      guildId,
      characterId: editing.id,
      mainSpec: editMainSpec,
      offSpec: editOffSpec,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not update specs.");
      setEditPending(false);
      return;
    }

    setEditing(null);
    setEditPending(false);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#9d6bff]">
            Armory & Specializations
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
            Characters
          </h1>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            Import WoW Forever characters via First Name &amp; Surname and
            confirm raid specs.
          </p>
        </div>

        <ImportCharacterModal
          guildId={guildId}
          defaultRegion={defaultRegion}
          armoryConfigured={armoryConfigured}
        />
      </div>

      {loadError ? (
        <ErrorBanner
          title="Could not load guild characters"
          message={loadError}
        />
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}

      {/* Officer Claim Approval Queue */}
      {staff && pendingClaims.length > 0 ? (
        <Card className="border-[#ff9f0a]/30">
          <CardHeader>
            <div>
              <CardTitle>Pending Claim Approvals</CardTitle>
              <CardDescription>
                Verify character claims before they become eligible for automatic
                raid drafting.
              </CardDescription>
            </div>
            <Badge variant="warning" className="tabular-nums">
              {pendingClaims.length} pending
            </Badge>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.07]">
            {pendingClaims.map((char) => (
              <div
                key={char.id}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <WowClassIcon className={char.className} size={20} />
                    <span className="font-semibold text-[#f5f5f7]">
                      {char.name} {char.surname}
                    </span>
                    <span
                      className="text-xs font-medium"
                      style={{ color: getWowClassColor(char.className) }}
                    >
                      {char.className}
                    </span>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#a1a1aa]">
                    <span>
                      Claimed by{" "}
                      <strong className="text-[#f5f5f7]">
                        {char.ownerDisplayName}
                      </strong>
                    </span>
                    <span>·</span>
                    <WowSpecIcon
                      className={char.className}
                      specName={char.mainSpec}
                      size={14}
                    />
                    <span>Main: {char.mainSpec}</span>
                    {char.offSpec ? (
                      <>
                        <span>·</span>
                        <WowSpecIcon
                          className={char.className}
                          specName={char.offSpec}
                          size={14}
                        />
                        <span>Off: {char.offSpec}</span>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === char.id}
                    onClick={() => handleReview(char.id, "approved")}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Approve
                  </Button>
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
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* My Characters */}
      {loadError ? null : myCharacters.length === 0 ? (
        <EmptyStateCard
          icon={<Swords className="h-5 w-5 text-[#9d6bff]" />}
          title="No characters registered yet"
          description="Import one or more WoW Forever characters using First Name and Surname. You will choose one character per raid signup."
          action={
            <ImportCharacterModal
              guildId={guildId}
              defaultRegion={defaultRegion}
              armoryConfigured={armoryConfigured}
              triggerLabel="Import your first character"
            />
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>My Characters</CardTitle>
              <CardDescription className="tabular-nums">
                {myCharacters.length}{" "}
                {myCharacters.length === 1 ? "character" : "characters"} linked to
                your account in this guild
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-white/[0.07]">
            {myCharacters.map((char) => (
              <div
                key={char.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <WowClassIcon className={char.className} size={22} />
                    <span className="text-sm font-semibold text-[#f5f5f7]">
                      {char.name} {char.surname}
                    </span>
                    <span
                      className="text-xs font-medium"
                      style={{ color: getWowClassColor(char.className) }}
                    >
                      {char.level ? `Lv ${char.level} ` : ""}
                      {char.className}
                    </span>
                    <ClaimBadge status={char.claimStatus} />
                    <SyncBadge
                      syncStatus={char.syncStatus}
                      isStale={char.isStale}
                    />
                  </div>

                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-[#d4d4dc]">
                    <WowSpecIcon
                      className={char.className}
                      specName={char.mainSpec}
                      size={15}
                    />
                    <span>
                      Main spec:{" "}
                      <strong className="text-[#f5f5f7]">{char.mainSpec}</strong>
                    </span>
                    <span className="text-[#8a8a94]">·</span>
                    {char.offSpec ? (
                      <WowSpecIcon
                        className={char.className}
                        specName={char.offSpec}
                        size={15}
                      />
                    ) : null}
                    <span>
                      Off spec:{" "}
                      <strong className="text-[#f5f5f7]">
                        {char.offSpec ?? "—"}
                      </strong>
                    </span>
                  </p>

                  <p className="text-[11px] text-[#6e6e76]">
                    Armory observed: Active{" "}
                    {char.observedActiveSpec ?? "ambiguous"}
                    {char.observedAltSpec
                      ? ` / Alt ${char.observedAltSpec}`
                      : ""}{" "}
                    · Last synced {formatUtc(char.fetchedAt)} UTC
                  </p>

                  {char.lastSyncError ? (
                    <p className="inline-flex items-center gap-1.5 text-[11px] text-[#ff7b72]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Last refresh failed (snapshot preserved):{" "}
                      {char.lastSyncError}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyId === char.id || !armoryConfigured}
                    onClick={() => handleRefresh(char.id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setEditing(char);
                      setEditMainSpec(char.mainSpec);
                      setEditOffSpec(char.offSpec ?? "");
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Specs
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={busyId === char.id}
                    onClick={() => setDeletingChar(char)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Approved Guild Roster Characters */}
      {loadError ? null : (
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Guild Characters</CardTitle>
            <CardDescription className="tabular-nums">
              {approvedRoster.length} approved{" "}
              {approvedRoster.length === 1 ? "character" : "characters"} ready for
              raids
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {approvedRoster.length === 0 ? (
            <p className="text-xs text-[#6e6e76]">
              No approved characters in this guild yet.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {approvedRoster.map((char) => (
                <div
                  key={char.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <WowClassIcon className={char.className} size={20} />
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
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#a1a1aa]">
                      <WowSpecIcon
                        className={char.className}
                        specName={char.mainSpec}
                        size={14}
                      />
                      <span>
                        Main:{" "}
                        <strong className="text-[#f5f5f7]">{char.mainSpec}</strong>
                      </span>
                      <span>·</span>
                      {char.offSpec ? (
                        <WowSpecIcon
                          className={char.className}
                          specName={char.offSpec}
                          size={14}
                        />
                      ) : null}
                      <span>Off: {char.offSpec ?? "—"}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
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

      {/* Edit Specs Modal */}
      <AppClipDialog
        open={Boolean(editing)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEditing(null);
        }}
        eyebrow="Specialization Confirmation"
        title={editing ? `${editing.name}` : "Update"}
        accentWord={editing ? `${editing.surname}.` : "specs."}
        subtitle="Set your preferred raid main spec and optional off spec. Armory refreshes will never overwrite your confirmed specs."
      >
        <form onSubmit={handleSaveSpecs} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="edit-main-spec" className="flex items-center gap-1.5">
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
            <Label htmlFor="edit-off-spec" className="flex items-center gap-1.5">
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
              onChange={(e) => setEditOffSpec(e.target.value)}
            />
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
            <Button type="submit" disabled={editPending}>
              {editPending ? "Saving…" : "Save specs"}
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
        accentWord={
          deletingChar ? `${deletingChar.name}?` : "character?"
        }
        description={
          deletingChar
            ? `Remove ${deletingChar.name} ${deletingChar.surname} (${deletingChar.className}) from this guild? Active raid signups using this character will also be removed.`
            : ""
        }
        confirmLabel="Remove character"
        busy={Boolean(deletingChar && busyId === deletingChar.id)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
