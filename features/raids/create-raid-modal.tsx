"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BookmarkPlus, Plus, Trash2 } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import {
  createRaidAction,
  createRaidTemplateAction,
} from "@/features/raids/actions";
import type { RaidTemplateItem } from "@/features/raids/queries";
import {
  getRaidCatalogEntry,
  RAID_CATALOG,
  type RaidTypeId,
} from "@/lib/wow/raid-catalog";

interface ClassConstraintRow {
  className: string;
  min: string;
  max: string;
}

function defaultStartLocalInput(): string {
  const date = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`;
}

function defaultDeadlineLocalInput(): string {
  const date = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000 - 2 * 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`;
}

export function CreateRaidModal({
  guildId,
  guildSlug,
  templates,
  triggerLabel = "Schedule raid",
}: {
  guildId: string;
  guildSlug: string;
  templates: RaidTemplateItem[];
  triggerLabel?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [templateId, setTemplateId] = React.useState("");
  const [raidTypeId, setRaidTypeId] = React.useState<RaidTypeId>("barrow_deeps");
  const [name, setName] = React.useState("Barrow Deeps");
  const [description, setDescription] = React.useState("");
  const [startLocal, setStartLocal] = React.useState(defaultStartLocalInput);
  const [deadlineLocal, setDeadlineLocal] = React.useState(
    defaultDeadlineLocalInput,
  );
  const [useRoleQuotas, setUseRoleQuotas] = React.useState(false);
  const [tankQuota, setTankQuota] = React.useState("2");
  const [healerQuota, setHealerQuota] = React.useState("2");
  const [dpsQuota, setDpsQuota] = React.useState("6");
  const [classRows, setClassRows] = React.useState<ClassConstraintRow[]>([]);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const catalog = getRaidCatalogEntry(raidTypeId) ?? RAID_CATALOG[0]!;

  function handleRaidTypeChange(nextType: RaidTypeId) {
    setRaidTypeId(nextType);
    const entry = getRaidCatalogEntry(nextType);
    if (entry) {
      if (RAID_CATALOG.some((r) => r.name === name) || name.trim() === "") {
        setName(entry.name);
      }
      // Adjust default suggested quota split to sum to exact raid size when quotas are enabled
      const defaultTanks = entry.size === 10 ? 2 : entry.size === 20 ? 2 : 4;
      const defaultHealers = entry.size === 10 ? 2 : entry.size === 20 ? 4 : 8;
      setTankQuota(String(defaultTanks));
      setHealerQuota(String(defaultHealers));
      setDpsQuota(String(entry.size - defaultTanks - defaultHealers));
    }
  }

  function handleApplyTemplate(selectedId: string) {
    setTemplateId(selectedId);
    const tpl = templates.find((t) => t.id === selectedId);
    if (!tpl) return;
    setRaidTypeId(tpl.raidTypeId);
    setName(tpl.name);
    if (tpl.constraints.roleQuotas) {
      setUseRoleQuotas(true);
      setTankQuota(String(tpl.constraints.roleQuotas.tank));
      setHealerQuota(String(tpl.constraints.roleQuotas.healer));
      setDpsQuota(String(tpl.constraints.roleQuotas.dps));
    } else {
      setUseRoleQuotas(false);
    }
    setClassRows(
      Object.entries(tpl.constraints.classConstraints).map(([cls, cfg]) => ({
        className: cls.charAt(0).toUpperCase() + cls.slice(1),
        min: cfg.min !== undefined ? String(cfg.min) : "",
        max: cfg.max !== undefined ? String(cfg.max) : "",
      })),
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const startDate = new Date(startLocal);
    const deadlineDate = new Date(deadlineLocal);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(deadlineDate.getTime())) {
      setError("Enter valid start and signup deadline dates.");
      setPending(false);
      return;
    }

    const res = await createRaidAction({
      guildId,
      raidTypeId,
      templateId: templateId || null,
      name,
      description: description || undefined,
      startAt: startDate.toISOString(),
      signupDeadline: deadlineDate.toISOString(),
      useRoleQuotas,
      tankQuota: useRoleQuotas ? Number(tankQuota) : undefined,
      healerQuota: useRoleQuotas ? Number(healerQuota) : undefined,
      dpsQuota: useRoleQuotas ? Number(dpsQuota) : undefined,
      classConstraints: classRows
        .filter((r) => r.className.trim().length >= 2)
        .map((r) => ({
          className: r.className.trim(),
          min: r.min !== "" ? Number(r.min) : undefined,
          max: r.max !== "" ? Number(r.max) : undefined,
        })),
    });

    if (!res.ok || !res.data) {
      setError(res.error ?? "Could not create raid.");
      setPending(false);
      return;
    }

    setOpen(false);
    setPending(false);
    router.push(`/g/${guildSlug}/raids/${res.data.id}`);
    router.refresh();
  }

  const quotaSum =
    (Number(tankQuota) || 0) +
    (Number(healerQuota) || 0) +
    (Number(dpsQuota) || 0);

  return (
    <AppClipDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
      eyebrow="Raid Scheduler"
      title="Schedule a"
      accentWord="raid."
      subtitle="Select a raid from the fixed WoW Forever catalog. Raid size and 5-player group count lock automatically."
      footerMeta={`${catalog.name} · ${catalog.size} players · ${catalog.groups} groups of 5`}
      trigger={
        <Button type="button">
          <Plus className="h-4 w-4" />
          {triggerLabel}
        </Button>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {templates.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor="raid-template-select">Load from template (optional)</Label>
            <Select
              id="raid-template-select"
              value={templateId}
              onChange={(e) => handleApplyTemplate(e.target.value)}
            >
              <option value="">None — configure manually</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.size} players)
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="raid-catalog-select">Raid (fixed catalog)</Label>
          <Select
            id="raid-catalog-select"
            value={raidTypeId}
            onChange={(e) => handleRaidTypeChange(e.target.value as RaidTypeId)}
          >
            {RAID_CATALOG.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} — {entry.size} players ({entry.groups} groups)
              </option>
            ))}
          </Select>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant="admin" className="tabular-nums">
              Size: {catalog.size} players
            </Badge>
            <Badge variant="neutral" className="tabular-nums">
              {catalog.groups} groups × 5 slots
            </Badge>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="raid-title">Raid title</Label>
          <Input
            id="raid-title"
            required
            minLength={2}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="raid-start">Start time</Label>
            <Input
              id="raid-start"
              type="datetime-local"
              required
              value={startLocal}
              onChange={(e) => setStartLocal(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="raid-deadline">Signup deadline</Label>
            <Input
              id="raid-deadline"
              type="datetime-local"
              required
              value={deadlineLocal}
              onChange={(e) => setDeadlineLocal(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="raid-desc">Notes (optional)</Label>
          <Input
            id="raid-desc"
            maxLength={500}
            placeholder="e.g. Invites go out 15 min before pull"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        {/* Role Quotas */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] p-3.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-[#f5f5f7]">
            <span>Enforce Tank / Healer / DPS quotas</span>
            <input
              type="checkbox"
              checked={useRoleQuotas}
              onChange={(e) => setUseRoleQuotas(e.target.checked)}
              className="h-4 w-4 accent-[#0a84ff]"
            />
          </label>
          {useRoleQuotas ? (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <Label htmlFor="quota-tank">Tanks</Label>
                  <Input
                    id="quota-tank"
                    type="number"
                    min={0}
                    max={catalog.size}
                    value={tankQuota}
                    onChange={(e) => setTankQuota(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="quota-healer">Healers</Label>
                  <Input
                    id="quota-healer"
                    type="number"
                    min={0}
                    max={catalog.size}
                    value={healerQuota}
                    onChange={(e) => setHealerQuota(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="quota-dps">DPS</Label>
                  <Input
                    id="quota-dps"
                    type="number"
                    min={0}
                    max={catalog.size}
                    value={dpsQuota}
                    onChange={(e) => setDpsQuota(e.target.value)}
                  />
                </div>
              </div>
              <p
                className={`tabular-nums text-[11px] ${
                  quotaSum === catalog.size ? "text-[#5ee17d]" : "text-[#ff7b72]"
                }`}
              >
                Total: {quotaSum} / {catalog.size} slots
              </p>
            </div>
          ) : (
            <p className="mt-1.5 text-[11px] text-[#6e6e76]">
              When disabled, drafting fills by main spec, signup time, and stable ID without implicit role quotas.
            </p>
          )}
        </div>

        {/* Optional Class Constraints */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#f5f5f7]">
              Class limits (optional)
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setClassRows((prev) => [
                  ...prev,
                  { className: "Paladin", min: "", max: "" },
                ])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              Add class
            </Button>
          </div>
          {classRows.length > 0 ? (
            <div className="mt-2.5 space-y-2">
              {classRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2">
                  <Input
                    className="col-span-5 h-8 text-xs"
                    placeholder="Class"
                    value={row.className}
                    onChange={(e) =>
                      setClassRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, className: e.target.value } : item,
                        ),
                      )
                    }
                  />
                  <Input
                    className="col-span-3 h-8 text-xs"
                    type="number"
                    min={0}
                    max={catalog.size}
                    placeholder="Min"
                    value={row.min}
                    onChange={(e) =>
                      setClassRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, min: e.target.value } : item,
                        ),
                      )
                    }
                  />
                  <Input
                    className="col-span-3 h-8 text-xs"
                    type="number"
                    min={0}
                    max={catalog.size}
                    placeholder="Max"
                    value={row.max}
                    onChange={(e) =>
                      setClassRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, max: e.target.value } : item,
                        ),
                      )
                    }
                  />
                  <button
                    type="button"
                    aria-label="Remove class rule"
                    onClick={() =>
                      setClassRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="col-span-1 flex h-8 items-center justify-center text-[#a1a1aa] hover:text-[#ff6961]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create raid"}
          </Button>
        </div>
      </form>
    </AppClipDialog>
  );
}

export function CreateTemplateModal({ guildId }: { guildId: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [raidTypeId, setRaidTypeId] = React.useState<RaidTypeId>("hyjal_summit");
  const [name, setName] = React.useState("");
  const [useRoleQuotas, setUseRoleQuotas] = React.useState(true);
  const [tankQuota, setTankQuota] = React.useState("2");
  const [healerQuota, setHealerQuota] = React.useState("4");
  const [dpsQuota, setDpsQuota] = React.useState("14");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const catalog = getRaidCatalogEntry(raidTypeId) ?? RAID_CATALOG[1]!;

  function handleTypeChange(nextType: RaidTypeId) {
    setRaidTypeId(nextType);
    const entry = getRaidCatalogEntry(nextType);
    if (!entry) return;
    const t = entry.size === 10 ? 2 : entry.size === 20 ? 2 : 4;
    const h = entry.size === 10 ? 2 : entry.size === 20 ? 4 : 8;
    setTankQuota(String(t));
    setHealerQuota(String(h));
    setDpsQuota(String(entry.size - t - h));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const res = await createRaidTemplateAction({
      guildId,
      raidTypeId,
      name,
      useRoleQuotas,
      tankQuota: useRoleQuotas ? Number(tankQuota) : undefined,
      healerQuota: useRoleQuotas ? Number(healerQuota) : undefined,
      dpsQuota: useRoleQuotas ? Number(dpsQuota) : undefined,
      classConstraints: [],
    });

    if (!res.ok) {
      setError(res.error ?? "Could not save template.");
      setPending(false);
      return;
    }

    setOpen(false);
    setName("");
    setPending(false);
    router.refresh();
  }

  return (
    <AppClipDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
      eyebrow="Reusable Setup"
      title="New raid"
      accentWord="template."
      subtitle="Save role requirements for a fixed raid type so officers can schedule weekly raids in seconds."
      trigger={
        <Button type="button" variant="secondary" size="md">
          <BookmarkPlus className="h-4 w-4" />
          New template
        </Button>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="tpl-raid-type">Raid type</Label>
          <Select
            id="tpl-raid-type"
            value={raidTypeId}
            onChange={(e) => handleTypeChange(e.target.value as RaidTypeId)}
          >
            {RAID_CATALOG.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} ({entry.size} players)
              </option>
            ))}
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="tpl-name">Template name</Label>
          <Input
            id="tpl-name"
            required
            minLength={2}
            maxLength={80}
            placeholder="e.g. Wednesday Hyjal Core"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] p-3.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-[#f5f5f7]">
            <span>Include role quotas ({catalog.size} total)</span>
            <input
              type="checkbox"
              checked={useRoleQuotas}
              onChange={(e) => setUseRoleQuotas(e.target.checked)}
              className="h-4 w-4 accent-[#0a84ff]"
            />
          </label>
          {useRoleQuotas ? (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div>
                <Label htmlFor="tpl-tank">Tanks</Label>
                <Input
                  id="tpl-tank"
                  type="number"
                  min={0}
                  max={catalog.size}
                  value={tankQuota}
                  onChange={(e) => setTankQuota(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="tpl-healer">Healers</Label>
                <Input
                  id="tpl-healer"
                  type="number"
                  min={0}
                  max={catalog.size}
                  value={healerQuota}
                  onChange={(e) => setHealerQuota(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="tpl-dps">DPS</Label>
                <Input
                  id="tpl-dps"
                  type="number"
                  min={0}
                  max={catalog.size}
                  value={dpsQuota}
                  onChange={(e) => setDpsQuota(e.target.value)}
                />
              </div>
            </div>
          ) : null}
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save template"}
          </Button>
        </div>
      </form>
    </AppClipDialog>
  );
}
