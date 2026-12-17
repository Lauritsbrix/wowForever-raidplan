"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock3,
  FlaskConical,
  GripVertical,
  Hand,
  LayoutGrid,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Undo2,
  X,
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
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import {
  cancelRaidAction,
  publishRaidRosterAction,
  runAutoDraftAction,
  saveDraftRosterAction,
  updateRaidAction,
  upsertRaidSignupAction,
} from "@/features/raids/actions";
import { GroupBlueprintModal } from "@/features/raids/group-blueprint-modal";
import {
  GroupTableCard,
  type DragPayload,
} from "@/features/raids/group-table-card";
import type { RaidWorkspaceData } from "@/features/raids/queries";
import { canDraftAndPublish, type GuildRole } from "@/lib/auth/permissions";
import {
  draftRaidRoster,
  moveBenchPlayerToSlot,
  moveOrSwapRosterSlots,
  moveSlotToBench,
  validateRosterConstraints,
  type BenchEntry,
  type BenchReason,
  type DraftRosterSlot,
  type ManualPlacementConflict,
  type RaidGroupBlueprint,
} from "@/lib/draft/engine";
import { getWowClassColor } from "@/lib/wow/class-colors";
import { getRaidCatalogEntry } from "@/lib/wow/raid-catalog";
import {
  resolveEffectiveSpecRole,
  resolveVerifiedSpecRole,
  type RaidRole,
} from "@/lib/wow/spec-roles";

export interface ConsumeReadinessOverview {
  readyCount: number;
  partialCount: number;
  uncheckedCount: number;
  ruleCount: number;
}

interface RaidWorkspaceProps {
  guildId: string;
  guildSlug: string;
  guildTimezone: string;
  currentUserId: string;
  currentUserRole: GuildRole;
  workspace: RaidWorkspaceData;
  consumeOverview?: ConsumeReadinessOverview | null;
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

const ROLE_LABELS: Record<RaidRole, string> = {
  tank: "Tank",
  healer: "Heal",
  dps: "DPS",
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

function formatShortTimestamp(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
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
    placementSource: "auto",
  }));
}

export function RaidWorkspace({
  guildId,
  guildSlug,
  guildTimezone,
  currentUserId,
  currentUserRole,
  workspace,
  consumeOverview = null,
}: RaidWorkspaceProps) {
  const router = useRouter();
  const isStaff = canDraftAndPublish(currentUserRole);
  const {
    raid,
    signups,
    myCharacters,
    draftVersion,
    publishedVersion,
    loadError,
  } = workspace;
  const catalog = getRaidCatalogEntry(raid.raidTypeId);

  const [viewMode, setViewMode] = React.useState<"draft" | "published">(
    isStaff ? "draft" : "published",
  );
  const [localDraft, setLocalDraft] = React.useState<{
    revision: number;
    slots: DraftRosterSlot[];
  } | null>(null);
  const [blueprint, setBlueprint] = React.useState<RaidGroupBlueprint | null>(
    workspace.groupBlueprint,
  );
  const [undoStack, setUndoStack] = React.useState<DraftRosterSlot[][]>([]);
  const [pickedSource, setPickedSource] = React.useState<DragPayload | null>(
    null,
  );
  const [benchDragOver, setBenchDragOver] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [conflictError, setConflictError] = React.useState<string | null>(null);
  const [manualConflicts, setManualConflicts] = React.useState<
    ManualPlacementConflict[]
  >([]);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  // Modals
  const [redraftModalOpen, setRedraftModalOpen] = React.useState(false);
  const [blueprintModalOpen, setBlueprintModalOpen] = React.useState(false);
  const [publishOpen, setPublishOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [editRaidOpen, setEditRaidOpen] = React.useState(false);

  // Slot edit/swap modal state (keyboard-accessible alternative — no lock checkbox)
  const [editingSlot, setEditingSlot] = React.useState<DraftRosterSlot | null>(
    null,
  );
  const [slotCharId, setSlotCharId] = React.useState("");
  const [slotTargetIdx, setSlotTargetIdx] = React.useState(0);
  const [slotAssignedSpec, setSlotAssignedSpec] = React.useState("");
  const [slotAssignedRole, setSlotAssignedRole] = React.useState<string>("");

  // Edit raid dialog state
  const [editName, setEditName] = React.useState(raid.name);
  const [editDesc, setEditDesc] = React.useState(raid.description ?? "");
  const [editStart, setEditStart] = React.useState(() =>
    toLocalDatetimeInput(raid.startAt),
  );
  const [editDeadline, setEditDeadline] = React.useState(() =>
    toLocalDatetimeInput(raid.signupDeadline),
  );

  // Escape cancels Pick & Place selection cleanly
  React.useEffect(() => {
    if (!pickedSource) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickedSource(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pickedSource]);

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

  const editable =
    isStaff && viewMode === "draft" && raid.status !== "cancelled";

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
  const [signupPending, setSignupPending] = React.useState(false);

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
        prev.sig === serverSignupSig
          ? prev
          : { sig: serverSignupSig, ...serverSignupDefaults };
      return { ...base, ...patch };
    });
  }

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
    let manualCount = 0;
    for (const s of activeSlots) {
      if (!s.characterId) continue;
      filled += 1;
      if (s.placementSource === "manual") manualCount += 1;
      if (s.assignedRole === "tank") tank += 1;
      else if (s.assignedRole === "healer") healer += 1;
      else if (s.assignedRole === "dps") dps += 1;
    }
    return { tank, healer, dps, filled, manualCount };
  }, [activeSlots]);

  const missingRoles = React.useMemo(() => {
    if (!raid.constraints.roleQuotas) return [];
    const list: { role: RaidRole; missing: number }[] = [];
    for (const r of ["tank", "healer", "dps"] as const) {
      const diff = raid.constraints.roleQuotas[r] - roleCounts[r];
      if (diff > 0) list.push({ role: r, missing: diff });
    }
    return list;
  }, [raid.constraints.roleQuotas, roleCounts]);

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
    notice?: string,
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
      locked: false,
      placementSource: s.placementSource ?? "auto",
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
    setPickedSource(null);
    if (notice) setSuccessMsg(notice);
    setBusy(false);
    router.refresh();
    return true;
  }

  async function handleRedraft(mode: "preserve_manual" | "rebuild_all") {
    setRedraftModalOpen(false);
    setBusy(true);
    setError(null);
    setConflictError(null);
    setManualConflicts([]);
    setSuccessMsg(null);
    const snapshotBefore = draftSlots.map((s) => ({ ...s }));

    const res = await runAutoDraftAction({
      guildId,
      raidId: raid.id,
      expectedRevision: revision,
      mode,
    });

    if (!res.ok || !res.data) {
      handleActionFailure(res.error ?? "Drafting failed.");
      setBusy(false);
      return;
    }

    setUndoStack((prev) => [...prev.slice(-14), snapshotBefore]);
    setLocalDraft({ revision: res.data.revision, slots: res.data.slots });
    setManualConflicts(res.data.manualPlacementConflicts ?? []);
    setViewMode("draft");
    setPickedSource(null);
    setSuccessMsg(
      mode === "preserve_manual"
        ? "Redrafted remaining slots while preserving valid manual placements."
        : "Rebuilt complete draft deterministically.",
    );
    setBusy(false);
    router.refresh();
  }

  async function handleUndo() {
    const previous = undoStack[undoStack.length - 1];
    if (!previous) return;
    const ok = await persistSlots(previous, null, "Reverted to previous draft state.");
    if (ok) {
      setUndoStack((prev) => prev.slice(0, -1));
    }
  }

  async function applyMoveOrDropToSlot(
    payload: DragPayload,
    targetSlotIndex: number,
  ) {
    if (!editable || busy) return;
    const before = draftSlots.map((s) => ({ ...s }));

    if (payload.kind === "slot" && payload.slotIndex !== undefined) {
      if (payload.slotIndex === targetSlotIndex) {
        setPickedSource(null);
        return;
      }
      const next = moveOrSwapRosterSlots(
        draftSlots,
        payload.slotIndex,
        targetSlotIndex,
      );
      await persistSlots(next, before);
      return;
    }

    if (payload.kind === "bench" && payload.characterId) {
      const signup = signups.find((s) => s.characterId === payload.characterId);
      if (!signup) return;
      const role = resolveEffectiveSpecRole({
        confirmedRole: signup.confirmedMainRole,
        className: signup.className,
        specName: signup.mainSpec,
      });
      const next = moveBenchPlayerToSlot(
        draftSlots,
        signup,
        targetSlotIndex,
        signup.mainSpec,
        role,
      );
      await persistSlots(next, before);
    }
  }

  async function applyMoveSlotToBench(slotIndex: number) {
    if (!editable || busy) return;
    const slot = draftSlots[slotIndex];
    if (!slot?.characterId) {
      setPickedSource(null);
      return;
    }
    const before = draftSlots.map((s) => ({ ...s }));
    const next = moveSlotToBench(draftSlots, slotIndex);
    await persistSlots(next, before, `${slot.characterName ?? "Player"} moved to bench.`);
  }

  function handlePickSlot(slot: DraftRosterSlot) {
    if (!slot.characterId) return;
    if (
      pickedSource?.kind === "slot" &&
      pickedSource.slotIndex === slot.slotIndex
    ) {
      setPickedSource(null);
      return;
    }
    setPickedSource({
      kind: "slot",
      slotIndex: slot.slotIndex,
      characterId: slot.characterId,
      characterName: slot.characterName ?? "Player",
    });
  }

  function handlePickBench(entry: BenchEntry) {
    if (
      pickedSource?.kind === "bench" &&
      pickedSource.characterId === entry.characterId
    ) {
      setPickedSource(null);
      return;
    }
    setPickedSource({
      kind: "bench",
      characterId: entry.characterId,
      characterName: entry.characterName,
    });
  }

  function handleBenchDragStart(
    event: React.DragEvent<HTMLDivElement>,
    entry: BenchEntry,
  ) {
    if (!editable || busy) {
      event.preventDefault();
      return;
    }
    const payload: DragPayload = {
      kind: "bench",
      characterId: entry.characterId,
      characterName: entry.characterName,
    };
    event.dataTransfer.setData("application/json", JSON.stringify(payload));
    event.dataTransfer.effectAllowed = "move";
  }

  function handleBenchZoneDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setBenchDragOver(false);
    if (!editable || busy) return;
    const raw = event.dataTransfer.getData("application/json");
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as DragPayload;
      if (payload.kind === "slot" && payload.slotIndex !== undefined) {
        void applyMoveSlotToBench(payload.slotIndex);
      }
    } catch {
      // Ignore malformed drop
    }
  }

  function openSlotEditor(slot: DraftRosterSlot) {
    setEditingSlot(slot);
    setSlotCharId(slot.characterId ?? "");
    setSlotTargetIdx(slot.slotIndex);
    setSlotAssignedSpec(slot.assignedSpec ?? slot.mainSpec ?? "");
    setSlotAssignedRole(slot.assignedRole ?? "");
  }

  async function handleSaveSlotEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingSlot) return;

    const before = draftSlots.map((s) => ({ ...s }));
    let next = draftSlots.map((s) => ({ ...s }));
    const srcIdx = editingSlot.slotIndex;
    const dstIdx = slotTargetIdx;

    if (!slotCharId) {
      next = moveSlotToBench(next, srcIdx);
    } else {
      const existingSlotIdx = next.findIndex(
        (s) => s.characterId === slotCharId,
      );
      const signup = signups.find((s) => s.characterId === slotCharId);
      const sourceEntry = existingSlotIdx >= 0 ? next[existingSlotIdx]! : null;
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

      if (existingSlotIdx >= 0 && existingSlotIdx !== dstIdx) {
        next = moveOrSwapRosterSlots(next, existingSlotIdx, dstIdx);
        next[dstIdx] = {
          ...next[dstIdx]!,
          assignedSpec,
          assignedRole,
          usedOffspec: assignedSpec.toLowerCase() !== mainSpec.toLowerCase(),
          locked: false,
          placementSource: "manual",
        };
      } else if (existingSlotIdx === dstIdx) {
        next[dstIdx] = {
          ...next[dstIdx]!,
          assignedSpec,
          assignedRole,
          usedOffspec: assignedSpec.toLowerCase() !== mainSpec.toLowerCase(),
          locked: false,
          placementSource: "manual",
        };
      } else {
        // Placing from bench into dstIdx (if dstIdx != srcIdx and srcIdx had someone else, leave srcIdx intact)
        next = moveBenchPlayerToSlot(
          next,
          {
            characterId: slotCharId,
            userId: userId ?? "",
            characterName: charName,
            className,
            mainSpec,
            offSpec,
          },
          dstIdx,
          assignedSpec,
          assignedRole,
        );
      }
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

  const assignableCharacters = React.useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        label: string;
        mainSpec: string;
        offSpec: string | null;
        className: string;
      }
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
    <div className="space-y-4">
      {/* Compact Header & Back Navigation */}
      <div className="space-y-2">
        <Link
          href={`/g/${guildSlug}/raids`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#a1a1aa] transition-colors hover:text-[#f5f5f7]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to raids
        </Link>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
                {raid.name}
              </h1>
              <Badge variant="admin" className="tabular-nums">
                {catalog?.name ?? raid.raidTypeId} · {raid.size}p ({groupCount} groups)
              </Badge>
              <Badge
                variant={
                  raid.status === "published"
                    ? "success"
                    : raid.status === "cancelled"
                      ? "danger"
                      : "neutral"
                }
              >
                {raid.status === "published"
                  ? `Published #${publishedVersion?.revision ?? raid.publishedRevision ?? revision}`
                  : raid.status === "cancelled"
                    ? "Cancelled"
                    : raid.status === "drafting"
                      ? `Drafting · Rev #${revision}`
                      : `Open · Rev #${revision}`}
              </Badge>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#a1a1aa]">
              <span className="inline-flex items-center gap-1.5 text-[#f5f5f7]">
                <Calendar className="h-3.5 w-3.5 text-[#0a84ff]" />
                {formatInTz(raid.startAt, guildTimezone)} ({guildTimezone})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock3 className="h-3.5 w-3.5 text-[#8a8a94]" />
                Signup deadline {formatInTz(raid.signupDeadline, guildTimezone)}
              </span>
            </div>
            {raid.description ? (
              <p className="mt-1.5 text-xs text-[#a1a1aa]">{raid.description}</p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Compact Raid Overview Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
            Roster
          </p>
          <p className="mt-0.5 tabular-nums text-base font-bold text-[#f5f5f7]">
            {roleCounts.filled}/{raid.size}
          </p>
          <p className="text-[10px] text-[#8a8a94]">
            {groupCount} groups · 5/grp
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
            Signups
          </p>
          <p className="mt-0.5 tabular-nums text-base font-bold text-[#c7a8ff]">
            {raid.goingCount}{" "}
            <span className="text-xs font-normal text-[#8a8a94]">going</span>
          </p>
          <p className="text-[10px] text-[#8a8a94]">
            {signups.length} total · {raid.tentativeCount} tentative
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
            Composition
          </p>
          <p className="mt-0.5 flex items-center gap-2 tabular-nums text-xs font-bold">
            <span className="text-[#64b5ff]">
              T {roleCounts.tank}
              {raid.constraints.roleQuotas ? `/${raid.constraints.roleQuotas.tank}` : ""}
            </span>
            <span className="text-[#5ee17d]">
              H {roleCounts.healer}
              {raid.constraints.roleQuotas ? `/${raid.constraints.roleQuotas.healer}` : ""}
            </span>
            <span className="text-[#f5f5f7]">
              D {roleCounts.dps}
              {raid.constraints.roleQuotas ? `/${raid.constraints.roleQuotas.dps}` : ""}
            </span>
          </p>
          <p className="mt-0.5 text-[10px] text-[#8a8a94]">
            {missingRoles.length === 0
              ? "Quotas satisfied"
              : `Missing ${missingRoles.map((m) => `${m.missing} ${ROLE_LABELS[m.role]}`).join(", ")}`}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
            Bench
          </p>
          <p className="mt-0.5 tabular-nums text-base font-bold text-[#f5f5f7]">
            {currentBench.length}
          </p>
          <p className="text-[10px] text-[#8a8a94]">
            {currentBench.filter((b) => b.signupStatus === "going").length} going reserve
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
            Consumes
          </p>
          {consumeOverview && consumeOverview.ruleCount > 0 ? (
            <>
              <p className="mt-0.5 flex items-center gap-1 tabular-nums text-base font-bold text-[#30d158]">
                <FlaskConical className="h-3.5 w-3.5" />
                {consumeOverview.readyCount}
                <span className="text-xs font-normal text-[#8a8a94]">ready</span>
              </p>
              <p className="text-[10px] text-[#8a8a94]">
                {consumeOverview.partialCount} partial · {consumeOverview.uncheckedCount} open
              </p>
            </>
          ) : (
            <>
              <p className="mt-0.5 text-sm font-semibold text-[#8a8a94]">None</p>
              <p className="text-[10px] text-[#6e6e76]">No rules configured</p>
            </>
          )}
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
            Visibility
          </p>
          <p className="mt-0.5 text-sm font-bold text-[#f5f5f7]">
            {publishedVersion ? `Live #${publishedVersion.revision}` : "Draft only"}
          </p>
          <p className="text-[10px] text-[#8a8a94]">
            {publishedVersion ? "Visible to raiders" : "Staff only"}
          </p>
        </div>
      </div>

      {/* Sticky Officer Action Bar (remains accessible while scrolling 8 groups on 40p raids) */}
      {isStaff && raid.status !== "cancelled" ? (
        <div className="sticky top-[57px] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#121216]/95 px-3 py-2.5 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.85)] backdrop-blur-xl lg:top-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (roleCounts.filled === 0) {
                  void handleRedraft("rebuild_all");
                } else {
                  setRedraftModalOpen(true);
                }
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {roleCounts.filled === 0 ? "Auto-Draft" : "Redraft"}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => setBlueprintModalOpen(true)}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Blueprint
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
              size="sm"
              disabled={busy || !draftVersion}
              onClick={() => setPublishOpen(true)}
            >
              <Send className="h-3.5 w-3.5" />
              Publish
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-full border border-white/10 bg-[#0d0d11] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("draft")}
                className={`rounded-full px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "draft"
                    ? "bg-white/12 text-[#f5f5f7]"
                    : "text-[#8e8e98] hover:text-[#f5f5f7]"
                }`}
              >
                Draft
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode("published");
                  setPickedSource(null);
                }}
                className={`rounded-full px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "published"
                    ? "bg-[#30d158]/20 text-[#5ee17d]"
                    : "text-[#8e8e98] hover:text-[#f5f5f7]"
                }`}
              >
                Published{publishedVersion ? ` #${publishedVersion.revision}` : ""}
              </button>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setEditRaidOpen(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setCancelOpen(true)}
              className="text-[#ff6961] hover:text-[#ff6961]"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {/* Pick & Place Active Selection Bar (Touch & Keyboard friendly across 8 groups & bench) */}
      {pickedSource && editable ? (
        <div
          role="status"
          className="sticky top-[116px] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#9d6bff]/60 bg-[#1b1528]/95 px-3.5 py-2.5 text-xs text-[#f5f5f7] shadow-lg backdrop-blur-xl lg:top-[64px]"
        >
          <div className="flex items-center gap-2">
            <Hand className="h-4 w-4 shrink-0 text-[#c7a8ff]" />
            <span>
              Moving <strong>{pickedSource.characterName}</strong> — tap{" "}
              <strong className="text-[#7cc4ff]">Place / Swap</strong> on any
              slot
              {pickedSource.kind === "slot"
                ? ", or move them to the Bench."
                : "."}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {pickedSource.kind === "slot" &&
            pickedSource.slotIndex !== undefined ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void applyMoveSlotToBench(pickedSource.slotIndex!)
                }
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                Move to Bench
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPickedSource(null)}
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {/* Status & Alert Banners */}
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
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 px-4 py-2.5 text-xs font-medium text-[#7ef29a]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      {manualConflicts.length > 0 ? (
        <div
          role="status"
          className="rounded-2xl border border-[#ff9f0a]/30 bg-[#ff9f0a]/[0.08] px-4 py-3 text-xs text-[#ffc266]"
        >
          <p className="font-semibold text-[#f5f5f7]">
            Manual placement conflicts during redraft ({manualConflicts.length})
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {manualConflicts.map((c) => (
              <li key={`${c.slotIndex}-${c.characterId}`}>
                <strong>{c.characterName}</strong> (Group{" "}
                {Math.floor(c.slotIndex / 5) + 1} · Slot {(c.slotIndex % 5) + 1}
                ): {c.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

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

      {/* Compact Horizontal Player Signup Strip */}
      <Card>
        <CardHeader className="pb-2">
          <div className="min-w-0">
            <CardTitle className="text-sm">Your Signup</CardTitle>
            <CardDescription>
              One approved character per Discord account · Confirmed role &amp;
              spec locked to this signup when saved.
            </CardDescription>
          </div>
          {myExistingSignup ? (
            <Badge
              variant={
                myExistingSignup.signupStatus === "going"
                  ? "success"
                  : myExistingSignup.signupStatus === "tentative"
                    ? "warning"
                    : "danger"
              }
            >
              {myExistingSignup.signupStatus}
            </Badge>
          ) : (
            <Badge variant="neutral">Not signed up</Badge>
          )}
        </CardHeader>
        <CardContent>
          {myCharacters.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#a1a1aa]">
              <p>
                Claim and obtain approval for your WoW Forever character first
                to sign up for this raid.
              </p>
              <Button asChild size="sm">
                <Link href={`/g/${guildSlug}/characters`}>
                  Go to Characters
                </Link>
              </Button>
            </div>
          ) : (
            <form
              onSubmit={handleSignupSubmit}
              className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
            >
              <div className="space-y-1 md:col-span-3">
                <Label htmlFor="signup-char">Character</Label>
                <Select
                  id="signup-char"
                  value={signupCharId}
                  onChange={(e) => updateSignupDraft({ charId: e.target.value })}
                  required
                  disabled={raid.status === "cancelled"}
                >
                  {myCharacters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.surname} — {c.mainSpec}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1 md:col-span-2">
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
                  <option value="tentative">Tentative</option>
                  <option value="declined">Declined</option>
                </Select>
              </div>

              <div className="space-y-1 md:col-span-3">
                <Label htmlFor="signup-note">Note (optional)</Label>
                <Input
                  id="signup-note"
                  maxLength={200}
                  placeholder="e.g. 5 min late"
                  value={signupNote}
                  onChange={(e) => updateSignupDraft({ note: e.target.value })}
                  disabled={raid.status === "cancelled"}
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs text-[#d4d4dc] md:col-span-2">
                <input
                  type="checkbox"
                  checked={allowOffspec}
                  onChange={(e) =>
                    updateSignupDraft({ allowOffspec: e.target.checked })
                  }
                  disabled={raid.status === "cancelled"}
                  className="h-4 w-4 accent-[#0a84ff]"
                />
                <span>Accept off-spec</span>
              </label>

              <div className="md:col-span-2">
                <Button
                  type="submit"
                  className="w-full"
                  disabled={signupPending || raid.status === "cancelled"}
                >
                  {signupPending ? "Saving…" : "Save signup"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* =================================================================== */}
      {/* INTEGRATED VISUAL RAID BUILDER — GROUPS GRID (2 / 4 / 8 × 5 SLOTS)  */}
      {/* =================================================================== */}
      <section aria-label="Raid groups" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#f5f5f7]">
              Raid Groups ({roleCounts.filled}/{raid.size})
            </h2>
            {editable ? (
              <p className="text-[11px] text-[#8a8a94]">
                Drag players to move or auto-swap slots, tap the hand icon for
                Pick &amp; Place, or use the edit icon for keyboard moves.
              </p>
            ) : null}
          </div>
          {blueprint && blueprint.groups.some((g) => g.label || g.slots.some((s) => s.role || s.className)) ? (
            <Badge variant="neutral">Blueprint active</Badge>
          ) : null}
        </div>

        {viewMode === "published" && !publishedVersion ? (
          <Card>
            <CardContent className="py-10 text-center">
              <p className="text-sm font-semibold text-[#f5f5f7]">
                Roster has not been published yet
              </p>
              <p className="mt-1 text-xs text-[#a1a1aa]">
                {isStaff
                  ? "Switch to Draft mode, draft and arrange the groups, and click Publish when finalized."
                  : "Sign up with your character above. Once officers publish the roster, your group and spec will appear here."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {groups.map((groupSlots, idx) => {
              const bpGroup = blueprint?.groups.find(
                (g) => g.groupIndex === idx,
              );
              return (
                <GroupTableCard
                  key={idx}
                  groupNumber={idx + 1}
                  groupLabel={bpGroup?.label}
                  blueprintSlots={bpGroup?.slots}
                  slots={groupSlots}
                  editable={editable}
                  busy={busy}
                  pickedSource={pickedSource}
                  onPickSlot={handlePickSlot}
                  onPlaceIntoSlot={(targetIdx) => {
                    if (pickedSource) {
                      void applyMoveOrDropToSlot(pickedSource, targetIdx);
                    }
                  }}
                  onDropOnSlot={(payload, targetIdx) =>
                    void applyMoveOrDropToSlot(payload, targetIdx)
                  }
                  onEditSlot={openSlotEditor}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* =================================================================== */}
      {/* BENCH BELOW ALL RAID GROUPS (Dropzone + Touch Pick + Full Metadata) */}
      {/* =================================================================== */}
      <section aria-label="Raid bench">
        <div
          onDragOver={(e) => {
            if (!editable || busy) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!benchDragOver) setBenchDragOver(true);
          }}
          onDragLeave={() => setBenchDragOver(false)}
          onDrop={handleBenchZoneDrop}
          className={`rounded-3xl transition-all ${
            benchDragOver ? "ring-2 ring-[#0a84ff] bg-[#0a84ff]/10" : ""
          }`}
        >
          <Card>
            <CardHeader className="pb-2">
              <div className="min-w-0">
                <CardTitle className="text-sm">
                  Bench ({currentBench.length})
                </CardTitle>
                <CardDescription>
                  {editable
                    ? "Drag a benched player onto any group slot to assign or replace, or drag a rostered player here to bench them."
                    : "Unassigned players with signup status, confirmed roles, and transparent bench reason."}
                </CardDescription>
              </div>
              {editable &&
              pickedSource?.kind === "slot" &&
              pickedSource.slotIndex !== undefined ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void applyMoveSlotToBench(pickedSource.slotIndex!)
                  }
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                  Move {pickedSource.characterName} here
                </Button>
              ) : null}
            </CardHeader>

            <CardContent>
              {currentBench.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-white/10 bg-[#101014] px-4 py-6 text-center text-xs text-[#8a8a94]">
                  No unassigned players on the bench.
                  {editable
                    ? " Drop a rostered player here to move them to the bench."
                    : ""}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {currentBench.map((entry) => {
                    const isPicked =
                      pickedSource?.kind === "bench" &&
                      pickedSource.characterId === entry.characterId;
                    const canDragBench =
                      editable && !busy && entry.signupStatus !== "declined";
                    return (
                      <div
                        key={entry.signupId}
                        draggable={canDragBench}
                        onDragStart={(e) => handleBenchDragStart(e, entry)}
                        className={`flex items-start justify-between gap-2 rounded-2xl border p-3 text-xs transition-all ${
                          isPicked
                            ? "border-[#9d6bff] bg-[#9d6bff]/15 ring-1 ring-[#9d6bff]"
                            : "border-white/[0.08] bg-[#131318] hover:border-white/15"
                        } ${canDragBench ? "cursor-grab active:cursor-grabbing" : ""}`}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          {canDragBench ? (
                            <GripVertical
                              aria-hidden="true"
                              className="mt-0.5 hidden h-3.5 w-3.5 shrink-0 text-[#6e6e76] sm:block"
                            />
                          ) : null}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <WowClassIcon
                                className={entry.className}
                                size={18}
                              />
                              <span
                                className="truncate font-semibold"
                                style={{
                                  color: getWowClassColor(entry.className),
                                }}
                              >
                                {entry.characterName}
                              </span>
                              <Badge
                                variant={
                                  entry.signupStatus === "going"
                                    ? "success"
                                    : entry.signupStatus === "tentative"
                                      ? "warning"
                                      : "danger"
                                }
                                className="px-1.5 py-0 text-[9px]"
                              >
                                {entry.signupStatus}
                              </Badge>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#d4d4dc]">
                              <span className="inline-flex items-center gap-1">
                                <WowSpecIcon
                                  className={entry.className}
                                  specName={entry.mainSpec}
                                  size={13}
                                />
                                {entry.mainSpec}
                              </span>
                              {entry.mainRole ? (
                                <Badge
                                  variant="neutral"
                                  className="px-1.5 py-0 text-[9px]"
                                >
                                  {ROLE_LABELS[entry.mainRole]}
                                </Badge>
                              ) : null}
                              {entry.offSpec && entry.allowOffspec ? (
                                <span className="inline-flex items-center gap-1 text-[#ffc266]">
                                  <span>/</span>
                                  <WowSpecIcon
                                    className={entry.className}
                                    specName={entry.offSpec}
                                    size={13}
                                  />
                                  <span>
                                    {entry.offSpec}
                                    {entry.offRole
                                      ? ` (${ROLE_LABELS[entry.offRole]})`
                                      : ""}{" "}
                                    ✓
                                  </span>
                                </span>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#8a8a94]">
                              <span>
                                Signed{" "}
                                {formatShortTimestamp(
                                  entry.signedAt,
                                  guildTimezone,
                                )}
                              </span>
                              <span>·</span>
                              <span className="text-[#a1a1aa]">
                                {BENCH_REASON_LABELS[entry.reason]}
                              </span>
                            </div>
                          </div>
                        </div>

                        {canDragBench ? (
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={
                              isPicked
                                ? `Cancel moving ${entry.characterName}`
                                : `Pick ${entry.characterName} to place into a group`
                            }
                            title={
                              isPicked
                                ? "Cancel selection"
                                : "Pick to place or replace in any group"
                            }
                            onClick={() => handlePickBench(entry)}
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                              isPicked
                                ? "border-[#9d6bff] bg-[#9d6bff]/25 text-[#d9c4ff]"
                                : "border-white/10 bg-white/[0.04] text-[#a1a1aa] hover:border-[#0a84ff]/50 hover:text-[#f5f5f7]"
                            }`}
                          >
                            <Hand className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 3-OPTION REDRAFT MODAL (Phase 6C)                                   */}
      {/* =================================================================== */}
      <AppClipDialog
        open={redraftModalOpen}
        onOpenChange={setRedraftModalOpen}
        eyebrow="Deterministic Redraft"
        title="How should we"
        accentWord="redraft?"
        subtitle="Choose whether to preserve your manual placements for this redraft or rebuild the entire draft from scratch."
      >
        <div className="space-y-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRedraft("preserve_manual")}
            className="w-full rounded-2xl border border-[#0a84ff]/40 bg-[#0a84ff]/10 p-3.5 text-left transition-colors hover:bg-[#0a84ff]/18 disabled:opacity-50"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#f5f5f7]">
                1. Preserve Manual Placements
              </span>
              <Badge variant="admin" className="tabular-nums">
                {roleCounts.manualCount} manual
              </Badge>
            </div>
            <p className="mt-1 text-xs text-[#a1a1aa]">
              Keeps valid manually moved players in their current slots for this
              redraft, reports any conflicts (e.g. declined players), and fills
              remaining slots deterministically.
            </p>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRedraft("rebuild_all")}
            className="w-full rounded-2xl border border-white/10 bg-[#141419] p-3.5 text-left transition-colors hover:border-white/20 disabled:opacity-50"
          >
            <div className="flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-[#c7a8ff]" />
              <span className="text-sm font-semibold text-[#f5f5f7]">
                2. Rebuild Entire Draft
              </span>
            </div>
            <p className="mt-1 text-xs text-[#a1a1aa]">
              Clears previous manual placements and generates a fresh
              deterministic roster using raid requirements and your saved group
              blueprint.
            </p>
          </button>

          <div className="flex justify-end border-t border-white/[0.08] pt-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRedraftModalOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      </AppClipDialog>

      {/* Saved Per-Raid-Type Group Blueprint Modal (OD-1 A) */}
      <GroupBlueprintModal
        open={blueprintModalOpen}
        onOpenChange={setBlueprintModalOpen}
        guildId={guildId}
        raidTypeId={raid.raidTypeId}
        raidTypeName={catalog?.name ?? raid.raidTypeId}
        raidSize={raid.size}
        initialBlueprint={blueprint}
        onSaved={(nextBp) => {
          setBlueprint(nextBp);
          setSuccessMsg(
            `Saved group blueprint for ${catalog?.name ?? raid.raidTypeId}. Auto-draft will apply it as a soft placement preference.`,
          );
          router.refresh();
        }}
      />

      {/* Keyboard-Accessible Slot Move / Swap / Spec Edit Dialog (no individual lock) */}
      <AppClipDialog
        open={Boolean(editingSlot)}
        onOpenChange={(next) => {
          if (!next) setEditingSlot(null);
        }}
        eyebrow="Manual Roster Adjustment"
        title={
          editingSlot ? `Group ${editingSlot.groupIndex + 1} ·` : "Edit"
        }
        accentWord={
          editingSlot ? `Slot ${(editingSlot.slotIndex % 5) + 1}.` : "slot."
        }
        subtitle="Assign from bench, swap with another slotted player, move across groups, or move back to bench."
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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="slot-target-pos">Move / Swap to position</Label>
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
              All configured raid requirements are satisfied ({roleCounts.filled}
              /{raid.size} assigned).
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
