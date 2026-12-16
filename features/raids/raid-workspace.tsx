"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock3,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Undo2,
  XCircle,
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
import { ErrorBanner } from "@/components/ui/states";
import { StatusStepper } from "@/components/ui/status-stepper";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import {
  cancelRaidAction,
  publishRaidRosterAction,
  runAutoDraftAction,
  saveDraftRosterAction,
  updateRaidAction,
  upsertRaidSignupAction,
} from "@/features/raids/actions";
import { GroupTableCard } from "@/features/raids/group-table-card";
import type { RaidWorkspaceData } from "@/features/raids/queries";
import { canDraftAndPublish, type GuildRole } from "@/lib/auth/permissions";
import {
  draftRaidRoster,
  validateRosterConstraints,
  type BenchReason,
  type DraftRosterSlot,
} from "@/lib/draft/engine";
import { getRaidCatalogEntry } from "@/lib/wow/raid-catalog";
import {
  resolveVerifiedSpecRole,
  type RaidRole,
} from "@/lib/wow/spec-roles";
import { getWowClassColor } from "@/lib/wow/class-colors";

interface RaidWorkspaceProps {
  guildId: string;
  guildSlug: string;
  guildTimezone: string;
  currentUserId: string;
  currentUserRole: GuildRole;
  workspace: RaidWorkspaceData;
}

const BENCH_REASON_LABELS: Record<BenchReason, string> = {
  raid_full: "Raid full",
  role_quota_full: "Role quota full",
  class_max_reached: "Class max reached",
  unverified_spec_role: "Unverified spec role",
  tentative_reserve: "Tentative reserve",
  character_not_approved: "Claim pending",
  user_already_assigned: "Already assigned",
  declined: "Declined",
};

function formatInTz(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(iso));
  }
}

function toLocalDatetimeInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function createEmptySlots(raidSize: number): DraftRosterSlot[] {
  return Array.from({ length: raidSize }, (_, idx) => ({
    slotIndex: idx,
    groupIndex: Math.floor(idx / 5),
    characterId: null,
    userId: null,
    characterName: null,
    className: null,
    mainSpec: null,
    offSpec: null,
    assignedSpec: null,
    assignedRole: null,
    usedOffspec: false,
    locked: false,
  }));
}

export function RaidWorkspace({
  guildId,
  guildSlug,
  guildTimezone,
  currentUserId,
  currentUserRole,
  workspace,
}: RaidWorkspaceProps) {
  const router = useRouter();
  const isStaff = canDraftAndPublish(currentUserRole);
  const { raid, signups, myCharacters, draftVersion, publishedVersion, loadError } =
    workspace;
  const catalog = getRaidCatalogEntry(raid.raidTypeId);

  const [viewMode, setViewMode] = React.useState<"draft" | "published">(
    isStaff ? "draft" : "published",
  );
  const [localDraft, setLocalDraft] = React.useState<{
    revision: number;
    slots: DraftRosterSlot[];
  } | null>(null);
  const [undoStack, setUndoStack] = React.useState<DraftRosterSlot[][]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [conflictError, setConflictError] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  const serverDraftSlots = React.useMemo(
    () =>
      draftVersion?.slots ??
      publishedVersion?.slots ??
      createEmptySlots(raid.size),
    [draftVersion, publishedVersion, raid.size],
  );

  const useLocalDraft =
    localDraft !== null && localDraft.revision >= raid.revision;
  const revision = useLocalDraft ? localDraft.revision : raid.revision;
  const draftSlots = useLocalDraft ? localDraft.slots : serverDraftSlots;

  // Signup form state (auto-resyncs when server signup changes, e.g. from Discord)
  const myExistingSignup = signups.find((s) => s.userId === currentUserId);
  const serverSignupDefaults = {
    charId: myExistingSignup?.characterId ?? myCharacters[0]?.id ?? "",
    status: (myExistingSignup?.signupStatus ?? "going") as
      | "going"
      | "tentative"
      | "declined",
    allowOffspec: myExistingSignup?.allowOffspec ?? false,
    note: myExistingSignup?.note ?? "",
  };
  const serverSignupSig = `${serverSignupDefaults.charId}|${serverSignupDefaults.status}|${serverSignupDefaults.allowOffspec}|${serverSignupDefaults.note}`;
  const [signupDraft, setSignupDraft] = React.useState<{
    sig: string;
    charId: string;
    status: "going" | "tentative" | "declined";
    allowOffspec: boolean;
    note: string;
  }>({ sig: serverSignupSig, ...serverSignupDefaults });

  const activeSignup =
    signupDraft.sig === serverSignupSig ? signupDraft : serverSignupDefaults;
  const signupCharId = activeSignup.charId;
  const signupStatus = activeSignup.status;
  const allowOffspec = activeSignup.allowOffspec;
  const signupNote = activeSignup.note;

  function updateSignupDraft(
    patch: Partial<{
      charId: string;
      status: "going" | "tentative" | "declined";
      allowOffspec: boolean;
      note: string;
    }>,
  ) {
    setSignupDraft((prev) => {
      const base =
        prev.sig === serverSignupSig ? prev : { sig: serverSignupSig, ...serverSignupDefaults };
      return { ...base, ...patch };
    });
  }
  const [signupPending, setSignupPending] = React.useState(false);

  // Slot edit/swap modal state
  const [editingSlot, setEditingSlot] = React.useState<DraftRosterSlot | null>(
    null,
  );
  const [slotCharId, setSlotCharId] = React.useState("");
  const [slotTargetIdx, setSlotTargetIdx] = React.useState(0);
  const [slotAssignedSpec, setSlotAssignedSpec] = React.useState("");
  const [slotAssignedRole, setSlotAssignedRole] = React.useState<string>("");
  const [slotLocked, setSlotLocked] = React.useState(false);

  // Publish & Cancel confirm dialogs
  const [publishOpen, setPublishOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);

  // Edit raid dialog
  const [editRaidOpen, setEditRaidOpen] = React.useState(false);
  const [editName, setEditName] = React.useState(raid.name);
  const [editDesc, setEditDesc] = React.useState(raid.description ?? "");
  const [editStart, setEditStart] = React.useState(() =>
    toLocalDatetimeInput(raid.startAt),
  );
  const [editDeadline, setEditDeadline] = React.useState(() =>
    toLocalDatetimeInput(raid.signupDeadline),
  );

  const activeSlots =
    viewMode === "draft" && isStaff
      ? draftSlots
      : (publishedVersion?.slots ?? createEmptySlots(raid.size));

  const validation = React.useMemo(
    () => validateRosterConstraints(raid.size, raid.constraints, activeSlots),
    [raid.size, raid.constraints, activeSlots],
  );

  // Compute transparent bench reasons against current active slots
  const currentBench = React.useMemo(() => {
    const preview = draftRaidRoster({
      raidSize: raid.size,
      constraints: raid.constraints,
      signups,
      lockedSlots: activeSlots
        .filter((s) => s.characterId && s.userId)
        .map((s) => ({
          slotIndex: s.slotIndex,
          characterId: s.characterId!,
          userId: s.userId!,
          characterName: s.characterName ?? "Raider",
          className: s.className ?? "Unknown",
          mainSpec: s.mainSpec ?? "Unknown",
          offSpec: s.offSpec,
          assignedSpec: s.assignedSpec ?? s.mainSpec ?? "Unknown",
          assignedRole: s.assignedRole,
        })),
      specRoleResolver: resolveVerifiedSpecRole,
    });
    const assignedUserSet = new Set(
      activeSlots
        .map((s) => s.userId)
        .filter((id): id is string => Boolean(id)),
    );
    return preview.bench.filter((b) => !assignedUserSet.has(b.userId));
  }, [raid.size, raid.constraints, signups, activeSlots]);

  const roleCounts = React.useMemo(() => {
    let tank = 0;
    let healer = 0;
    let dps = 0;
    let filled = 0;
    for (const s of activeSlots) {
      if (!s.characterId) continue;
      filled += 1;
      if (s.assignedRole === "tank") tank += 1;
      else if (s.assignedRole === "healer") healer += 1;
      else if (s.assignedRole === "dps") dps += 1;
    }
    return { tank, healer, dps, filled };
  }, [activeSlots]);

  function handleActionFailure(message: string) {
    if (message.includes("REVISION_CONFLICT")) {
      setConflictError(message);
    } else {
      setError(message);
    }
  }

  async function persistSlots(
    nextSlots: DraftRosterSlot[],
    pushUndoSnapshot: DraftRosterSlot[] | null,
  ) {
    setBusy(true);
    setError(null);
    setConflictError(null);
    setSuccessMsg(null);

    const payload = nextSlots.map((s) => ({
      slotIndex: s.slotIndex,
      characterId: s.characterId,
      assignedSpec: s.assignedSpec,
      assignedRole: s.assignedRole,
      locked: s.locked,
    }));

    const res = await saveDraftRosterAction({
      guildId,
      raidId: raid.id,
      expectedRevision: revision,
      slots: payload,
    });

    if (!res.ok || !res.data) {
      handleActionFailure(res.error ?? "Could not save draft roster.");
      setBusy(false);
      return false;
    }

    if (pushUndoSnapshot) {
      setUndoStack((prev) => [...prev.slice(-14), pushUndoSnapshot]);
    }
    setLocalDraft({ revision: res.data.revision, slots: nextSlots });
    setViewMode("draft");
    setBusy(false);
    router.refresh();
    return true;
  }

  async function handleAutoDraft(preserveLocks: boolean) {
    setBusy(true);
    setError(null);
    setConflictError(null);
    setSuccessMsg(null);
    const snapshotBefore = draftSlots.map((s) => ({ ...s }));

    const res = await runAutoDraftAction({
      guildId,
      raidId: raid.id,
      expectedRevision: revision,
      preserveLocks,
    });

    if (!res.ok || !res.data) {
      handleActionFailure(res.error ?? "Drafting failed.");
      setBusy(false);
      return;
    }

    setUndoStack((prev) => [...prev.slice(-14), snapshotBefore]);
    setLocalDraft({ revision: res.data.revision, slots: res.data.slots });
    setViewMode("draft");
    setSuccessMsg(
      preserveLocks
        ? "Unlocked slots redrafted deterministically. Review before publishing."
        : "Team drafted deterministically. Review and publish when ready.",
    );
    setBusy(false);
    router.refresh();
  }

  async function handleUndo() {
    const previous = undoStack[undoStack.length - 1];
    if (!previous) return;
    const ok = await persistSlots(previous, null);
    if (ok) {
      setUndoStack((prev) => prev.slice(0, -1));
      setSuccessMsg("Reverted to previous draft state.");
    }
  }

  async function handleToggleLock(slot: DraftRosterSlot) {
    const before = draftSlots.map((s) => ({ ...s }));
    const next = draftSlots.map((s) =>
      s.slotIndex === slot.slotIndex ? { ...s, locked: !s.locked } : s,
    );
    await persistSlots(next, before);
  }

  function openSlotEditor(slot: DraftRosterSlot) {
    setEditingSlot(slot);
    setSlotCharId(slot.characterId ?? "");
    setSlotTargetIdx(slot.slotIndex);
    setSlotAssignedSpec(slot.assignedSpec ?? slot.mainSpec ?? "");
    setSlotAssignedRole(slot.assignedRole ?? "");
    setSlotLocked(slot.locked);
  }

  async function handleSaveSlotEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingSlot) return;

    const before = draftSlots.map((s) => ({ ...s }));
    const next = draftSlots.map((s) => ({ ...s }));
    const srcIdx = editingSlot.slotIndex;
    const dstIdx = slotTargetIdx;

    if (!slotCharId) {
      // Clear slot to bench
      next[srcIdx] = {
        ...next[srcIdx]!,
        characterId: null,
        userId: null,
        characterName: null,
        className: null,
        mainSpec: null,
        offSpec: null,
        assignedSpec: null,
        assignedRole: null,
        usedOffspec: false,
        locked: false,
      };
    } else {
      const existingSlotIdx = next.findIndex(
        (s) => s.characterId === slotCharId,
      );
      const signup = signups.find((s) => s.characterId === slotCharId);

      // Build updated entry for chosen character
      const sourceEntry =
        existingSlotIdx >= 0 ? next[existingSlotIdx]! : null;
      const charName =
        sourceEntry?.characterName ?? signup?.characterName ?? "Raider";
      const className = sourceEntry?.className ?? signup?.className ?? "Unknown";
      const mainSpec = sourceEntry?.mainSpec ?? signup?.mainSpec ?? "Unknown";
      const offSpec = sourceEntry?.offSpec ?? signup?.offSpec ?? null;
      const userId = sourceEntry?.userId ?? signup?.userId ?? null;
      const assignedSpec = slotAssignedSpec.trim() || mainSpec;
      const assignedRole =
        slotAssignedRole === "tank" ||
        slotAssignedRole === "healer" ||
        slotAssignedRole === "dps"
          ? (slotAssignedRole as RaidRole)
          : resolveVerifiedSpecRole(className, assignedSpec);

      const updatedSlot: DraftRosterSlot = {
        slotIndex: dstIdx,
        groupIndex: Math.floor(dstIdx / 5),
        characterId: slotCharId,
        userId,
        characterName: charName,
        className,
        mainSpec,
        offSpec,
        assignedSpec,
        assignedRole,
        usedOffspec: assignedSpec.toLowerCase() !== mainSpec.toLowerCase(),
        locked: slotLocked,
      };

      const displacedAtDst = next[dstIdx]!;

      if (existingSlotIdx >= 0 && existingSlotIdx !== dstIdx) {
        // Swap existing slotted character into dstIdx (moving dst occupant to existingSlotIdx)
        next[existingSlotIdx] = {
          ...displacedAtDst,
          slotIndex: existingSlotIdx,
          groupIndex: Math.floor(existingSlotIdx / 5),
        };
      } else if (dstIdx !== srcIdx) {
        // Moving character from srcIdx to dstIdx -> swap with dstIdx occupant
        next[srcIdx] = {
          ...displacedAtDst,
          slotIndex: srcIdx,
          groupIndex: Math.floor(srcIdx / 5),
        };
      }

      // Ensure no duplicate user elsewhere in roster
      if (userId) {
        for (let i = 0; i < next.length; i++) {
          if (i !== dstIdx && next[i]!.userId === userId) {
            next[i] = {
              ...next[i]!,
              characterId: null,
              userId: null,
              characterName: null,
              className: null,
              mainSpec: null,
              offSpec: null,
              assignedSpec: null,
              assignedRole: null,
              usedOffspec: false,
              locked: false,
            };
          }
        }
      }

      next[dstIdx] = updatedSlot;
    }

    const ok = await persistSlots(next, before);
    if (ok) {
      setEditingSlot(null);
    }
  }

  async function handlePublish() {
    setBusy(true);
    setError(null);
    setConflictError(null);

    const res = await publishRaidRosterAction({
      guildId,
      raidId: raid.id,
      expectedRevision: revision,
    });

    if (!res.ok || !res.data) {
      handleActionFailure(res.error ?? "Could not publish roster.");
      setBusy(false);
      return;
    }

    setLocalDraft({ revision: res.data.revision, slots: draftSlots });
    setPublishOpen(false);
    setSuccessMsg(
      `Roster published (Revision #${res.data.revision}). Raiders can now see their assigned group and spec.`,
    );
    setBusy(false);
    router.refresh();
  }

  async function handleSignupSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSignupPending(true);
    setError(null);
    setSuccessMsg(null);

    const res = await upsertRaidSignupAction({
      guildId,
      raidId: raid.id,
      characterId: signupCharId,
      status: signupStatus,
      allowOffspec,
      note: signupNote || undefined,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save signup.");
      setSignupPending(false);
      return;
    }

    setSuccessMsg("Signup saved.");
    setSignupPending(false);
    router.refresh();
  }

  async function handleUpdateRaid(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setConflictError(null);

    const res = await updateRaidAction({
      guildId,
      raidId: raid.id,
      raidSize: raid.size,
      expectedRevision: revision,
      name: editName,
      description: editDesc || undefined,
      startAt: new Date(editStart).toISOString(),
      signupDeadline: new Date(editDeadline).toISOString(),
      useRoleQuotas: Boolean(raid.constraints.roleQuotas),
      tankQuota: raid.constraints.roleQuotas?.tank,
      healerQuota: raid.constraints.roleQuotas?.healer,
      dpsQuota: raid.constraints.roleQuotas?.dps,
      classConstraints: Object.entries(raid.constraints.classConstraints).map(
        ([cls, cfg]) => ({
          className: cls,
          min: cfg.min,
          max: cfg.max,
        }),
      ),
    });

    if (!res.ok) {
      handleActionFailure(res.error ?? "Could not update raid.");
      setBusy(false);
      return;
    }

    setEditRaidOpen(false);
    setSuccessMsg("Raid updated.");
    setBusy(false);
    router.refresh();
  }

  async function handleConfirmCancelRaid() {
    setBusy(true);
    setError(null);
    const res = await cancelRaidAction({
      guildId,
      raidId: raid.id,
      expectedRevision: revision,
    });
    if (!res.ok) {
      handleActionFailure(res.error ?? "Could not cancel raid.");
    } else {
      router.refresh();
    }
    setBusy(false);
    setCancelOpen(false);
  }

  const groupCount = raid.size / 5;
  const groups = Array.from({ length: groupCount }, (_, g) =>
    activeSlots.slice(g * 5, g * 5 + 5),
  );

  const stepperSteps = [
    {
      label: "Open",
      state:
        raid.status === "open"
          ? ("current" as const)
          : ("complete" as const),
    },
    {
      label: "Drafting",
      state:
        raid.status === "drafting"
          ? ("current" as const)
          : raid.status === "published"
            ? ("complete" as const)
            : ("upcoming" as const),
    },
    {
      label: "Published",
      state:
        raid.status === "published"
          ? ("complete" as const)
          : ("upcoming" as const),
    },
  ];

  const assignableCharacters = React.useMemo(() => {
    const map = new Map<
      string,
      { id: string; label: string; mainSpec: string; offSpec: string | null; className: string }
    >();
    for (const s of signups) {
      map.set(s.characterId, {
        id: s.characterId,
        label: `${s.characterName} (${s.className} · ${s.signupStatus})`,
        mainSpec: s.mainSpec,
        offSpec: s.offSpec,
        className: s.className,
      });
    }
    for (const slot of draftSlots) {
      if (slot.characterId && !map.has(slot.characterId)) {
        map.set(slot.characterId, {
          id: slot.characterId,
          label: `${slot.characterName ?? "Raider"} (${slot.className ?? ""})`,
          mainSpec: slot.mainSpec ?? "",
          offSpec: slot.offSpec,
          className: slot.className ?? "Unknown",
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [signups, draftSlots]);

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb + Header */}
      <div className="space-y-3">
        <Link
          href={`/g/${guildSlug}/raids`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#a1a1aa] transition-colors hover:text-[#f5f5f7]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to raids
        </Link>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
                {raid.name}
              </h1>
              <Badge variant="admin" className="tabular-nums">
                {catalog?.name ?? raid.raidTypeId} · {raid.size} players
              </Badge>
              <Badge variant="neutral" className="tabular-nums">
                Rev #{revision}
              </Badge>
              {raid.status === "cancelled" ? (
                <Badge variant="danger">Cancelled</Badge>
              ) : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#a1a1aa]">
              <span className="inline-flex items-center gap-1.5 text-[#f5f5f7]">
                <Calendar className="h-3.5 w-3.5 text-[#0a84ff]" />
                {formatInTz(raid.startAt, guildTimezone)} ({guildTimezone})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock3 className="h-3.5 w-3.5 text-[#6e6e76]" />
                Deadline {formatInTz(raid.signupDeadline, guildTimezone)}
              </span>
            </div>
            {raid.description ? (
              <p className="mt-2 text-xs text-[#a1a1aa]">{raid.description}</p>
            ) : null}
          </div>

          {/* Staff Controls */}
          {isStaff && raid.status !== "cancelled" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => handleAutoDraft(true)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Draft team
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => handleAutoDraft(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Redraft unlocked
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy || undoStack.length === 0}
                onClick={handleUndo}
              >
                <Undo2 className="h-3.5 w-3.5" />
                Undo
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setEditRaidOpen(true)}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy || !draftVersion}
                onClick={() => setPublishOpen(true)}
              >
                <Send className="h-3.5 w-3.5" />
                Publish
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => setCancelOpen(true)}
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancel
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Banners */}
      {loadError ? <ErrorBanner message={loadError} /> : null}

      {conflictError ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-[#ff9f0a]/40 bg-[#ff9f0a]/10 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5 text-xs text-[#ffc266]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ff9f0a]" />
            <div>
              <p className="font-semibold text-[#f5f5f7]">
                Concurrent edit detected
              </p>
              <p className="mt-0.5">{conflictError}</p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setConflictError(null);
              setLocalDraft(null);
              router.refresh();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload latest
          </Button>
        </div>
      ) : null}

      {error ? <ErrorBanner message={error} /> : null}

      {successMsg ? (
        <div className="flex items-center gap-2 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 px-4 py-3 text-xs font-medium text-[#5ee17d]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      {/* Status + Capacity + Role Summary Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Raid Lifecycle</CardTitle>
          </CardHeader>
          <CardContent className="pt-2">
            <StatusStepper steps={stepperSteps} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm">
                Roster Summary ({roleCounts.filled}/{raid.size} filled)
              </CardTitle>
              {isStaff ? (
                <div className="inline-flex rounded-full border border-white/10 bg-[#111115] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode("draft")}
                    className={`rounded-full px-3 py-1 font-medium transition-colors ${
                      viewMode === "draft"
                        ? "bg-white/12 text-[#f5f5f7]"
                        : "text-[#8e8e98] hover:text-[#f5f5f7]"
                    }`}
                  >
                    Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("published")}
                    className={`rounded-full px-3 py-1 font-medium transition-colors ${
                      viewMode === "published"
                        ? "bg-[#30d158]/20 text-[#5ee17d]"
                        : "text-[#8e8e98] hover:text-[#f5f5f7]"
                    }`}
                  >
                    Published
                    {publishedVersion ? ` #${publishedVersion.revision}` : ""}
                  </button>
                </div>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-2xl border border-white/[0.07] bg-[#111115] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-[#6e6e76]">
                  Tanks
                </p>
                <p className="mt-1 tabular-nums text-base font-bold text-[#64b5ff]">
                  {roleCounts.tank}
                  {raid.constraints.roleQuotas
                    ? `/${raid.constraints.roleQuotas.tank}`
                    : ""}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.07] bg-[#111115] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-[#6e6e76]">
                  Healers
                </p>
                <p className="mt-1 tabular-nums text-base font-bold text-[#5ee17d]">
                  {roleCounts.healer}
                  {raid.constraints.roleQuotas
                    ? `/${raid.constraints.roleQuotas.healer}`
                    : ""}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.07] bg-[#111115] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-[#6e6e76]">
                  DPS
                </p>
                <p className="mt-1 tabular-nums text-base font-bold text-[#f5f5f7]">
                  {roleCounts.dps}
                  {raid.constraints.roleQuotas
                    ? `/${raid.constraints.roleQuotas.dps}`
                    : ""}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.07] bg-[#111115] p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-[#6e6e76]">
                  Going
                </p>
                <p className="mt-1 tabular-nums text-base font-bold text-[#c7a8ff]">
                  {raid.goingCount}
                </p>
              </div>
            </div>

            {validation.warnings.length > 0 && viewMode === "draft" && isStaff ? (
              <div className="rounded-2xl border border-[#ff9f0a]/25 bg-[#ff9f0a]/[0.07] px-3.5 py-2.5 text-xs text-[#ffc266]">
                <p className="font-semibold">Requirement check:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {validation.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Main Split: Groups Grid (left) + Signup & Bench (right on xl, below on mobile) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Groups Grid */}
        <section className="space-y-4 xl:col-span-8">
          {viewMode === "published" && !publishedVersion ? (
            <Card>
              <CardContent className="py-10 text-center">
                <p className="text-sm font-semibold text-[#f5f5f7]">
                  Roster has not been published yet
                </p>
                <p className="mt-1 text-xs text-[#a1a1aa]">
                  {isStaff
                    ? "Switch to Draft mode, draft the team, and click Publish when finalized."
                    : "Sign up with your character on the right. Once officers publish the roster, your group and spec will appear here."}
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {groups.map((groupSlots, idx) => (
                <GroupTableCard
                  key={idx}
                  groupNumber={idx + 1}
                  slots={groupSlots}
                  editable={
                    isStaff &&
                    viewMode === "draft" &&
                    raid.status !== "cancelled"
                  }
                  busy={busy}
                  onEditSlot={openSlotEditor}
                  onToggleLock={handleToggleLock}
                />
              ))}
            </div>
          )}
        </section>

        {/* Right Panel: My Signup + Bench & Signups */}
        <aside className="space-y-4 xl:col-span-4">
          {/* My Signup Card */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Your Signup</CardTitle>
              <CardDescription>
                One character per Discord account per raid.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {myCharacters.length === 0 ? (
                <div className="space-y-3 text-xs text-[#a1a1aa]">
                  <p>
                    Import a WoW Forever character first to sign up for this
                    raid.
                  </p>
                  <Button asChild size="sm">
                    <Link href={`/g/${guildSlug}/characters`}>
                      Go to Characters
                    </Link>
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleSignupSubmit} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="signup-char">Character</Label>
                    <Select
                      id="signup-char"
                      value={signupCharId}
                      onChange={(e) =>
                        updateSignupDraft({ charId: e.target.value })
                      }
                      required
                      disabled={raid.status === "cancelled"}
                    >
                      {myCharacters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.surname} — {c.mainSpec}
                          {c.claimStatus !== "approved"
                            ? ` (${c.claimStatus})`
                            : ""}
                        </option>
                      ))}
                    </Select>
                    {(() => {
                      const chosen = myCharacters.find(
                        (c) => c.id === signupCharId,
                      );
                      if (!chosen) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.07] bg-[#121217] px-2.5 py-2 text-[11px] text-[#a1a1aa]">
                          <WowClassIcon className={chosen.className} size={18} />
                          <span
                            className="font-semibold"
                            style={{
                              color: getWowClassColor(chosen.className),
                            }}
                          >
                            {chosen.className}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[#d4d4dc]">
                            <WowSpecIcon
                              className={chosen.className}
                              specName={chosen.mainSpec}
                              size={14}
                            />
                            {chosen.mainSpec}
                          </span>
                          {chosen.offSpec ? (
                            <span className="inline-flex items-center gap-1">
                              <span>/</span>
                              <WowSpecIcon
                                className={chosen.className}
                                specName={chosen.offSpec}
                                size={14}
                              />
                              {chosen.offSpec}
                            </span>
                          ) : null}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="signup-status">Status</Label>
                    <Select
                      id="signup-status"
                      value={signupStatus}
                      onChange={(e) =>
                        updateSignupDraft({
                          status: e.target.value as
                            | "going"
                            | "tentative"
                            | "declined",
                        })
                      }
                      disabled={raid.status === "cancelled"}
                    >
                      <option value="going">Going</option>
                      <option value="tentative">Tentative (Reserve)</option>
                      <option value="declined">Declined</option>
                    </Select>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d4d4dc]">
                    <input
                      type="checkbox"
                      checked={allowOffspec}
                      onChange={(e) =>
                        updateSignupDraft({ allowOffspec: e.target.checked })
                      }
                      disabled={raid.status === "cancelled"}
                      className="h-4 w-4 accent-[#0a84ff]"
                    />
                    <span>I accept playing my off-spec if needed</span>
                  </label>

                  <div className="space-y-1">
                    <Label htmlFor="signup-note">Note (optional)</Label>
                    <Input
                      id="signup-note"
                      maxLength={200}
                      placeholder="e.g. 5 min late"
                      value={signupNote}
                      onChange={(e) =>
                        updateSignupDraft({ note: e.target.value })
                      }
                      disabled={raid.status === "cancelled"}
                    />
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={signupPending || raid.status === "cancelled"}
                  >
                    {signupPending ? "Saving…" : "Save signup"}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          {/* Bench & Signups Card */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">
                Bench &amp; Signups ({signups.length})
              </CardTitle>
              <CardDescription>
                Unassigned players with transparent reason.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {currentBench.length === 0 ? (
                <p className="text-xs text-[#6e6e76]">
                  No unassigned players on the bench.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {currentBench.map((entry) => (
                    <div
                      key={entry.signupId}
                      className="flex items-start justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <WowClassIcon className={entry.className} size={18} />
                          <span
                            className="truncate font-semibold"
                            style={{
                              color: getWowClassColor(entry.className),
                            }}
                          >
                            {entry.characterName}
                          </span>
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-[#8e8e98]">
                          <WowSpecIcon
                            className={entry.className}
                            specName={entry.mainSpec}
                            size={13}
                          />
                          <span>{entry.mainSpec}</span>
                          {entry.offSpec ? (
                            <>
                              <span>/</span>
                              <WowSpecIcon
                                className={entry.className}
                                specName={entry.offSpec}
                                size={13}
                              />
                              <span>
                                {entry.offSpec}
                                {entry.allowOffspec ? " ✓" : ""}
                              </span>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <Badge
                        variant={
                          entry.reason === "tentative_reserve" ||
                          entry.reason === "unverified_spec_role"
                            ? "warning"
                            : entry.reason === "declined"
                              ? "danger"
                              : "neutral"
                        }
                        className="shrink-0 text-[10px]"
                      >
                        {BENCH_REASON_LABELS[entry.reason]}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>

      {/* Slot Edit / Swap / Move App Clip Dialog */}
      <AppClipDialog
        open={Boolean(editingSlot)}
        onOpenChange={(next) => {
          if (!next) setEditingSlot(null);
        }}
        eyebrow="Manual Roster Adjustment"
        title={
          editingSlot
            ? `Group ${editingSlot.groupIndex + 1} ·`
            : "Edit"
        }
        accentWord={
          editingSlot ? `Slot ${(editingSlot.slotIndex % 5) + 1}.` : "slot."
        }
        subtitle="Assign from bench, swap with another slotted player, move groups, or lock this slot."
      >
        <form onSubmit={handleSaveSlotEdit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="slot-character">Assigned character</Label>
            <Select
              id="slot-character"
              value={slotCharId}
              onChange={(e) => {
                const chosenId = e.target.value;
                setSlotCharId(chosenId);
                const found = assignableCharacters.find(
                  (c) => c.id === chosenId,
                );
                if (found) {
                  setSlotAssignedSpec(found.mainSpec);
                  const r = resolveVerifiedSpecRole(
                    found.className,
                    found.mainSpec,
                  );
                  setSlotAssignedRole(r ?? "");
                }
              }}
            >
              <option value="">— Empty slot (move to bench) —</option>
              {assignableCharacters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>

          {slotCharId ? (
            <>
              {(() => {
                const chosen = assignableCharacters.find(
                  (c) => c.id === slotCharId,
                );
                if (!chosen) return null;
                return (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-xs">
                    <WowClassIcon className={chosen.className} size={20} />
                    <span
                      className="font-semibold"
                      style={{ color: getWowClassColor(chosen.className) }}
                    >
                      {chosen.label}
                    </span>
                    <span className="text-[#8a8a94]">·</span>
                    <span className="inline-flex items-center gap-1.5 text-[#d4d4dc]">
                      <WowSpecIcon
                        className={chosen.className}
                        specName={slotAssignedSpec || chosen.mainSpec}
                        size={15}
                      />
                      {slotAssignedSpec || chosen.mainSpec}
                    </span>
                  </div>
                );
              })()}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="slot-target-pos">Move to position</Label>
                  <Select
                    id="slot-target-pos"
                    value={String(slotTargetIdx)}
                    onChange={(e) => setSlotTargetIdx(Number(e.target.value))}
                  >
                    {Array.from({ length: raid.size }, (_, idx) => (
                      <option key={idx} value={idx}>
                        Group {Math.floor(idx / 5) + 1} · Slot {(idx % 5) + 1}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="slot-role">Assigned role</Label>
                  <Select
                    id="slot-role"
                    value={slotAssignedRole}
                    onChange={(e) => setSlotAssignedRole(e.target.value)}
                  >
                    <option value="">Unspecified / Auto</option>
                    <option value="tank">Tank</option>
                    <option value="healer">Healer</option>
                    <option value="dps">DPS</option>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="slot-spec">Assigned spec</Label>
                <Input
                  id="slot-spec"
                  maxLength={40}
                  value={slotAssignedSpec}
                  onChange={(e) => setSlotAssignedSpec(e.target.value)}
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d4d4dc]">
                <input
                  type="checkbox"
                  checked={slotLocked}
                  onChange={(e) => setSlotLocked(e.target.checked)}
                  className="h-4 w-4 accent-[#0a84ff]"
                />
                <span>Lock slot during future redrafts</span>
              </label>
            </>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditingSlot(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save slot"}
            </Button>
          </div>
        </form>
      </AppClipDialog>

      {/* Edit Raid Details Dialog */}
      <AppClipDialog
        open={editRaidOpen}
        onOpenChange={setEditRaidOpen}
        eyebrow="Edit Raid"
        title="Update raid"
        accentWord="schedule."
        subtitle="Raid size remains locked to the selected catalog raid."
      >
        <form onSubmit={handleUpdateRaid} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="edit-raid-name">Raid title</Label>
            <Input
              id="edit-raid-name"
              required
              minLength={2}
              maxLength={100}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-raid-start">Start time</Label>
              <Input
                id="edit-raid-start"
                type="datetime-local"
                required
                value={editStart}
                onChange={(e) => setEditStart(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-raid-deadline">Signup deadline</Label>
              <Input
                id="edit-raid-deadline"
                type="datetime-local"
                required
                value={editDeadline}
                onChange={(e) => setEditDeadline(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-raid-desc">Notes</Label>
            <Input
              id="edit-raid-desc"
              maxLength={500}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditRaidOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </AppClipDialog>

      {/* Publish Confirmation Dialog */}
      <AppClipDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        eyebrow="Publish Roster Snapshot"
        title="Publish"
        accentWord="roster?"
        subtitle="Publishes an immutable snapshot visible to all guild members. Subsequent Armory refreshes will not modify this published roster."
      >
        <div className="space-y-4">
          {validation.warnings.length > 0 ? (
            <div className="rounded-2xl border border-[#ff9f0a]/35 bg-[#ff9f0a]/10 p-3.5 text-xs text-[#ffc266]">
              <p className="font-semibold text-[#f5f5f7]">
                Confirm publishing with active requirement warnings:
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {validation.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-[#a1a1aa]">
              All configured raid requirements are satisfied ({roleCounts.filled}/
              {raid.size} assigned).
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPublishOpen(false)}
            >
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={handlePublish}>
              {busy ? "Publishing…" : "Confirm & publish"}
            </Button>
          </div>
        </div>
      </AppClipDialog>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        eyebrow="Cancel Raid"
        title="Cancel"
        accentWord="raid?"
        description={`Cancel "${raid.name}"? Signups, drafting, publishing, and Discord actions for this raid will be permanently locked.`}
        confirmLabel="Cancel raid"
        busy={busy}
        onConfirm={handleConfirmCancelRaid}
      />
    </div>
  );
}
