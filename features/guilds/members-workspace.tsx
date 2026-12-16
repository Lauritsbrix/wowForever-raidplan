"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Link2,
  LogOut,
  Plus,
  Trash2,
  UserMinus,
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
import { Input, Label, Select } from "@/components/ui/form-controls";
import { RoleBadge } from "@/components/ui/role-badge";
import { EmptyStateCard, ErrorBanner } from "@/components/ui/states";
import {
  createInviteAction,
  leaveGuildAction,
  removeMemberAction,
  revokeInviteAction,
  updateMemberRoleAction,
} from "@/features/guilds/actions";
import {
  ASSIGNABLE_ROLES,
  canAssignPrivilegedRoles,
  canInviteOrRemoveRaiders,
  canLeaveGuild,
  canRemoveTargetMember,
  type AssignableGuildRole,
  type GuildRole,
} from "@/lib/auth/permissions";

export interface MemberItem {
  userId: string;
  role: GuildRole;
  joinedAt: string;
  displayName: string;
  discordUserId: string;
}

export interface InviteItem {
  id: string;
  label: string | null;
  expiresAt: string;
  isExpired: boolean;
  revokedAt: string | null;
  maxUses: number | null;
  useCount: number;
  createdAt: string;
}

interface MembersWorkspaceProps {
  guildId: string;
  guildName: string;
  currentUserId: string;
  currentUserRole: GuildRole;
  members: MemberItem[];
  invites: InviteItem[];
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function MembersWorkspace({
  guildId,
  guildName,
  currentUserId,
  currentUserRole,
  members,
  invites,
}: MembersWorkspaceProps) {
  const router = useRouter();
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Invite creation dialog state
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [inviteLabel, setInviteLabel] = React.useState("");
  const [expiresInHours, setExpiresInHours] = React.useState("72");
  const [maxUses, setMaxUses] = React.useState("");
  const [invitePending, setInvitePending] = React.useState(false);
  const [createdUrl, setCreatedUrl] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [removingMember, setRemovingMember] = React.useState<{
    userId: string;
    displayName: string;
  } | null>(null);
  const [leaveOpen, setLeaveOpen] = React.useState(false);

  const isStaff = canInviteOrRemoveRaiders(currentUserRole);
  const isOwner = canAssignPrivilegedRoles(currentUserRole);

  async function handleRoleChange(
    targetUserId: string,
    newRole: AssignableGuildRole,
  ) {
    setBusyId(targetUserId);
    setActionError(null);
    const result = await updateMemberRoleAction({
      guildId,
      targetUserId,
      newRole,
    });
    if (!result.ok) {
      setActionError(result.error ?? "Could not update member role.");
    } else {
      router.refresh();
    }
    setBusyId(null);
  }

  async function handleConfirmRemoveMember() {
    if (!removingMember) return;
    const { userId: targetUserId } = removingMember;
    setBusyId(targetUserId);
    setActionError(null);
    const result = await removeMemberAction({ guildId, targetUserId });
    if (!result.ok) {
      setActionError(result.error ?? "Could not remove member.");
    } else {
      router.refresh();
    }
    setBusyId(null);
    setRemovingMember(null);
  }

  async function handleConfirmLeaveGuild() {
    setBusyId("leave");
    setActionError(null);
    const result = await leaveGuildAction(guildId);
    if (result && !result.ok) {
      setActionError(result.error ?? "Could not leave guild.");
      setBusyId(null);
      setLeaveOpen(false);
    }
  }

  async function handleCreateInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInvitePending(true);
    setActionError(null);

    const result = await createInviteAction({
      guildId,
      label: inviteLabel || undefined,
      expiresInHours: Number(expiresInHours),
      maxUses: maxUses === "" ? "" : Number(maxUses),
    });

    if (!result.ok || !result.data) {
      setActionError(result.error ?? "Could not create invite.");
      setInvitePending(false);
      return;
    }

    setCreatedUrl(result.data.inviteUrl);
    setInvitePending(false);
    router.refresh();
  }

  async function handleRevokeInvite(inviteId: string) {
    setBusyId(inviteId);
    setActionError(null);
    const result = await revokeInviteAction(guildId, inviteId);
    if (!result.ok) {
      setActionError(result.error ?? "Could not revoke invite.");
    } else {
      router.refresh();
    }
    setBusyId(null);
  }

  async function handleCopyUrl() {
    if (!createdUrl) return;
    await navigator.clipboard.writeText(createdUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#9d6bff]">
            Roster Access & RBAC
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
            Members & Invites
          </h1>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            Guild-scoped roles. Only the Owner can assign Admin or Officer roles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canLeaveGuild(currentUserRole) ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busyId === "leave"}
              onClick={() => setLeaveOpen(true)}
            >
              <LogOut className="h-3.5 w-3.5" />
              Leave guild
            </Button>
          ) : null}

          {isStaff ? (
            <AppClipDialog
              open={inviteOpen}
              onOpenChange={(nextOpen) => {
                setInviteOpen(nextOpen);
                if (!nextOpen) {
                  setCreatedUrl(null);
                  setInviteLabel("");
                  setMaxUses("");
                  setCopied(false);
                }
              }}
              eyebrow="Guild Invite"
              title="Generate invite"
              accentWord="link."
              subtitle="Only a SHA-256 hash is stored in the database. Copy and share the link before closing."
              footerMeta="Expiring & revocable · New members join with the Raider role."
              trigger={
                <Button type="button" size="md">
                  <Plus className="h-4 w-4" />
                  Create invite
                </Button>
              }
            >
              {createdUrl ? (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 p-4">
                    <p className="text-xs font-semibold text-[#5ee17d]">
                      Invite link ready
                    </p>
                    <p className="mt-1.5 break-all font-mono text-xs text-[#f5f5f7]">
                      {createdUrl}
                    </p>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setInviteOpen(false)}
                    >
                      Done
                    </Button>
                    <Button type="button" onClick={handleCopyUrl}>
                      {copied ? (
                        <>
                          <Check className="h-4 w-4" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          Copy link
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateInvite} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="invite-label">Label (optional)</Label>
                    <Input
                      id="invite-label"
                      maxLength={60}
                      placeholder="e.g. Core Raiders — December"
                      value={inviteLabel}
                      onChange={(e) => setInviteLabel(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="invite-expiry">Expires in</Label>
                      <Select
                        id="invite-expiry"
                        value={expiresInHours}
                        onChange={(e) => setExpiresInHours(e.target.value)}
                      >
                        <option value="24">24 hours</option>
                        <option value="72">3 days</option>
                        <option value="168">7 days</option>
                        <option value="720">30 days</option>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="invite-max-uses">Max uses (optional)</Label>
                      <Input
                        id="invite-max-uses"
                        type="number"
                        min={1}
                        max={500}
                        placeholder="Unlimited"
                        value={maxUses}
                        onChange={(e) => setMaxUses(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setInviteOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={invitePending}>
                      {invitePending ? "Creating…" : "Create link"}
                    </Button>
                  </div>
                </form>
              )}
            </AppClipDialog>
          ) : null}
        </div>
      </div>

      {actionError ? <ErrorBanner message={actionError} /> : null}

      {/* Member List */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Guild Members</CardTitle>
            <CardDescription className="tabular-nums">
              {members.length} active {members.length === 1 ? "member" : "members"}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-white/[0.07]">
            {members.map((member) => {
              const isSelf = member.userId === currentUserId;
              const canEditRole =
                isOwner && !isSelf && member.role !== "owner";
              const canRemove = canRemoveTargetMember(
                currentUserRole,
                member.role,
                isSelf,
              );

              return (
                <div
                  key={member.userId}
                  className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[#f5f5f7]">
                        {member.displayName}
                      </span>
                      {isSelf ? <Badge variant="neutral">You</Badge> : null}
                      <RoleBadge role={member.role} />
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-[#6e6e76]">
                      Discord ID {member.discordUserId} · Joined{" "}
                      {formatDate(member.joinedAt)} UTC
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canEditRole ? (
                      <Select
                        aria-label={`Change role for ${member.displayName}`}
                        value={member.role}
                        disabled={busyId === member.userId}
                        onChange={(e) =>
                          handleRoleChange(
                            member.userId,
                            e.target.value as AssignableGuildRole,
                          )
                        }
                        className="h-9 w-32 text-xs"
                      >
                        {ASSIGNABLE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r.charAt(0).toUpperCase() + r.slice(1)}
                          </option>
                        ))}
                      </Select>
                    ) : null}

                    {canRemove ? (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={busyId === member.userId}
                        onClick={() =>
                          setRemovingMember({
                            userId: member.userId,
                            displayName: member.displayName,
                          })
                        }
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Invites Section (Staff Only) */}
      {isStaff ? (
        invites.length === 0 ? (
          <EmptyStateCard
            icon={<Link2 className="h-5 w-5" />}
            title="No invite links yet"
            description="Create an expiring, revocable invite link to bring raiders into this guild."
            action={
              <Button type="button" onClick={() => setInviteOpen(true)}>
                <Plus className="h-4 w-4" />
                Create first invite
              </Button>
            }
          />
        ) : (
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Invite Links</CardTitle>
                <CardDescription>
                  Raw tokens are shown only once at creation. Revoke any link
                  immediately below.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-white/[0.07]">
                {invites.map((invite) => {
                  const isRevoked = Boolean(invite.revokedAt);
                  const isExpired = invite.isExpired;
                  const isExhausted =
                    invite.maxUses !== null &&
                    invite.useCount >= invite.maxUses;
                  const isActive = !isRevoked && !isExpired && !isExhausted;

                  return (
                    <div
                      key={invite.id}
                      className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[#f5f5f7]">
                            {invite.label || "Standard invite"}
                          </span>
                          {isRevoked ? (
                            <Badge variant="danger">Revoked</Badge>
                          ) : isExpired ? (
                            <Badge variant="warning">Expired</Badge>
                          ) : isExhausted ? (
                            <Badge variant="neutral">Max uses reached</Badge>
                          ) : (
                            <Badge variant="success">Active</Badge>
                          )}
                        </div>
                        <p className="mt-1 tabular-nums text-xs text-[#6e6e76]">
                          Uses: {invite.useCount}
                          {invite.maxUses !== null ? ` / ${invite.maxUses}` : " / ∞"} ·
                          Expires {formatDate(invite.expiresAt)} UTC
                        </p>
                      </div>

                      {isActive ? (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={busyId === invite.id}
                          onClick={() => handleRevokeInvite(invite.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Revoke
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )
      ) : null}

      <ConfirmDialog
        open={Boolean(removingMember)}
        onOpenChange={(next) => {
          if (!next) setRemovingMember(null);
        }}
        eyebrow="Guild Access"
        title="Remove"
        accentWord={
          removingMember ? `${removingMember.displayName}?` : "member?"
        }
        description={
          removingMember
            ? `Remove ${removingMember.displayName} from ${guildName}? They will lose access to this guild immediately unless re-invited.`
            : ""
        }
        confirmLabel="Remove member"
        busy={Boolean(removingMember && busyId === removingMember.userId)}
        onConfirm={handleConfirmRemoveMember}
      />

      <ConfirmDialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        eyebrow="Leave Guild"
        title="Leave"
        accentWord={`${guildName}?`}
        description="You will lose access to this guild's raids, roster, and consumes, and will need a new invite link to rejoin."
        confirmLabel="Leave guild"
        busy={busyId === "leave"}
        onConfirm={handleConfirmLeaveGuild}
      />
    </div>
  );
}
