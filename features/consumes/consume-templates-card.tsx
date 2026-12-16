"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Plus, Trash2 } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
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
import {
  createConsumeTemplateAction,
  deleteConsumeTemplateAction,
} from "@/features/consumes/actions";
import type { ConsumeTemplateRecord } from "@/features/consumes/queries";

interface DraftItemRow {
  itemName: string;
  quantity: string;
  targetClass: string;
  targetRole: string;
  note: string;
}

export function ConsumeTemplatesCard({
  guildId,
  templates,
}: {
  guildId: string;
  templates: ConsumeTemplateRecord[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [items, setItems] = React.useState<DraftItemRow[]>([
    { itemName: "", quantity: "5", targetClass: "", targetRole: "", note: "" },
  ]);
  const [pending, setPending] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [deletingTemplate, setDeletingTemplate] =
    React.useState<ConsumeTemplateRecord | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const res = await createConsumeTemplateAction({
      guildId,
      name,
      items: items
        .filter((i) => i.itemName.trim().length > 0)
        .map((i) => ({
          itemName: i.itemName.trim(),
          quantity: Number(i.quantity) || 1,
          targetClass: i.targetClass.trim() || undefined,
          targetRole: i.targetRole as "" | "tank" | "healer" | "dps",
          note: i.note.trim() || undefined,
        })),
    });

    if (!res.ok) {
      setError(res.error ?? "Could not create consume template.");
      setPending(false);
      return;
    }

    setOpen(false);
    setName("");
    setItems([
      { itemName: "", quantity: "5", targetClass: "", targetRole: "", note: "" },
    ]);
    setPending(false);
    router.refresh();
  }

  async function handleConfirmDelete() {
    if (!deletingTemplate) return;
    const id = deletingTemplate.id;
    setBusyId(id);
    setError(null);
    const res = await deleteConsumeTemplateAction(guildId, id);
    if (!res.ok) {
      setError(res.error ?? "Could not delete template.");
    } else {
      router.refresh();
    }
    setBusyId(null);
    setDeletingTemplate(null);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-[#30d158]" />
          <div>
            <CardTitle>Consume Templates</CardTitle>
            <CardDescription>
              Reusable free-text consume presets per guild. Apply them to any
              raid in one click.
            </CardDescription>
          </div>
        </div>

        <AppClipDialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setError(null);
          }}
          eyebrow="Guild Consumes"
          title="New consume"
          accentWord="template."
          subtitle="Free-text item names, quantities, class/role targeting, and optional notes."
          trigger={
            <Button type="button" size="sm">
              <Plus className="h-3.5 w-3.5" />
              New template
            </Button>
          }
        >
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="consume-tpl-name">Template name</Label>
              <Input
                id="consume-tpl-name"
                required
                minLength={2}
                maxLength={80}
                placeholder="e.g. Hyjal Summit Progression"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Items</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        itemName: "",
                        quantity: "5",
                        targetClass: "",
                        targetRole: "",
                        note: "",
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add row
                </Button>
              </div>

              {items.map((row, idx) => (
                <div
                  key={idx}
                  className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#141419] p-3"
                >
                  <div className="grid grid-cols-12 gap-2">
                    <Input
                      className="col-span-8 h-9 text-xs"
                      required
                      placeholder="Item name (free text)"
                      value={row.itemName}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, itemName: e.target.value } : it,
                          ),
                        )
                      }
                    />
                    <Input
                      className="col-span-3 h-9 text-xs"
                      type="number"
                      min={1}
                      max={999}
                      required
                      value={row.quantity}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, quantity: e.target.value } : it,
                          ),
                        )
                      }
                    />
                    {items.length > 1 ? (
                      <button
                        type="button"
                        aria-label="Remove item"
                        onClick={() =>
                          setItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="col-span-1 flex h-9 items-center justify-center text-[#a1a1aa] hover:text-[#ff6961]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      className="h-8 text-xs"
                      placeholder="Class (blank = All)"
                      value={row.targetClass}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? { ...it, targetClass: e.target.value }
                              : it,
                          ),
                        )
                      }
                    />
                    <Select
                      className="h-8 text-xs"
                      value={row.targetRole}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? { ...it, targetRole: e.target.value }
                              : it,
                          ),
                        )
                      }
                    >
                      <option value="">All roles</option>
                      <option value="tank">Tank</option>
                      <option value="healer">Healer</option>
                      <option value="dps">DPS</option>
                    </Select>
                  </div>
                  <Input
                    className="h-8 text-xs"
                    placeholder="Optional note"
                    value={row.note}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((it, i) =>
                          i === idx ? { ...it, note: e.target.value } : it,
                        ),
                      )
                    }
                  />
                </div>
              ))}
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
      </CardHeader>

      <CardContent>
        {error && !open ? (
          <div className="mb-3">
            <ErrorBanner message={error} />
          </div>
        ) : null}

        {templates.length === 0 ? (
          <p className="text-xs text-[#6e6e76]">
            No consume templates created yet.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.07]">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                    {tpl.name}
                  </p>
                  <p className="mt-0.5 text-xs text-[#a1a1aa]">
                    {tpl.items
                      .map((i) => `${i.quantity}× ${i.itemName}`)
                      .join(" · ")}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busyId === tpl.id}
                  onClick={() => setDeletingTemplate(tpl)}
                >
                  <Trash2 className="h-3.5 w-3.5 text-[#ff6961]" />
                  Delete
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>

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
        busy={Boolean(deletingTemplate && busyId === deletingTemplate.id)}
        onConfirm={handleConfirmDelete}
      />
    </Card>
  );
}
