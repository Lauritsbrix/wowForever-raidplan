"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, CheckCircle2, History, Trash2 } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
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
import {
  deleteGuildAction,
  transferOwnershipAction,
  updateGuildSettingsAction,
} from "@/features/guilds/actions";
import { COMMON_TIMEZONES, GUILD_REGIONS } from "@/features/guilds/schemas";
import {
  canDeleteGuild,
  canManageGuildSettings,
  canTransferOwnership,
  type GuildRole,
} from "@/lib/auth/permissions";

export interface AuditItem {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actorName: string;
}

export interface TransferCandidate {
  userId: string;
  displayName: string;
  role: GuildRole;
}

interface SettingsWorkspaceProps {
  guild: {
    id: string;
    name: string;
    slug: string;
    region: string;
    timezone: string;
  };
  currentUserRole: GuildRole;
  transferCandidates: TransferCandidate[];
  auditLogs: AuditItem[];
}

function formatUtc(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function SettingsWorkspace({
  guild,
  currentUserRole,
  transferCandidates,
  auditLogs,
}: SettingsWorkspaceProps) {
  const router = useRouter();
  const canEdit = canManageGuildSettings(currentUserRole);
  const canTransfer = canTransferOwnership(currentUserRole);
  const canDelete = canDeleteGuild(currentUserRole);

  const [name, setName] = React.useState(guild.name);
  const [region, setRegion] = React.useState(guild.region);
  const [timezone, setTimezone] = React.useState(guild.timezone);
  const [saving, setSaving] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Transfer ownership modal
  const [transferOpen, setTransferOpen] = React.useState(false);
  const [newOwnerId, setNewOwnerId] = React.useState(
    transferCandidates[0]?.userId ?? "",
  );
  const [transferPending, setTransferPending] = React.useState(false);
  const [transferError, setTransferError] = React.useState<string | null>(null);

  // Delete guild modal
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [confirmName, setConfirmName] = React.useState("");
  const [deletePending, setDeletePending] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  async function handleSaveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(false);

    const result = await updateGuildSettingsAction({
      guildId: guild.id,
      name,
      region,
      timezone,
    });

    if (!result.ok) {
      setError(result.error ?? "Could not update guild settings.");
    } else {
      setSavedNotice(true);
      router.refresh();
    }
    setSaving(false);
  }

  async function handleTransfer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTransferPending(true);
    setTransferError(null);

    const result = await transferOwnershipAction({
      guildId: guild.id,
      newOwnerUserId: newOwnerId,
    });

    if (!result.ok) {
      setTransferError(result.error ?? "Ownership transfer failed.");
      setTransferPending(false);
      return;
    }

    setTransferOpen(false);
    setTransferPending(false);
    router.refresh();
  }

  async function handleDelete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeletePending(true);
    setDeleteError(null);

    const result = await deleteGuildAction({
      guildId: guild.id,
      confirmName,
    });

    if (result && !result.ok) {
      setDeleteError(result.error ?? "Could not delete guild.");
      setDeletePending(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#9d6bff]">
          Guild Configuration
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-[#a1a1aa]">
          Manage guild profile, review audit events, and handle ownership governance.
        </p>
      </div>

      {/* General Settings */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>General</CardTitle>
            <CardDescription>
              {canEdit
                ? "Changes apply to all members and future raid schedules."
                : "View-only for Raiders. Officers, Admins, and the Owner can edit settings."}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="settings-name">Guild name</Label>
              <Input
                id="settings-name"
                value={name}
                disabled={!canEdit || saving}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={60}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="settings-region">Region</Label>
                <Select
                  id="settings-region"
                  value={region}
                  disabled={!canEdit || saving}
                  onChange={(e) => setRegion(e.target.value)}
                >
                  {GUILD_REGIONS.map((item) => (
                    <option key={item} value={item}>
                      {item.toUpperCase()}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-timezone">Timezone</Label>
                <Select
                  id="settings-timezone"
                  value={timezone}
                  disabled={!canEdit || saving}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {error ? <ErrorBanner message={error} /> : null}

            {savedNotice ? (
              <div className="flex items-center gap-2 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 px-4 py-2.5 text-xs font-medium text-[#5ee17d]">
                <CheckCircle2 className="h-4 w-4" />
                Guild settings saved.
              </div>
            ) : null}

            {canEdit ? (
              <div className="flex justify-end pt-1">
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </div>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {/* Owner Governance / Danger Zone */}
      {canTransfer || canDelete ? (
        <Card className="border-[#ff453a]/25">
          <CardHeader>
            <div>
              <CardTitle>Ownership & Danger Zone</CardTitle>
              <CardDescription>
                Owner-only actions. Every action is atomic and recorded in the guild audit log.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Transfer Ownership */}
            <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#111115] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#f5f5f7]">
                  Transfer guild ownership
                </p>
                <p className="mt-0.5 text-xs text-[#a1a1aa]">
                  Atomically promote an existing guild member to Owner. Your role becomes Admin.
                </p>
              </div>

              <AppClipDialog
                open={transferOpen}
                onOpenChange={setTransferOpen}
                eyebrow="Ownership Transfer"
                title="Transfer"
                accentWord="ownership."
                subtitle="This updates the guild owner atomically. You will immediately become an Admin."
                footerMeta="Exactly one owner per guild is enforced by the database."
                trigger={
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={transferCandidates.length === 0}
                    className="shrink-0"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    Transfer
                  </Button>
                }
              >
                <form onSubmit={handleTransfer} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="new-owner-select">New owner</Label>
                    <Select
                      id="new-owner-select"
                      value={newOwnerId}
                      onChange={(e) => setNewOwnerId(e.target.value)}
                      required
                    >
                      {transferCandidates.map((candidate) => (
                        <option key={candidate.userId} value={candidate.userId}>
                          {candidate.displayName} ({candidate.role})
                        </option>
                      ))}
                    </Select>
                  </div>

                  {transferError ? <ErrorBanner message={transferError} /> : null}

                  <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setTransferOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={transferPending}>
                      {transferPending ? "Transferring…" : "Confirm transfer"}
                    </Button>
                  </div>
                </form>
              </AppClipDialog>
            </div>

            {/* Delete Guild */}
            <div className="flex flex-col gap-3 rounded-2xl border border-[#ff453a]/25 bg-[#ff453a]/[0.05] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#f5f5f7]">
                  Delete guild
                </p>
                <p className="mt-0.5 text-xs text-[#a1a1aa]">
                  Revokes all active invites, removes guild access for all members, and stops scheduled reminders.
                </p>
              </div>

              <AppClipDialog
                open={deleteOpen}
                onOpenChange={(open) => {
                  setDeleteOpen(open);
                  if (!open) {
                    setConfirmName("");
                    setDeleteError(null);
                  }
                }}
                eyebrow="Irreversible Action"
                title="Delete"
                accentWord={`${guild.name}?`}
                subtitle="Type the exact guild name below to confirm deletion."
                footerMeta="All active invites are immediately revoked and the event is logged."
                trigger={
                  <Button type="button" variant="danger" size="sm" className="shrink-0">
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete guild
                  </Button>
                }
              >
                <form onSubmit={handleDelete} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-guild-name">
                      Type <span className="font-mono text-[#f5f5f7]">{guild.name}</span> to confirm
                    </Label>
                    <Input
                      id="confirm-guild-name"
                      value={confirmName}
                      onChange={(e) => setConfirmName(e.target.value)}
                      placeholder={guild.name}
                      required
                    />
                  </div>

                  {deleteError ? <ErrorBanner message={deleteError} /> : null}

                  <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setDeleteOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="dangerSolid"
                      disabled={deletePending || confirmName.trim() !== guild.name}
                    >
                      {deletePending ? "Deleting…" : "Delete guild"}
                    </Button>
                  </div>
                </form>
              </AppClipDialog>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Audit Log (Staff Only) */}
      {canEdit ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#9d6bff]" />
              <div>
                <CardTitle>Audit Log</CardTitle>
                <CardDescription>
                  Recent role changes, invite updates, ownership transfers, and settings events.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-[#6e6e76]">No audit events recorded yet.</p>
            ) : (
              <div className="divide-y divide-white/[0.07]">
                {auditLogs.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-[#f5f5f7]">
                        {item.action}
                      </p>
                      <p className="text-xs text-[#6e6e76]">
                        By {item.actorName} · {item.entityType}
                      </p>
                    </div>
                    <span className="shrink-0 tabular-nums text-[11px] text-[#6e6e76]">
                      {formatUtc(item.createdAt)} UTC
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
