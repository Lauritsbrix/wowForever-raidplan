"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CheckSquare,
  FlaskConical,
  Square,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import { WowClassIcon } from "@/components/ui/wow-icons";
import {
  saveRaidConsumeRulesAction,
  toggleConsumeCheckAction,
} from "@/features/consumes/actions";
import {
  ConsumeTableEditor,
  editableRowsToPayload,
  rulesToEditableRows,
  type EditableConsumeRow,
} from "@/features/consumes/consume-table-editor";
import type { ConsumeTemplateRecord } from "@/features/consumes/queries";
import type { RaidSignupDetail } from "@/features/raids/queries";
import {
  computeReadinessIndicator,
  resolvePersonalConsumes,
  type ConsumeRuleInput,
  type ReadinessStatus,
} from "@/lib/consumes/engine";
import type { DraftRosterSlot } from "@/lib/draft/engine";
import {
  resolveEffectiveSpecRole,
  type RaidRole,
} from "@/lib/wow/spec-roles";

interface RaidConsumesPanelProps {
  guildId: string;
  raidId: string;
  currentUserId: string;
  isStaff: boolean;
  isPublished: boolean;
  rules: ConsumeRuleInput[];
  checksByUser: Record<string, string[]>;
  templates: ConsumeTemplateRecord[];
  activeSlots: readonly DraftRosterSlot[];
  signups: readonly RaidSignupDetail[];
}

function ReadinessBadge({
  status,
  checkedCount,
  totalCount,
}: {
  status: ReadinessStatus;
  checkedCount: number;
  totalCount: number;
}) {
  if (status === "green") {
    return (
      <Badge variant="success" className="tabular-nums">
        ● Ready ({checkedCount}/{totalCount})
      </Badge>
    );
  }
  if (status === "yellow") {
    return (
      <Badge variant="warning" className="tabular-nums">
        ● Partial ({checkedCount}/{totalCount})
      </Badge>
    );
  }
  if (status === "red") {
    return (
      <Badge variant="danger" className="tabular-nums">
        ● Unchecked (0/{totalCount})
      </Badge>
    );
  }
  return <Badge variant="neutral">● No requirements</Badge>;
}

function serializeRuleRows(rows: readonly EditableConsumeRow[]): string {
  return JSON.stringify(
    rows.map((r) => [
      r.itemName.trim(),
      r.quantity.trim(),
      r.targetClass,
      r.targetRole,
      r.note.trim(),
    ]),
  );
}

export function RaidConsumesPanel({
  guildId,
  raidId,
  currentUserId,
  isStaff,
  isPublished,
  rules,
  checksByUser,
  templates,
  activeSlots,
  signups,
}: RaidConsumesPanelProps) {
  const router = useRouter();
  const [templateSelectVal, setTemplateSelectVal] = React.useState("");
  const [editableRules, setEditableRules] = React.useState<EditableConsumeRow[]>(
    () => rulesToEditableRows(rules),
  );
  const [savedSig, setSavedSig] = React.useState<string>(() =>
    serializeRuleRows(rulesToEditableRows(rules)),
  );
  const isDirty = React.useMemo(
    () => serializeRuleRows(editableRules) !== savedSig,
    [editableRules, savedSig],
  );
  const knownItemNames = React.useMemo(() => {
    const set = new Set<string>();
    for (const r of rules) if (r.itemName.trim()) set.add(r.itemName.trim());
    for (const t of templates) {
      for (const it of t.items) if (it.itemName.trim()) set.add(it.itemName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rules, templates]);
  const serverCheckedKeys = React.useMemo(
    () => checksByUser[currentUserId] ?? [],
    [checksByUser, currentUserId],
  );
  const serverCheckedSig = React.useMemo(
    () => [...serverCheckedKeys].sort().join("|"),
    [serverCheckedKeys],
  );
  const [optimisticChecks, setOptimisticChecks] = React.useState<{
    sig: string;
    overrides: Record<string, boolean>;
  }>({ sig: serverCheckedSig, overrides: {} });
  const localChecked = React.useMemo(() => {
    const next = new Set(serverCheckedKeys);
    if (optimisticChecks.sig === serverCheckedSig) {
      for (const [key, value] of Object.entries(optimisticChecks.overrides)) {
        if (value) next.add(key);
        else next.delete(key);
      }
    }
    return next;
  }, [serverCheckedKeys, serverCheckedSig, optimisticChecks]);
  const [saving, setSaving] = React.useState(false);
  const [togglingKey, setTogglingKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState(false);

  // Determine current user's effective target (published slot first, then preliminary signup per 6a-B)
  const mySlot = activeSlots.find((s) => s.userId === currentUserId);
  const mySignup = signups.find(
    (s) => s.userId === currentUserId && s.signupStatus !== "declined",
  );
  const myClassName = mySlot?.className ?? mySignup?.className ?? null;
  const mySpec = mySlot?.assignedSpec ?? mySignup?.mainSpec ?? null;
  const myRole: RaidRole | null =
    mySlot?.assignedRole ??
    resolveEffectiveSpecRole({
      confirmedRole: mySignup?.confirmedMainRole,
      className: myClassName,
      specName: mySpec,
    });

  const myConsumes = React.useMemo(
    () =>
      resolvePersonalConsumes(rules, {
        className: myClassName,
        assignedRole: myRole,
      }),
    [rules, myClassName, myRole],
  );
  const myReadiness = computeReadinessIndicator(myConsumes, localChecked);

  // Build Officer preview & readiness rows (all rostered players + non-declined signups)
  const previewTargets = React.useMemo(() => {
    const map = new Map<
      string,
      {
        userId: string;
        characterName: string;
        className: string;
        assignedRole: RaidRole | null;
        source: "roster" | "signup";
      }
    >();

    for (const s of activeSlots) {
      if (!s.userId || !s.characterId || !s.className) continue;
      map.set(s.userId, {
        userId: s.userId,
        characterName: s.characterName ?? "Raider",
        className: s.className,
        assignedRole:
          s.assignedRole ??
          resolveEffectiveSpecRole({
            className: s.className,
            specName: s.assignedSpec ?? s.mainSpec,
          }),
        source: "roster",
      });
    }

    for (const su of signups) {
      if (su.signupStatus === "declined" || map.has(su.userId)) continue;
      map.set(su.userId, {
        userId: su.userId,
        characterName: su.characterName,
        className: su.className,
        assignedRole: resolveEffectiveSpecRole({
          confirmedRole: su.confirmedMainRole,
          className: su.className,
          specName: su.mainSpec,
        }),
        source: "signup",
      });
    }

    return Array.from(map.values()).sort((a, b) =>
      a.characterName.localeCompare(b.characterName),
    );
  }, [activeSlots, signups]);

  const draftRulesForPreview: ConsumeRuleInput[] = React.useMemo(
    () =>
      editableRules
        .filter((r) => r.itemName.trim().length > 0)
        .map((r) => ({
          itemName: r.itemName.trim(),
          quantity: Math.max(1, Number(r.quantity) || 1),
          targetClass: r.targetClass.trim() || null,
          targetRole: (r.targetRole || null) as RaidRole | null,
          note: r.note.trim() || null,
        })),
    [editableRules],
  );

  async function handleToggleCheck(itemKey: string) {
    const nextChecked = !localChecked.has(itemKey);
    setTogglingKey(itemKey);
    setError(null);

    setOptimisticChecks((prev) => ({
      sig: serverCheckedSig,
      overrides: {
        ...(prev.sig === serverCheckedSig ? prev.overrides : {}),
        [itemKey]: nextChecked,
      },
    }));

    const res = await toggleConsumeCheckAction({
      guildId,
      raidId,
      itemKey,
      checked: nextChecked,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not update checklist.");
      setOptimisticChecks((prev) => {
        if (prev.sig !== serverCheckedSig) return prev;
        const rest = { ...prev.overrides };
        delete rest[itemKey];
        return { sig: serverCheckedSig, overrides: rest };
      });
    } else {
      router.refresh();
    }
    setTogglingKey(null);
  }

  async function handleSaveRules() {
    setSaving(true);
    setError(null);
    setSavedNotice(false);

    const payload = editableRowsToPayload(editableRules);
    const res = await saveRaidConsumeRulesAction({
      guildId,
      raidId,
      rules: payload,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save consume rules.");
    } else {
      setSavedSig(serializeRuleRows(editableRules));
      setSavedNotice(true);
      router.refresh();
    }
    setSaving(false);
  }

  function handleApplyTemplate(templateId: string) {
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setEditableRules(rulesToEditableRows(tpl.items));
    setTemplateSelectVal("");
    setSavedNotice(false);
  }

  return (
    <div className="space-y-4">
      {error ? <ErrorBanner message={error} /> : null}

      {/* Personal Raider Checklist */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#30d158]" />
            <div>
              <CardTitle className="text-sm">Your Personal Consumes</CardTitle>
              <CardDescription>
                Synced with Discord <span className="font-mono">/consumes</span>{" "}
                (always private).
              </CardDescription>
            </div>
          </div>
          <ReadinessBadge
            status={myReadiness.status}
            checkedCount={myReadiness.checkedCount}
            totalCount={myReadiness.totalCount}
          />
        </CardHeader>

        <CardContent>
          {!myClassName ? (
            <p className="text-xs text-[#6e6e76]">
              Sign up for this raid to see your personal consume checklist.
            </p>
          ) : !myRole ? (
            <p className="text-xs text-[#a1a1aa]">
              No consume checklist is shown until your raid role is known.
            </p>
          ) : myConsumes.length === 0 ? (
            <p className="text-xs text-[#6e6e76]">
              No applicable consume requirements for {myClassName} ({myRole.toUpperCase()}).
            </p>
          ) : (
            <div className="space-y-1">
              <p className="mb-2 text-[11px] text-[#6e6e76]">
                Matching {myClassName} · {myRole.toUpperCase()} (
                {isPublished && mySlot ? "Published role" : "Preliminary from signup"})
              </p>
              <div className="divide-y divide-white/[0.06]">
                {myConsumes.map((item) => {
                  const checked = localChecked.has(item.itemKey);
                  return (
                    <button
                      key={item.itemKey}
                      type="button"
                      disabled={togglingKey === item.itemKey}
                      onClick={() => handleToggleCheck(item.itemKey)}
                      className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:bg-white/[0.02]"
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        {checked ? (
                          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#30d158]" />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#6e6e76]" />
                        )}
                        <div className="min-w-0">
                          <p
                            className={`text-xs font-semibold ${
                              checked
                                ? "text-[#8e8e98] line-through"
                                : "text-[#f5f5f7]"
                            }`}
                          >
                            {item.quantity}× {item.itemName}
                          </p>
                          {item.notes.length > 0 ? (
                            <p className="mt-0.5 text-[11px] text-[#6e6e76]">
                              {item.notes.join(" · ")}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <span className="shrink-0 tabular-nums text-[11px] text-[#6e6e76]">
                        {checked ? "Done" : "Pending"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Officer Rules Editor & Readiness Preview */}
      {isStaff ? (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">
                  Officer Consume Rules &amp; Readiness
                </CardTitle>
                <CardDescription>
                  Overlapping items deduplicate to the highest quantity. Edits
                  preserve existing checks; new items start unchecked.
                </CardDescription>
              </div>
              {templates.length > 0 ? (
                <Select
                  aria-label="Load consume template"
                  value={templateSelectVal}
                  onChange={(e) => handleApplyTemplate(e.target.value)}
                  className="h-8 w-48 text-xs"
                >
                  <option value="" disabled>
                    Load guild template…
                  </option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {savedNotice ? (
              <div
                role="status"
                className="rounded-xl border border-[#30d158]/30 bg-[#30d158]/10 px-3 py-2 text-xs text-[#7ef29a]"
              >
                Consume rules saved. Existing player checklists were preserved.
              </div>
            ) : null}

            <ConsumeTableEditor
              rows={editableRules}
              onChange={(next) => {
                setEditableRules(next);
                setSavedNotice(false);
              }}
              knownItemNames={knownItemNames}
              dirty={isDirty}
              saving={saving}
              saveLabel="Save raid rules"
              onSave={handleSaveRules}
              onDiscard={() => {
                const reset = rulesToEditableRows(rules);
                setEditableRules(reset);
                setSavedSig(serializeRuleRows(reset));
                setSavedNotice(false);
              }}
              datalistId={`raid-consumes-list-${raidId}`}
            />

            {/* Officer Readiness & Preview Table (Informational only) */}
            <div className="border-t border-white/[0.08] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6e76]">
                Raider Readiness Preview (Informational Only)
              </p>
              {previewTargets.length === 0 ? (
                <p className="mt-2 text-xs text-[#6e6e76]">
                  No signed-up or rostered players yet.
                </p>
              ) : (
                <div className="mt-2 divide-y divide-white/[0.06]">
                  {previewTargets.map((target) => {
                    const applicable = resolvePersonalConsumes(
                      draftRulesForPreview,
                      {
                        className: target.className,
                        assignedRole: target.assignedRole,
                      },
                    );
                    const userChecks = new Set(
                      checksByUser[target.userId] ?? [],
                    );
                    const readiness = computeReadinessIndicator(
                      applicable,
                      userChecks,
                    );

                    return (
                      <div
                        key={target.userId}
                        className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <WowClassIcon
                              className={target.className}
                              size={16}
                            />
                            <p className="truncate text-xs font-semibold text-[#f5f5f7]">
                              {target.characterName}{" "}
                              <span className="font-normal text-[#8e8e98]">
                                ({target.className} ·{" "}
                                {target.assignedRole
                                  ? target.assignedRole.toUpperCase()
                                  : "Role unknown"}
                                )
                              </span>
                            </p>
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-[#6e6e76]">
                            {applicable.length > 0
                              ? applicable
                                  .map((i) => `${i.quantity}× ${i.itemName}`)
                                  .join(" · ")
                              : "No applicable consumes"}
                          </p>
                        </div>
                        <ReadinessBadge
                          status={readiness.status}
                          checkedCount={readiness.checkedCount}
                          totalCount={readiness.totalCount}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
