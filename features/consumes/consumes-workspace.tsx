"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Copy,
  FlaskConical,
  Plus,
  Send,
  Square,
  Trash2,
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
import {
  createConsumeTemplateAction,
  deleteConsumeTemplateAction,
  saveRaidConsumeRulesAction,
  toggleConsumeCheckAction,
  updateConsumeTemplateAction,
} from "@/features/consumes/actions";
import {
  ConsumeTableEditor,
  createBlankConsumeRow,
  editableRowsToPayload,
  rulesToEditableRows,
  type EditableConsumeRow,
} from "@/features/consumes/consume-table-editor";
import type {
  ConsumeTemplateRecord,
  PersonalRaidConsumesSummary,
} from "@/features/consumes/queries";
import { computeReadinessIndicator } from "@/lib/consumes/engine";
import { getWowClassColor } from "@/lib/wow/class-colors";
import { getRaidCatalogEntry } from "@/lib/wow/raid-catalog";

interface ConsumesWorkspaceProps {
  guildId: string;
  guildSlug: string;
  guildTimezone: string;
  isStaff: boolean;
  upcomingRaids: PersonalRaidConsumesSummary[];
  templates: ConsumeTemplateRecord[];
  knownItemNames: string[];
  loadError: string | null;
}

function formatInTz(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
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

function describeTemplateTargets(tpl: ConsumeTemplateRecord): string {
  const classes = new Set<string>();
  const roles = new Set<string>();
  let globalCount = 0;
  for (const item of tpl.items) {
    if (!item.targetClass && !item.targetRole) {
      globalCount += 1;
    } else {
      if (item.targetClass) classes.add(item.targetClass);
      if (item.targetRole) roles.add(item.targetRole.toUpperCase());
    }
  }
  const parts: string[] = [];
  if (globalCount > 0) parts.push("All");
  if (roles.size > 0) parts.push(Array.from(roles).join("/"));
  if (classes.size > 0) {
    const arr = Array.from(classes);
    parts.push(arr.length <= 3 ? arr.join(", ") : `${arr.length} classes`);
  }
  return parts.length > 0 ? parts.join(" · ") : "All raiders";
}

function serializeRows(name: string, rows: readonly EditableConsumeRow[]): string {
  return JSON.stringify({
    name: name.trim(),
    rows: rows.map((r) => [
      r.itemName.trim(),
      r.quantity.trim(),
      r.targetClass,
      r.targetRole,
      r.note.trim(),
    ]),
  });
}

export function ConsumesWorkspace({
  guildId,
  guildSlug,
  guildTimezone,
  isStaff,
  upcomingRaids,
  templates,
  knownItemNames,
  loadError,
}: ConsumesWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<"personal" | "officer">(
    "personal",
  );

  // Personal consumes state (optimistic checks per raidId, zero scroll jumps)
  const [selectedRaidId, setSelectedRaidId] = React.useState<string>(
    upcomingRaids[0]?.raidId ?? "",
  );
  const [optimisticByRaid, setOptimisticByRaid] = React.useState<
    Record<string, Record<string, boolean>>
  >({});
  const [togglingKey, setTogglingKey] = React.useState<string | null>(null);

  // Officer template editor state
  const [editingTemplateId, setEditingTemplateId] = React.useState<
    string | "new" | null
  >(() => templates[0]?.id ?? (isStaff ? "new" : null));
  const [editorName, setEditorName] = React.useState<string>(
    () => templates[0]?.name ?? "",
  );
  const [editorRows, setEditorRows] = React.useState<EditableConsumeRow[]>(() =>
    templates[0]
      ? rulesToEditableRows(templates[0].items)
      : [createBlankConsumeRow()],
  );
  const [savedSignature, setSavedSignature] = React.useState<string>(() =>
    serializeRows(
      templates[0]?.name ?? "",
      templates[0]
        ? rulesToEditableRows(templates[0].items)
        : [createBlankConsumeRow()],
    ),
  );
  const [saving, setSaving] = React.useState(false);
  const [deletingTemplate, setDeletingTemplate] =
    React.useState<ConsumeTemplateRecord | null>(null);
  const [applyingTemplate, setApplyingTemplate] =
    React.useState<ConsumeTemplateRecord | null>(null);
  const [applyTargetRaidId, setApplyTargetRaidId] = React.useState<string>(
    upcomingRaids[0]?.raidId ?? "",
  );
  const [pendingSwitchAction, setPendingSwitchAction] = React.useState<
    (() => void) | null
  >(null);
  const [error, setError] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  const isDirty = React.useMemo(
    () => serializeRows(editorName, editorRows) !== savedSignature,
    [editorName, editorRows, savedSignature],
  );

  const selectedRaid =
    upcomingRaids.find((r) => r.raidId === selectedRaidId) ??
    upcomingRaids[0] ??
    null;

  function getEffectiveCheckedSet(raid: PersonalRaidConsumesSummary): Set<string> {
    const next = new Set(raid.checkedKeys);
    const overrides = optimisticByRaid[raid.raidId];
    if (overrides) {
      for (const [k, v] of Object.entries(overrides)) {
        if (v) next.add(k);
        else next.delete(k);
      }
    }
    return next;
  }

  async function handleTogglePersonalItem(
    raid: PersonalRaidConsumesSummary,
    itemKey: string,
  ) {
    const currentSet = getEffectiveCheckedSet(raid);
    const nextChecked = !currentSet.has(itemKey);
    const keyToken = `${raid.raidId}:${itemKey}`;
    setTogglingKey(keyToken);
    setError(null);

    setOptimisticByRaid((prev) => ({
      ...prev,
      [raid.raidId]: {
        ...(prev[raid.raidId] ?? {}),
        [itemKey]: nextChecked,
      },
    }));

    const res = await toggleConsumeCheckAction({
      guildId,
      raidId: raid.raidId,
      itemKey,
      checked: nextChecked,
    });

    if (!res.ok) {
      // Revert optimistic toggle
      setOptimisticByRaid((prev) => ({
        ...prev,
        [raid.raidId]: {
          ...(prev[raid.raidId] ?? {}),
          [itemKey]: !nextChecked,
        },
      }));
      setError(res.error ?? "Could not update checklist item.");
    } else {
      router.refresh();
    }
    setTogglingKey(null);
  }

  function runWithUnsavedGuard(action: () => void) {
    if (isDirty) {
      setPendingSwitchAction(() => action);
      return;
    }
    action();
  }

  function loadTemplateIntoEditor(tpl: ConsumeTemplateRecord) {
    const rows =
      tpl.items.length > 0
        ? rulesToEditableRows(tpl.items)
        : [createBlankConsumeRow()];
    setEditingTemplateId(tpl.id);
    setEditorName(tpl.name);
    setEditorRows(rows);
    setSavedSignature(serializeRows(tpl.name, rows));
    setError(null);
    setSuccessMsg(null);
  }

  function startNewTemplate() {
    const rows = [createBlankConsumeRow()];
    setEditingTemplateId("new");
    setEditorName("");
    setEditorRows(rows);
    setSavedSignature(serializeRows("", rows));
    setError(null);
    setSuccessMsg(null);
  }

  function startDuplicateTemplate(tpl: ConsumeTemplateRecord) {
    const rows =
      tpl.items.length > 0
        ? rulesToEditableRows(tpl.items)
        : [createBlankConsumeRow()];
    const copyName = `${tpl.name} (Copy)`.slice(0, 80);
    setEditingTemplateId("new");
    setEditorName(copyName);
    setEditorRows(rows);
    // Mark dirty immediately so user can review & save
    setSavedSignature("");
    setError(null);
    setSuccessMsg(`Duplicated "${tpl.name}". Review and save as a new template.`);
  }

  function handleDiscardEdits() {
    if (editingTemplateId && editingTemplateId !== "new") {
      const existing = templates.find((t) => t.id === editingTemplateId);
      if (existing) {
        loadTemplateIntoEditor(existing);
        return;
      }
    }
    startNewTemplate();
  }

  async function handleSaveTemplate() {
    const trimmedName = editorName.trim();
    if (trimmedName.length < 2) {
      setError("Template name must be at least 2 characters.");
      return;
    }
    const items = editableRowsToPayload(editorRows);
    if (items.length === 0) {
      setError("Add at least one consume item with a name before saving.");
      return;
    }

    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    if (editingTemplateId && editingTemplateId !== "new") {
      const res = await updateConsumeTemplateAction({
        guildId,
        templateId: editingTemplateId,
        name: trimmedName,
        items,
      });
      if (!res.ok) {
        setError(res.error ?? "Could not update template.");
        setSaving(false);
        return;
      }
      setSavedSignature(serializeRows(trimmedName, editorRows));
      setSuccessMsg(`Saved "${trimmedName}" (${items.length} items).`);
    } else {
      const res = await createConsumeTemplateAction({
        guildId,
        name: trimmedName,
        items,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Could not create template.");
        setSaving(false);
        return;
      }
      setEditingTemplateId(res.data.id);
      setSavedSignature(serializeRows(trimmedName, editorRows));
      setSuccessMsg(`Created template "${trimmedName}" (${items.length} items).`);
    }

    setSaving(false);
    router.refresh();
  }

  async function handleConfirmDeleteTemplate() {
    if (!deletingTemplate) return;
    setSaving(true);
    setError(null);
    const res = await deleteConsumeTemplateAction(guildId, deletingTemplate.id);
    if (!res.ok) {
      setError(res.error ?? "Could not delete template.");
    } else {
      if (editingTemplateId === deletingTemplate.id) {
        const remaining = templates.filter((t) => t.id !== deletingTemplate.id);
        if (remaining[0]) {
          loadTemplateIntoEditor(remaining[0]);
        } else {
          startNewTemplate();
        }
      }
      setSuccessMsg(`Deleted template "${deletingTemplate.name}".`);
      router.refresh();
    }
    setSaving(false);
    setDeletingTemplate(null);
  }

  async function handleConfirmApplyTemplateToRaid() {
    if (!applyingTemplate || !applyTargetRaidId) return;
    setSaving(true);
    setError(null);

    const res = await saveRaidConsumeRulesAction({
      guildId,
      raidId: applyTargetRaidId,
      rules: applyingTemplate.items.map((it) => ({
        itemName: it.itemName,
        quantity: it.quantity,
        targetClass: it.targetClass ?? undefined,
        targetRole: (it.targetRole ?? "") as "" | "tank" | "healer" | "dps",
        note: it.note ?? undefined,
      })),
    });

    if (!res.ok) {
      setError(res.error ?? "Could not apply template to raid.");
    } else {
      const targetRaid = upcomingRaids.find((r) => r.raidId === applyTargetRaidId);
      setSuccessMsg(
        `Applied "${applyingTemplate.name}" to ${targetRaid?.raidName ?? "raid"}. Existing player checklist progress is preserved.`,
      );
      setApplyingTemplate(null);
      router.refresh();
    }
    setSaving(false);
  }

  return (
    <div className="space-y-5">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#30d158]">
            Consumes Workspace
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
            Raid Consumes
          </h1>
          <p className="mt-1 text-xs text-[#a1a1aa]">
            Personal checklists stay privately synced with Discord{" "}
            <span className="font-mono text-[#f5f5f7]">/consumes</span>.
          </p>
        </div>

        {isStaff ? (
          <div
            role="tablist"
            aria-label="Consumes workspace mode"
            className="inline-flex self-start rounded-full border border-white/10 bg-[#141419] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "personal"}
              onClick={() => setActiveTab("personal")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === "personal"
                  ? "bg-white/12 text-[#f5f5f7]"
                  : "text-[#8a8a94] hover:text-[#f5f5f7]"
              }`}
            >
              My Consumes
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "officer"}
              onClick={() => setActiveTab("officer")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === "officer"
                  ? "bg-[#0a84ff] text-white"
                  : "text-[#8a8a94] hover:text-[#f5f5f7]"
              }`}
            >
              Officer Templates ({templates.length})
            </button>
          </div>
        ) : null}
      </div>

      {loadError ? <ErrorBanner message={loadError} /> : null}
      {error ? <ErrorBanner message={error} /> : null}
      {successMsg ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 px-4 py-2.5 text-xs text-[#7ef29a]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#30d158]" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 1: PERSONAL CONSUMES                                            */}
      {/* =================================================================== */}
      {activeTab === "personal" ? (
        upcomingRaids.length === 0 ? (
          <EmptyStateCard
            icon={<FlaskConical className="h-5 w-5" />}
            title="No upcoming raids scheduled"
            description="Once an officer schedules a raid and configures consumes, your personal checklist appears here and in Discord /consumes."
            action={
              <Button asChild size="sm">
                <Link href={`/g/${guildSlug}/raids`}>View Raids</Link>
              </Button>
            }
          />
        ) : (
          <div className="space-y-4">
            {/* Compact Upcoming Raid Selector Pills */}
            <div className="flex flex-wrap gap-2">
              {upcomingRaids.map((raid) => {
                const effSet = getEffectiveCheckedSet(raid);
                const effReadiness = computeReadinessIndicator(raid.items, effSet);
                const active = selectedRaid?.raidId === raid.raidId;
                return (
                  <button
                    key={raid.raidId}
                    type="button"
                    onClick={() => setSelectedRaidId(raid.raidId)}
                    className={`flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-left text-xs transition-colors ${
                      active
                        ? "border-[#0a84ff]/60 bg-[#0a84ff]/12 text-[#f5f5f7]"
                        : "border-white/[0.08] bg-[#141419] text-[#a1a1aa] hover:border-white/15 hover:text-[#f5f5f7]"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{raid.raidName}</p>
                      <p className="text-[10px] text-[#8a8a94]">
                        {formatInTz(raid.startAt, guildTimezone)}
                      </p>
                    </div>
                    <Badge
                      variant={
                        effReadiness.status === "green"
                          ? "success"
                          : effReadiness.status === "yellow"
                            ? "warning"
                            : effReadiness.status === "red"
                              ? "danger"
                              : "neutral"
                      }
                      className="tabular-nums"
                    >
                      {effReadiness.totalCount > 0
                        ? `${effReadiness.checkedCount}/${effReadiness.totalCount}`
                        : "—"}
                    </Badge>
                  </button>
                );
              })}
            </div>

            {selectedRaid ? (() => {
              const checkedSet = getEffectiveCheckedSet(selectedRaid);
              const readiness = computeReadinessIndicator(
                selectedRaid.items,
                checkedSet,
              );
              const missingCount = Math.max(
                0,
                readiness.totalCount - readiness.checkedCount,
              );
              const catalog = getRaidCatalogEntry(selectedRaid.raidTypeId);

              return (
                <Card>
                  <CardHeader>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>{selectedRaid.raidName}</CardTitle>
                        <Badge variant="admin" className="tabular-nums">
                          {catalog?.name ?? selectedRaid.raidTypeId} ·{" "}
                          {selectedRaid.raidSize}p
                        </Badge>
                      </div>
                      <CardDescription className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-[#0a84ff]" />
                          {formatInTz(selectedRaid.startAt, guildTimezone)}
                        </span>
                        {selectedRaid.characterName && selectedRaid.className ? (
                          <span className="inline-flex items-center gap-1.5">
                            <WowClassIcon
                              className={selectedRaid.className}
                              size={15}
                            />
                            <strong
                              style={{
                                color: getWowClassColor(selectedRaid.className),
                              }}
                            >
                              {selectedRaid.characterName}
                            </strong>
                            {selectedRaid.assignedSpec ? (
                              <span className="inline-flex items-center gap-1 text-[#d4d4dc]">
                                <WowSpecIcon
                                  className={selectedRaid.className}
                                  specName={selectedRaid.assignedSpec}
                                  size={13}
                                />
                                {selectedRaid.assignedSpec}
                              </span>
                            ) : null}
                            {selectedRaid.assignedRole ? (
                              <Badge variant="neutral">
                                {selectedRaid.assignedRole.toUpperCase()} ·{" "}
                                {selectedRaid.source === "roster"
                                  ? "Assigned"
                                  : "Preliminary"}
                              </Badge>
                            ) : null}
                          </span>
                        ) : null}
                      </CardDescription>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          readiness.status === "green"
                            ? "success"
                            : readiness.status === "yellow"
                              ? "warning"
                              : readiness.status === "red"
                                ? "danger"
                                : "neutral"
                        }
                        className="tabular-nums"
                      >
                        {readiness.totalCount > 0
                          ? `${readiness.checkedCount} ready · ${missingCount} missing`
                          : "No requirements"}
                      </Badge>
                      <Button asChild size="sm" variant="secondary">
                        <Link href={`/g/${guildSlug}/raids/${selectedRaid.raidId}`}>
                          Open Raid
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </CardHeader>

                  <CardContent>
                    {!selectedRaid.characterName ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-4 text-xs text-[#a1a1aa]">
                        Sign up for{" "}
                        <strong className="text-[#f5f5f7]">
                          {selectedRaid.raidName}
                        </strong>{" "}
                        with an approved character to see your class and role
                        consume requirements.
                      </div>
                    ) : !selectedRaid.assignedRole ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-4 text-xs text-[#a1a1aa]">
                        Your consume list will appear as soon as your raid role
                        is confirmed on your character or assigned on the roster.
                      </div>
                    ) : selectedRaid.items.length === 0 ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-4 text-xs text-[#a1a1aa]">
                        No consume requirements currently apply to{" "}
                        {selectedRaid.className} (
                        {selectedRaid.assignedRole.toUpperCase()}) for this raid.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {selectedRaid.items.map((item) => {
                          const checked = checkedSet.has(item.itemKey);
                          const isBusy =
                            togglingKey ===
                            `${selectedRaid.raidId}:${item.itemKey}`;
                          return (
                            <button
                              key={item.itemKey}
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleTogglePersonalItem(
                                  selectedRaid,
                                  item.itemKey,
                                )
                              }
                              className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                                checked
                                  ? "border-[#30d158]/35 bg-[#30d158]/[0.08]"
                                  : "border-white/[0.08] bg-[#111115] hover:border-white/18"
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                {checked ? (
                                  <CheckSquare className="h-4 w-4 shrink-0 text-[#30d158]" />
                                ) : (
                                  <Square className="h-4 w-4 shrink-0 text-[#8a8a94]" />
                                )}
                                <div className="min-w-0">
                                  <p
                                    className={`truncate text-xs font-semibold ${
                                      checked
                                        ? "text-[#7ef29a] line-through"
                                        : "text-[#f5f5f7]"
                                    }`}
                                  >
                                    {item.itemName}
                                  </p>
                                  {item.notes.length > 0 ? (
                                    <p className="truncate text-[11px] text-[#8a8a94]">
                                      {item.notes.join(" · ")}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                              <Badge
                                variant={checked ? "success" : "neutral"}
                                className="shrink-0 tabular-nums"
                              >
                                {item.quantity}×
                              </Badge>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })() : null}
          </div>
        )
      ) : null}

      {/* =================================================================== */}
      {/* TAB 2: OFFICER CONSUME ADMINISTRATION                               */}
      {/* =================================================================== */}
      {isStaff && activeTab === "officer" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Template Overview Sidebar */}
          <Card className="lg:col-span-4">
            <CardHeader>
              <div>
                <CardTitle>Templates</CardTitle>
                <CardDescription>
                  Reusable presets per guild
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => runWithUnsavedGuard(startNewTemplate)}
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {templates.length === 0 ? (
                <p className="text-xs text-[#8a8a94]">
                  No templates yet. Create your first reusable consume list on
                  the right.
                </p>
              ) : (
                templates.map((tpl) => {
                  const isSelected = editingTemplateId === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      className={`rounded-2xl border p-3 transition-colors ${
                        isSelected
                          ? "border-[#0a84ff]/50 bg-[#0a84ff]/[0.08]"
                          : "border-white/[0.08] bg-[#121216] hover:border-white/15"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          runWithUnsavedGuard(() => loadTemplateIntoEditor(tpl))
                        }
                        className="w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                            {tpl.name}
                          </p>
                          <Badge variant="neutral" className="tabular-nums">
                            {tpl.items.length}
                          </Badge>
                        </div>
                        <p className="mt-1 truncate text-[11px] text-[#8a8a94]">
                          Targets: {describeTemplateTargets(tpl)}
                        </p>
                      </button>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={upcomingRaids.length === 0}
                          onClick={() => {
                            setApplyingTemplate(tpl);
                            setApplyTargetRaidId(
                              upcomingRaids[0]?.raidId ?? "",
                            );
                          }}
                        >
                          <Send className="h-3 w-3" />
                          Apply to raid
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            runWithUnsavedGuard(() =>
                              startDuplicateTemplate(tpl),
                            )
                          }
                        >
                          <Copy className="h-3 w-3" />
                          Duplicate
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeletingTemplate(tpl)}
                        >
                          <Trash2 className="h-3 w-3 text-[#ff6961]" />
                          Delete
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {/* Compact Inline Consume-List Editor */}
          <Card className="lg:col-span-8">
            <CardHeader>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>
                    {editingTemplateId === "new"
                      ? "New Consume Template"
                      : "Edit Consume Template"}
                  </CardTitle>
                  {editingTemplateId !== "new" ? (
                    <Badge variant="neutral">In-place save</Badge>
                  ) : null}
                </div>
                <div className="max-w-md space-y-1">
                  <Label htmlFor="consume-editor-name">Template name</Label>
                  <Input
                    id="consume-editor-name"
                    minLength={2}
                    maxLength={80}
                    placeholder="e.g. Onyxia 40 Progression Pack"
                    value={editorName}
                    onChange={(e) => setEditorName(e.target.value)}
                  />
                </div>
              </div>
            </CardHeader>

            <CardContent>
              <ConsumeTableEditor
                rows={editorRows}
                onChange={setEditorRows}
                knownItemNames={knownItemNames}
                dirty={isDirty}
                saving={saving}
                saveLabel={
                  editingTemplateId === "new"
                    ? "Create template"
                    : "Save template"
                }
                onSave={handleSaveTemplate}
                onDiscard={handleDiscardEdits}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Apply Template to Raid Preview Modal */}
      <AppClipDialog
        open={Boolean(applyingTemplate)}
        onOpenChange={(next) => {
          if (!next) setApplyingTemplate(null);
        }}
        eyebrow="Apply Template"
        title="Apply consumes"
        accentWord="to raid."
        subtitle="Preview the items below. Applying replaces the raid's rules while preserving existing player checklist progress."
      >
        {applyingTemplate ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="apply-tpl-raid">Target upcoming raid</Label>
              <Select
                id="apply-tpl-raid"
                value={applyTargetRaidId}
                onChange={(e) => setApplyTargetRaidId(e.target.value)}
              >
                {upcomingRaids.map((r) => (
                  <option key={r.raidId} value={r.raidId}>
                    {r.raidName} ({formatInTz(r.startAt, guildTimezone)}) —{" "}
                    {r.ruleCount} current rules
                  </option>
                ))}
              </Select>
            </div>

            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#111115] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a94]">
                {applyingTemplate.name} ({applyingTemplate.items.length} rules)
              </p>
              {applyingTemplate.items.map((item, idx) => (
                <div
                  key={`${item.itemName}-${idx}`}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="truncate text-[#f5f5f7]">
                    <strong className="tabular-nums text-[#30d158]">
                      {item.quantity}×
                    </strong>{" "}
                    {item.itemName}
                  </span>
                  <span className="shrink-0 text-[11px] text-[#8a8a94]">
                    {item.targetClass || "All classes"} ·{" "}
                    {item.targetRole ? item.targetRole.toUpperCase() : "All roles"}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setApplyingTemplate(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={saving || !applyTargetRaidId}
                onClick={handleConfirmApplyTemplateToRaid}
              >
                {saving ? "Applying…" : "Apply to raid"}
              </Button>
            </div>
          </div>
        ) : null}
      </AppClipDialog>

      {/* Delete Template Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(deletingTemplate)}
        onOpenChange={(next) => {
          if (!next) setDeletingTemplate(null);
        }}
        eyebrow="Consume Templates"
        title="Delete"
        accentWord="template?"
        description={
          deletingTemplate
            ? `Delete consume template "${deletingTemplate.name}"? Existing raids that already copied its rules will keep their rules.`
            : ""
        }
        confirmLabel="Delete template"
        busy={saving}
        onConfirm={handleConfirmDeleteTemplate}
      />

      {/* Discard Unsaved Changes Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(pendingSwitchAction)}
        onOpenChange={(next) => {
          if (!next) setPendingSwitchAction(null);
        }}
        eyebrow="Unsaved Changes"
        title="Discard"
        accentWord="edits?"
        description="You have unsaved edits in the consume template editor. Discard them and continue?"
        confirmLabel="Discard edits"
        onConfirm={() => {
          const fn = pendingSwitchAction;
          setPendingSwitchAction(null);
          fn?.();
        }}
      />
    </div>
  );
}
