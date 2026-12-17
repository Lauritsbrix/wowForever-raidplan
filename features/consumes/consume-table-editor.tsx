"use client";

import * as React from "react";
import {
  AlertTriangle,
  Copy,
  Eye,
  Minus,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form-controls";
import { WowClassIcon } from "@/components/ui/wow-icons";
import {
  resolvePersonalConsumes,
  type ConsumeRuleInput,
} from "@/lib/consumes/engine";
import { FOREVER_CLASSES } from "@/lib/wow/forever-catalog";
import type { RaidRole } from "@/lib/wow/spec-roles";

export interface EditableConsumeRow {
  rowId: string;
  itemName: string;
  quantity: string;
  targetClass: string;
  targetRole: "" | RaidRole;
  note: string;
}

interface ConsumeTableEditorProps {
  rows: EditableConsumeRow[];
  onChange: (nextRows: EditableConsumeRow[]) => void;
  knownItemNames?: string[];
  dirty: boolean;
  saving: boolean;
  saveLabel?: string;
  onSave: () => void;
  onDiscard?: () => void;
  datalistId?: string;
  showClassRolePreview?: boolean;
}

let rowSeq = 1;
export function createBlankConsumeRow(): EditableConsumeRow {
  rowSeq += 1;
  return {
    rowId: `cr-${Date.now()}-${rowSeq}`,
    itemName: "",
    quantity: "5",
    targetClass: "",
    targetRole: "",
    note: "",
  };
}

export function rulesToEditableRows(
  rules: readonly ConsumeRuleInput[],
): EditableConsumeRow[] {
  return rules.map((r, idx) => ({
    rowId: r.id ?? `rule-${idx}-${rowSeq++}`,
    itemName: r.itemName,
    quantity: String(r.quantity),
    targetClass: r.targetClass ?? "",
    targetRole: (r.targetRole ?? "") as "" | RaidRole,
    note: r.note ?? "",
  }));
}

export function editableRowsToPayload(rows: readonly EditableConsumeRow[]) {
  return rows
    .filter((r) => r.itemName.trim().length > 0)
    .map((r) => ({
      itemName: r.itemName.trim(),
      quantity: Math.max(1, Math.min(999, Number.parseInt(r.quantity, 10) || 1)),
      targetClass: r.targetClass.trim() || undefined,
      targetRole: r.targetRole,
      note: r.note.trim() || undefined,
    }));
}

export function ConsumeTableEditor({
  rows,
  onChange,
  knownItemNames = [],
  dirty,
  saving,
  saveLabel = "Save changes",
  onSave,
  onDiscard,
  datalistId = "guild-known-consumes-list",
  showClassRolePreview = true,
}: ConsumeTableEditorProps) {
  const [search, setSearch] = React.useState("");
  const [classFilter, setClassFilter] = React.useState<string>("all");
  const [roleFilter, setRoleFilter] = React.useState<string>("all");
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewClass, setPreviewClass] = React.useState<string>(
    FOREVER_CLASSES[0]?.name ?? "Warrior",
  );
  const [previewRole, setPreviewRole] = React.useState<RaidRole>("tank");

  // Browser navigation guard for unsaved edits
  React.useEffect(() => {
    if (!dirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  const filteredRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (classFilter !== "all") {
        if (classFilter === "untargeted" && row.targetClass !== "") return false;
        if (
          classFilter !== "untargeted" &&
          row.targetClass.toLowerCase() !== classFilter.toLowerCase()
        ) {
          return false;
        }
      }
      if (roleFilter !== "all") {
        if (roleFilter === "untargeted" && row.targetRole !== "") return false;
        if (roleFilter !== "untargeted" && row.targetRole !== roleFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        row.itemName.toLowerCase().includes(q) ||
        row.targetClass.toLowerCase().includes(q) ||
        row.targetRole.toLowerCase().includes(q) ||
        row.note.toLowerCase().includes(q)
      );
    });
  }, [rows, search, classFilter, roleFilter]);

  const previewItems = React.useMemo(() => {
    if (!previewOpen) return [];
    const rules: ConsumeRuleInput[] = rows
      .filter((r) => r.itemName.trim().length > 0)
      .map((r) => ({
        itemName: r.itemName.trim(),
        quantity: Math.max(1, Number.parseInt(r.quantity, 10) || 1),
        targetClass: r.targetClass.trim() || null,
        targetRole: (r.targetRole || null) as RaidRole | null,
        note: r.note.trim() || null,
      }));
    return resolvePersonalConsumes(rules, {
      className: previewClass,
      assignedRole: previewRole,
    });
  }, [previewOpen, rows, previewClass, previewRole]);

  const updateRow = (
    rowId: string,
    patch: Partial<EditableConsumeRow>,
  ) => {
    onChange(
      rows.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)),
    );
  };

  const adjustQuantity = (rowId: string, delta: number) => {
    onChange(
      rows.map((r) => {
        if (r.rowId !== rowId) return r;
        const current = Number.parseInt(r.quantity, 10) || 1;
        const next = Math.max(1, Math.min(999, current + delta));
        return { ...r, quantity: String(next) };
      }),
    );
  };

  const duplicateRow = (rowId: string) => {
    const idx = rows.findIndex((r) => r.rowId === rowId);
    if (idx < 0) return;
    const src = rows[idx]!;
    rowSeq += 1;
    const copy: EditableConsumeRow = {
      ...src,
      rowId: `cr-${Date.now()}-${rowSeq}`,
    };
    const next = [...rows];
    next.splice(idx + 1, 0, copy);
    onChange(next);
  };

  const removeRow = (rowId: string) => {
    onChange(rows.filter((r) => r.rowId !== rowId));
  };

  const addRows = (count: number) => {
    const blanks = Array.from({ length: count }, () => createBlankConsumeRow());
    onChange([...rows, ...blanks]);
  };

  const validRowCount = rows.filter((r) => r.itemName.trim().length > 0).length;

  return (
    <div className="space-y-3">
      {/* Shared guild autocomplete datalist (free-text manual entry always supported) */}
      {knownItemNames.length > 0 ? (
        <datalist id={datalistId}>
          {knownItemNames.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      ) : null}

      {/* Sticky Toolbar: Filter + Quick Add + Preview + Save */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-white/[0.08] bg-[#121216] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8a8a94]" />
            <Input
              aria-label="Filter consume items"
              className="h-8 pl-8 text-xs"
              placeholder="Search item, class, role, or note..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            aria-label="Filter by class"
            className="h-8 w-auto min-w-[125px] text-xs"
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
          >
            <option value="all">All classes</option>
            <option value="untargeted">Global (All)</option>
            {FOREVER_CLASSES.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by role"
            className="h-8 w-auto min-w-[110px] text-xs"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">All roles</option>
            <option value="untargeted">Global (All)</option>
            <option value="tank">Tank</option>
            <option value="healer">Healer</option>
            <option value="dps">DPS</option>
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={rows.length >= 100}
              onClick={() => addRows(1)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add item
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={rows.length >= 96}
              onClick={() => addRows(5)}
            >
              +5 rows
            </Button>
            {showClassRolePreview ? (
              <Button
                type="button"
                variant={previewOpen ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setPreviewOpen((v) => !v)}
              >
                <Eye className="h-3.5 w-3.5" />
                {previewOpen ? "Hide preview" : "Preview by class & role"}
              </Button>
            ) : null}
            <span className="ml-1 text-[11px] tabular-nums text-[#8a8a94]">
              {validRowCount} item{validRowCount === 1 ? "" : "s"}
              {filteredRows.length !== rows.length
                ? ` (${filteredRows.length} shown)`
                : ""}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dirty ? (
              <Badge variant="warning" className="gap-1">
                <AlertTriangle className="h-3 w-3" />
                Unsaved
              </Badge>
            ) : null}
            {dirty && onDiscard ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={onDiscard}
              >
                Discard
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={onSave}
            >
              {saving ? "Saving…" : saveLabel}
            </Button>
          </div>
        </div>
      </div>

      {/* Live Class + Role Deduplication Preview Simulator */}
      {previewOpen ? (
        <div className="rounded-2xl border border-[#0a84ff]/30 bg-[#0a84ff]/[0.06] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <WowClassIcon className={previewClass} size={18} />
              <p className="text-xs font-semibold text-[#f5f5f7]">
                Player Checklist Preview
              </p>
              <span className="text-[11px] text-[#a1a1aa]">
                Overlapping items deduplicate to highest quantity
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Preview class"
                className="h-8 w-auto text-xs"
                value={previewClass}
                onChange={(e) => setPreviewClass(e.target.value)}
              >
                {FOREVER_CLASSES.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Preview role"
                className="h-8 w-auto text-xs"
                value={previewRole}
                onChange={(e) => setPreviewRole(e.target.value as RaidRole)}
              >
                <option value="tank">Tank</option>
                <option value="healer">Healer</option>
                <option value="dps">DPS</option>
              </Select>
            </div>
          </div>

          {previewItems.length === 0 ? (
            <p className="mt-2.5 text-xs text-[#8a8a94]">
              No items currently apply to {previewClass} ({previewRole.toUpperCase()}).
            </p>
          ) : (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {previewItems.map((it) => (
                <span
                  key={it.itemKey}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#141419] px-2.5 py-1 text-xs text-[#f5f5f7]"
                >
                  <span className="font-semibold tabular-nums text-[#30d158]">
                    {it.quantity}×
                  </span>
                  <span>{it.itemName}</span>
                  {it.notes.length > 0 ? (
                    <span className="text-[10px] text-[#8a8a94]">
                      ({it.notes[0]})
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Empty State */}
      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 bg-[#111115] px-4 py-8 text-center">
          <p className="text-sm font-medium text-[#f5f5f7]">
            No consume items yet
          </p>
          <p className="mt-1 text-xs text-[#8a8a94]">
            Add rows to define free-text consumables targeted by class, role, or
            the full raid.
          </p>
          <div className="mt-3 flex justify-center gap-2">
            <Button type="button" size="sm" onClick={() => addRows(1)}>
              <Plus className="h-3.5 w-3.5" />
              Add first item
            </Button>
          </div>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#111115] px-4 py-6 text-center text-xs text-[#8a8a94]">
          No consume rows match your current filter.
        </div>
      ) : (
        <>
          {/* Desktop Compact Inline Table (md+) */}
          <div className="hidden overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111115] md:block">
            <div className="grid grid-cols-12 items-center gap-2 border-b border-white/[0.08] bg-[#16161b] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#8a8a94]">
              <span className="col-span-3">Item</span>
              <span className="col-span-2 text-center">Quantity</span>
              <span className="col-span-2">Class</span>
              <span className="col-span-2">Role</span>
              <span className="col-span-2">Notes</span>
              <span className="col-span-1 text-right">Actions</span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {filteredRows.map((row) => (
                <div
                  key={row.rowId}
                  className="grid grid-cols-12 items-center gap-2 px-3 py-1.5 transition-colors hover:bg-white/[0.02]"
                >
                  <div className="col-span-3">
                    <Input
                      aria-label="Item name"
                      list={knownItemNames.length > 0 ? datalistId : undefined}
                      className="h-8 text-xs"
                      maxLength={80}
                      placeholder="e.g. Greater Fire Protection Potion"
                      value={row.itemName}
                      onChange={(e) =>
                        updateRow(row.rowId, { itemName: e.target.value })
                      }
                    />
                  </div>

                  <div className="col-span-2 flex items-center justify-center gap-1">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      onClick={() => adjustQuantity(row.rowId, -1)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-[#a1a1aa] hover:bg-white/[0.08] hover:text-[#f5f5f7]"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <Input
                      aria-label="Quantity"
                      className="h-8 w-14 px-1.5 text-center text-xs tabular-nums"
                      type="number"
                      min={1}
                      max={999}
                      value={row.quantity}
                      onChange={(e) =>
                        updateRow(row.rowId, { quantity: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      onClick={() => adjustQuantity(row.rowId, 1)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-[#a1a1aa] hover:bg-white/[0.08] hover:text-[#f5f5f7]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>

                  <div className="col-span-2">
                    <Select
                      aria-label="Target class"
                      className="h-8 text-xs"
                      value={row.targetClass}
                      onChange={(e) =>
                        updateRow(row.rowId, { targetClass: e.target.value })
                      }
                    >
                      <option value="">All classes</option>
                      {FOREVER_CLASSES.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="col-span-2">
                    <Select
                      aria-label="Target role"
                      className="h-8 text-xs"
                      value={row.targetRole}
                      onChange={(e) =>
                        updateRow(row.rowId, {
                          targetRole: e.target.value as "" | RaidRole,
                        })
                      }
                    >
                      <option value="">All roles</option>
                      <option value="tank">Tank</option>
                      <option value="healer">Healer</option>
                      <option value="dps">DPS</option>
                    </Select>
                  </div>

                  <div className="col-span-2">
                    <Input
                      aria-label="Optional note"
                      className="h-8 text-xs"
                      maxLength={160}
                      placeholder="Optional note"
                      value={row.note}
                      onChange={(e) =>
                        updateRow(row.rowId, { note: e.target.value })
                      }
                    />
                  </div>

                  <div className="col-span-1 flex items-center justify-end gap-1">
                    <button
                      type="button"
                      aria-label={`Duplicate ${row.itemName || "row"}`}
                      title="Duplicate row"
                      onClick={() => duplicateRow(row.rowId)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[#a1a1aa] hover:bg-white/[0.07] hover:text-[#f5f5f7]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${row.itemName || "row"}`}
                      title="Remove row"
                      onClick={() => removeRow(row.rowId)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[#a1a1aa] hover:bg-[#ff453a]/15 hover:text-[#ff6961]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Mobile Touch-Friendly Card Alternative (< md) */}
          <div className="space-y-2.5 md:hidden">
            {filteredRows.map((row) => (
              <div
                key={row.rowId}
                className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#121216] p-3"
              >
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="Item name"
                    list={knownItemNames.length > 0 ? datalistId : undefined}
                    className="h-9 flex-1 text-xs"
                    maxLength={80}
                    placeholder="Item name (free text)"
                    value={row.itemName}
                    onChange={(e) =>
                      updateRow(row.rowId, { itemName: e.target.value })
                    }
                  />
                  <button
                    type="button"
                    aria-label="Duplicate row"
                    onClick={() => duplicateRow(row.rowId)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-[#a1a1aa]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove row"
                    onClick={() => removeRow(row.rowId)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-[#ff6961]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      onClick={() => adjustQuantity(row.rowId, -1)}
                      className="flex h-8 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#a1a1aa]"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <Input
                      aria-label="Quantity"
                      className="h-8 px-1 text-center text-xs tabular-nums"
                      type="number"
                      min={1}
                      max={999}
                      value={row.quantity}
                      onChange={(e) =>
                        updateRow(row.rowId, { quantity: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      onClick={() => adjustQuantity(row.rowId, 1)}
                      className="flex h-8 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#a1a1aa]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>

                  <Select
                    aria-label="Target class"
                    className="h-8 text-xs"
                    value={row.targetClass}
                    onChange={(e) =>
                      updateRow(row.rowId, { targetClass: e.target.value })
                    }
                  >
                    <option value="">All classes</option>
                    {FOREVER_CLASSES.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </Select>

                  <Select
                    aria-label="Target role"
                    className="h-8 text-xs"
                    value={row.targetRole}
                    onChange={(e) =>
                      updateRow(row.rowId, {
                        targetRole: e.target.value as "" | RaidRole,
                      })
                    }
                  >
                    <option value="">All roles</option>
                    <option value="tank">Tank</option>
                    <option value="healer">Healer</option>
                    <option value="dps">DPS</option>
                  </Select>
                </div>

                <Input
                  aria-label="Optional note"
                  className="h-8 text-xs"
                  maxLength={160}
                  placeholder="Optional note"
                  value={row.note}
                  onChange={(e) =>
                    updateRow(row.rowId, { note: e.target.value })
                  }
                />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
