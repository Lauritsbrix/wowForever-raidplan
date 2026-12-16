"use client";

import * as React from "react";
import { Lock, SlidersHorizontal, Unlock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import type { DraftRosterSlot } from "@/lib/draft/engine";
import { getWowClassColor } from "@/lib/wow/class-colors";

interface GroupTableCardProps {
  groupNumber: number;
  slots: DraftRosterSlot[];
  editable: boolean;
  busy: boolean;
  onEditSlot: (slot: DraftRosterSlot) => void;
  onToggleLock: (slot: DraftRosterSlot) => void;
}

const ROLE_SHORT: Record<"tank" | "healer" | "dps", string> = {
  tank: "Tank",
  healer: "Heal",
  dps: "DPS",
};

export function GroupTableCard({
  groupNumber,
  slots,
  editable,
  busy,
  onEditSlot,
  onToggleLock,
}: GroupTableCardProps) {
  const filledCount = slots.filter((s) => s.characterId !== null).length;

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-2.5">
        <div className="flex items-center gap-2">
          <CardTitle className="text-sm">Group {groupNumber}</CardTitle>
          <span className="tabular-nums text-[11px] text-[#6e6e76]">
            {filledCount}/5
          </span>
        </div>
      </CardHeader>

      <CardContent className="px-3 pb-3 sm:px-4 sm:pb-4">
        {/* Column Header (exact 3 approved columns: Name | Main spec | Off spec; NO ilvl) */}
        <div className="grid grid-cols-12 items-center gap-1.5 border-b border-white/[0.08] px-2 pb-2 text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
          <span className={editable ? "col-span-5 sm:col-span-5" : "col-span-6"}>
            Name
          </span>
          <span className={editable ? "col-span-3" : "col-span-3"}>Main spec</span>
          <span className={editable ? "col-span-2" : "col-span-3"}>Off spec</span>
          {editable ? <span className="col-span-2 text-right">Slot</span> : null}
        </div>

        <div className="divide-y divide-white/[0.06]">
          {slots.map((slot) => {
            const isEmpty = !slot.characterId;
            const classColor = slot.className
              ? getWowClassColor(slot.className)
              : "#6e6e76";

            return (
              <div
                key={slot.slotIndex}
                className="grid grid-cols-12 items-center gap-1.5 px-2 py-2.5 text-xs"
              >
                {/* Name + Class Marker + Assigned Spec/Role Indicator */}
                <div
                  className={`min-w-0 ${editable ? "col-span-5" : "col-span-6"}`}
                >
                  {isEmpty ? (
                    <span className="text-[#6e6e76]">Open slot</span>
                  ) : (
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <WowClassIcon className={slot.className} size={18} />
                        <span
                          className="truncate font-semibold"
                          style={{ color: classColor }}
                        >
                          {slot.characterName}
                        </span>
                        <span className="sr-only">({slot.className})</span>
                        {slot.locked ? (
                          <Lock
                            aria-label="Locked slot"
                            className="h-3 w-3 shrink-0 text-[#ff9f0a]"
                          />
                        ) : null}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] text-[#6e6e76]">
                          {slot.className}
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
                        {slot.usedOffspec && slot.assignedSpec ? (
                          <Badge
                            variant="warning"
                            className="px-1.5 py-0 text-[9px]"
                          >
                            As {slot.assignedSpec}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>

                {/* Main spec */}
                <div className="col-span-3 flex min-w-0 items-center gap-1.5 text-[#d4d4dc]">
                  {slot.className && slot.mainSpec ? (
                    <WowSpecIcon
                      className={slot.className}
                      specName={slot.mainSpec}
                      size={15}
                    />
                  ) : null}
                  <span className="truncate">{slot.mainSpec ?? "—"}</span>
                </div>

                {/* Off spec */}
                <div
                  className={`${editable ? "col-span-2" : "col-span-3"} flex min-w-0 items-center gap-1 text-[#8e8e98]`}
                >
                  {slot.className && slot.offSpec ? (
                    <WowSpecIcon
                      className={slot.className}
                      specName={slot.offSpec}
                      size={14}
                    />
                  ) : null}
                  <span className="truncate">{slot.offSpec ?? "—"}</span>
                </div>

                {/* Row Actions (no drag-and-drop required) */}
                {editable ? (
                  <div className="col-span-2 flex flex-wrap items-center justify-end gap-1">
                    {!isEmpty ? (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={
                          slot.locked
                            ? `Unlock ${slot.characterName}`
                            : `Lock ${slot.characterName}`
                        }
                        title={slot.locked ? "Unlock slot" : "Lock slot"}
                        onClick={() => onToggleLock(slot)}
                        className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#a1a1aa] transition-colors hover:border-white/20 hover:text-[#f5f5f7] disabled:opacity-40 sm:h-7 sm:w-7"
                      >
                        {slot.locked ? (
                          <Lock className="h-3 w-3 text-[#ff9f0a] sm:h-3.5 sm:w-3.5" />
                        ) : (
                          <Unlock className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                        )}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={
                        isEmpty
                          ? `Assign slot ${slot.slotIndex + 1}`
                          : `Edit or swap ${slot.characterName}`
                      }
                      title={isEmpty ? "Assign player" : "Swap / Move / Edit"}
                      onClick={() => onEditSlot(slot)}
                      className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#a1a1aa] transition-colors hover:border-[#0a84ff]/50 hover:text-[#f5f5f7] disabled:opacity-40 sm:h-7 sm:w-7"
                    >
                      <SlidersHorizontal className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
