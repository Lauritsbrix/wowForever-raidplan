"use client";

import * as React from "react";
import { ArrowLeftRight, GripVertical, Hand, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import type { DraftRosterSlot, GroupBlueprintSlot } from "@/lib/draft/engine";
import { getWowClassColor } from "@/lib/wow/class-colors";

export interface DragPayload {
  kind: "slot" | "bench";
  slotIndex?: number;
  characterId?: string;
  characterName?: string;
}

interface GroupTableCardProps {
  groupNumber: number;
  groupLabel?: string | null;
  blueprintSlots?: readonly GroupBlueprintSlot[];
  slots: DraftRosterSlot[];
  editable: boolean;
  busy: boolean;
  pickedSource: DragPayload | null;
  onPickSlot: (slot: DraftRosterSlot) => void;
  onPlaceIntoSlot: (targetSlotIndex: number) => void;
  onDropOnSlot: (payload: DragPayload, targetSlotIndex: number) => void;
  onEditSlot: (slot: DraftRosterSlot) => void;
}

const ROLE_SHORT: Record<"tank" | "healer" | "dps", string> = {
  tank: "Tank",
  healer: "Heal",
  dps: "DPS",
};

export function GroupTableCard({
  groupNumber,
  groupLabel,
  blueprintSlots,
  slots,
  editable,
  busy,
  pickedSource,
  onPickSlot,
  onPlaceIntoSlot,
  onDropOnSlot,
  onEditSlot,
}: GroupTableCardProps) {
  const [dragOverIdx, setDragOverIdx] = React.useState<number | null>(null);
  const filledCount = slots.filter((s) => s.characterId !== null).length;

  function handleDragStart(
    event: React.DragEvent<HTMLDivElement>,
    slot: DraftRosterSlot,
  ) {
    if (!editable || busy || !slot.characterId) {
      event.preventDefault();
      return;
    }
    const payload: DragPayload = {
      kind: "slot",
      slotIndex: slot.slotIndex,
      characterId: slot.characterId,
      characterName: slot.characterName ?? undefined,
    };
    event.dataTransfer.setData("application/json", JSON.stringify(payload));
    event.dataTransfer.effectAllowed = "move";
  }

  function handleDragOver(
    event: React.DragEvent<HTMLDivElement>,
    slotIndex: number,
  ) {
    if (!editable || busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverIdx !== slotIndex) {
      setDragOverIdx(slotIndex);
    }
  }

  function handleDrop(
    event: React.DragEvent<HTMLDivElement>,
    targetSlotIndex: number,
  ) {
    event.preventDefault();
    setDragOverIdx(null);
    if (!editable || busy) return;

    const raw = event.dataTransfer.getData("application/json");
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as DragPayload;
      if (payload.kind === "slot" || payload.kind === "bench") {
        onDropOnSlot(payload, targetSlotIndex);
      }
    } catch {
      // Ignore malformed drop payloads
    }
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-2">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <CardTitle className="text-sm">Group {groupNumber}</CardTitle>
            {groupLabel ? (
              <span className="truncate rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#a1a1aa]">
                {groupLabel}
              </span>
            ) : null}
          </div>
          <span className="shrink-0 tabular-nums text-[11px] font-medium text-[#8a8a94]">
            {filledCount}/5
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-1.5 px-3 pb-3 sm:px-3.5 sm:pb-3.5">
        {slots.map((slot, localIdx) => {
          const isEmpty = !slot.characterId;
          const classColor = slot.className
            ? getWowClassColor(slot.className)
            : "#6e6e76";
          const isPickedSelf =
            pickedSource?.kind === "slot" &&
            pickedSource.slotIndex === slot.slotIndex;
          const isDropTarget = dragOverIdx === slot.slotIndex;
          const canReceivePick =
            editable && !busy && pickedSource !== null && !isPickedSelf;
          const bpPref = blueprintSlots?.[localIdx];
          const bpHintParts = [
            bpPref?.role ? ROLE_SHORT[bpPref.role] : null,
            bpPref?.className || null,
          ].filter(Boolean);

          return (
            <div
              key={slot.slotIndex}
              draggable={editable && !isEmpty && !busy}
              onDragStart={(e) => handleDragStart(e, slot)}
              onDragOver={(e) => handleDragOver(e, slot.slotIndex)}
              onDragLeave={() => {
                if (dragOverIdx === slot.slotIndex) setDragOverIdx(null);
              }}
              onDrop={(e) => handleDrop(e, slot.slotIndex)}
              onDragEnd={() => setDragOverIdx(null)}
              className={`group flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition-all ${
                isDropTarget
                  ? "border-[#0a84ff] bg-[#0a84ff]/15 ring-1 ring-[#0a84ff]"
                  : isPickedSelf
                    ? "border-[#9d6bff] bg-[#9d6bff]/15 ring-1 ring-[#9d6bff]"
                    : isEmpty
                      ? "border-dashed border-white/[0.1] bg-[#101014]/70"
                      : "border-white/[0.07] bg-[#141419] hover:border-white/15"
              } ${editable && !isEmpty && !busy ? "cursor-grab active:cursor-grabbing" : ""}`}
            >
              {/* Left: Drag grip + Slot number + Player or Empty state */}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {editable && !isEmpty ? (
                  <GripVertical
                    aria-hidden="true"
                    className="hidden h-3.5 w-3.5 shrink-0 text-[#6e6e76] group-hover:text-[#a1a1aa] sm:block"
                  />
                ) : (
                  <span className="w-3.5 shrink-0 text-center font-mono text-[10px] text-[#6e6e76]">
                    {localIdx + 1}
                  </span>
                )}

                {isEmpty ? (
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <span className="truncate text-[#6e6e76]">
                      Open slot
                      {bpHintParts.length > 0 ? (
                        <span className="ml-1.5 text-[10px] text-[#8a8a94]">
                          · Pref: {bpHintParts.join(" ")}
                        </span>
                      ) : null}
                    </span>
                  </div>
                ) : (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <WowClassIcon className={slot.className} size={18} />
                      <span
                        className="truncate font-semibold"
                        style={{ color: classColor }}
                      >
                        {slot.characterName}
                      </span>
                      {slot.placementSource === "manual" && editable ? (
                        <span
                          title="Manually placed"
                          className="shrink-0 rounded bg-[#9d6bff]/20 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#c7a8ff]"
                        >
                          Manual
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#a1a1aa]">
                      <span className="inline-flex items-center gap-1 truncate text-[#d4d4dc]">
                        {slot.className &&
                        (slot.assignedSpec || slot.mainSpec) ? (
                          <WowSpecIcon
                            className={slot.className}
                            specName={slot.assignedSpec ?? slot.mainSpec!}
                            size={13}
                          />
                        ) : null}
                        <span className="truncate">
                          {slot.assignedSpec ?? slot.mainSpec ?? "—"}
                        </span>
                      </span>

                      {slot.assignedRole ? (
                        <Badge
                          variant={
                            slot.assignedRole === "tank"
                              ? "admin"
                              : slot.assignedRole === "healer"
                                ? "success"
                                : "neutral"
                          }
                          className="px-1.5 py-0 text-[9px]"
                        >
                          {ROLE_SHORT[slot.assignedRole]}
                        </Badge>
                      ) : null}

                      {slot.usedOffspec ? (
                        <Badge
                          variant="warning"
                          className="px-1.5 py-0 text-[9px]"
                        >
                          Off-spec
                        </Badge>
                      ) : (
                        <span className="text-[10px] text-[#6e6e76]">Main</span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Touch Pick & Place + Keyboard Move/Edit Controls */}
              {editable ? (
                <div className="flex shrink-0 items-center gap-1">
                  {canReceivePick ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onPlaceIntoSlot(slot.slotIndex)}
                      aria-label={
                        isEmpty
                          ? `Place ${pickedSource?.characterName ?? "player"} in Group ${groupNumber} Slot ${localIdx + 1}`
                          : `Swap ${pickedSource?.characterName ?? "player"} with ${slot.characterName}`
                      }
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#0a84ff]/60 bg-[#0a84ff]/20 px-2 text-[10px] font-semibold text-[#7cc4ff] transition-colors hover:bg-[#0a84ff]/30"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      {isEmpty ? "Place" : "Swap"}
                    </button>
                  ) : !isEmpty ? (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={
                        isPickedSelf
                          ? `Cancel moving ${slot.characterName}`
                          : `Pick ${slot.characterName} to move or swap`
                      }
                      title={
                        isPickedSelf
                          ? "Cancel selection"
                          : "Pick to move or swap (touch & keyboard friendly)"
                      }
                      onClick={() => onPickSlot(slot)}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                        isPickedSelf
                          ? "border-[#9d6bff] bg-[#9d6bff]/25 text-[#d9c4ff]"
                          : "border-white/10 bg-white/[0.04] text-[#a1a1aa] hover:border-white/20 hover:text-[#f5f5f7]"
                      }`}
                    >
                      <Hand className="h-3.5 w-3.5" />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    disabled={busy}
                    aria-label={
                      isEmpty
                        ? `Assign Group ${groupNumber} Slot ${localIdx + 1}`
                        : `Move, swap, or edit ${slot.characterName}`
                    }
                    title={isEmpty ? "Assign player" : "Move / Swap / Spec"}
                    onClick={() => onEditSlot(slot)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#a1a1aa] transition-colors hover:border-[#0a84ff]/50 hover:text-[#f5f5f7] disabled:opacity-40"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
