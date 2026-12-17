"use client";

import * as React from "react";
import { RotateCcw } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import { saveRaidGroupBlueprintAction } from "@/features/raids/actions";
import type {
  GroupBlueprintConfig,
  RaidGroupBlueprint,
} from "@/lib/draft/engine";
import { FOREVER_CLASSES } from "@/lib/wow/forever-catalog";
import type { RaidSize, RaidTypeId } from "@/lib/wow/raid-catalog";
import type { RaidRole } from "@/lib/wow/spec-roles";

interface GroupBlueprintModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  guildId: string;
  raidTypeId: RaidTypeId;
  raidTypeName: string;
  raidSize: RaidSize;
  initialBlueprint: RaidGroupBlueprint | null;
  onSaved: (blueprint: RaidGroupBlueprint) => void;
}

function buildInitialGroups(
  groupCount: number,
  initial: RaidGroupBlueprint | null,
): GroupBlueprintConfig[] {
  return Array.from({ length: groupCount }, (_, g) => {
    const existing = initial?.groups.find((item) => item.groupIndex === g);
    return {
      groupIndex: g,
      label: existing?.label ?? "",
      slots: Array.from({ length: 5 }, (_, s) => ({
        role: existing?.slots[s]?.role ?? null,
        className: existing?.slots[s]?.className ?? null,
      })),
    };
  });
}

export function GroupBlueprintModal({
  open,
  onOpenChange,
  guildId,
  raidTypeId,
  raidTypeName,
  raidSize,
  initialBlueprint,
  onSaved,
}: GroupBlueprintModalProps) {
  const groupCount = raidSize / 5;
  const blueprintKey = React.useMemo(
    () => `${raidTypeId}:${JSON.stringify(initialBlueprint?.groups ?? [])}`,
    [raidTypeId, initialBlueprint],
  );
  const [draftState, setDraftState] = React.useState<{
    key: string;
    groups: GroupBlueprintConfig[];
  }>(() => ({
    key: blueprintKey,
    groups: buildInitialGroups(groupCount, initialBlueprint),
  }));
  const groups =
    draftState.key === blueprintKey
      ? draftState.groups
      : buildInitialGroups(groupCount, initialBlueprint);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  function setGroups(
    updater: (prev: GroupBlueprintConfig[]) => GroupBlueprintConfig[],
  ) {
    setDraftState((prev) => {
      const base =
        prev.key === blueprintKey
          ? prev.groups
          : buildInitialGroups(groupCount, initialBlueprint);
      return { key: blueprintKey, groups: updater(base) };
    });
  }

  function updateLabel(groupIndex: number, label: string) {
    setGroups((prev) =>
      prev.map((g) => (g.groupIndex === groupIndex ? { ...g, label } : g)),
    );
  }

  function updateSlot(
    groupIndex: number,
    slotIndex: number,
    patch: { role?: RaidRole | null; className?: string | null },
  ) {
    setGroups((prev) =>
      prev.map((g) => {
        if (g.groupIndex !== groupIndex) return g;
        return {
          ...g,
          slots: g.slots.map((s, idx) =>
            idx === slotIndex ? { ...s, ...patch } : s,
          ),
        };
      }),
    );
  }

  function handleReset() {
    setGroups(() => buildInitialGroups(groupCount, null));
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);

    const sanitized: GroupBlueprintConfig[] = groups.map((g) => ({
      groupIndex: g.groupIndex,
      label: g.label?.trim() || null,
      slots: g.slots.map((s) => ({
        role: s.role ?? null,
        className: s.className?.trim() || null,
      })),
    }));

    const res = await saveRaidGroupBlueprintAction({
      guildId,
      raidTypeId,
      groups: sanitized,
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save group blueprint.");
      setSaving(false);
      return;
    }

    onSaved({ raidTypeId, groups: sanitized });
    setSaving(false);
    onOpenChange(false);
  }

  return (
    <AppClipDialog
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Saved Group Blueprint (Soft Preference)"
      title={raidTypeName}
      accentWord="blueprint."
      subtitle="Auto-draft places already-selected players into matching group slots when possible. Blueprints never override who is drafted or force off-spec."
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
          {groups.map((grp) => (
            <div
              key={grp.groupIndex}
              className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#121216] p-3"
            >
              <div className="flex items-center gap-2">
                <Label
                  htmlFor={`bp-label-${grp.groupIndex}`}
                  className="shrink-0 text-xs font-semibold text-[#f5f5f7]"
                >
                  Group {grp.groupIndex + 1}
                </Label>
                <Input
                  id={`bp-label-${grp.groupIndex}`}
                  className="h-8 text-xs"
                  maxLength={40}
                  placeholder="Optional label (e.g. Melee, Casters, Tank)"
                  value={grp.label ?? ""}
                  onChange={(e) => updateLabel(grp.groupIndex, e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                {grp.slots.map((slot, sIdx) => (
                  <div
                    key={sIdx}
                    className="grid grid-cols-12 items-center gap-1.5"
                  >
                    <span className="col-span-2 font-mono text-[10px] text-[#8a8a94]">
                      Slot {sIdx + 1}
                    </span>
                    <div className="col-span-5">
                      <Select
                        aria-label={`Group ${grp.groupIndex + 1} slot ${sIdx + 1} preferred role`}
                        className="h-8 text-xs"
                        value={slot.role ?? ""}
                        onChange={(e) =>
                          updateSlot(grp.groupIndex, sIdx, {
                            role: (e.target.value || null) as RaidRole | null,
                          })
                        }
                      >
                        <option value="">Any role</option>
                        <option value="tank">Tank</option>
                        <option value="healer">Healer</option>
                        <option value="dps">DPS</option>
                      </Select>
                    </div>
                    <div className="col-span-5">
                      <Select
                        aria-label={`Group ${grp.groupIndex + 1} slot ${sIdx + 1} preferred class`}
                        className="h-8 text-xs"
                        value={slot.className ?? ""}
                        onChange={(e) =>
                          updateSlot(grp.groupIndex, sIdx, {
                            className: e.target.value || null,
                          })
                        }
                      >
                        <option value="">Any class</option>
                        {FOREVER_CLASSES.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={handleReset}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear all
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save blueprint"}
            </Button>
          </div>
        </div>
      </form>
    </AppClipDialog>
  );
}
