"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, FlaskConical, Trash2 } from "lucide-react";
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
import { ErrorBanner } from "@/components/ui/states";
import { deleteConsumeTemplateAction } from "@/features/consumes/actions";
import type { ConsumeTemplateRecord } from "@/features/consumes/queries";

export function ConsumeTemplatesCard({
  guildId,
  guildSlug,
  templates,
}: {
  guildId: string;
  guildSlug: string;
  templates: ConsumeTemplateRecord[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [deletingTemplate, setDeletingTemplate] =
    React.useState<ConsumeTemplateRecord | null>(null);
  const [error, setError] = React.useState<string | null>(null);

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
              Create, edit in-place, duplicate, preview, and apply guild consume
              presets in the dedicated Consumes workspace.
            </CardDescription>
          </div>
        </div>

        <Button asChild size="sm">
          <Link href={`/g/${guildSlug}/consumes`}>
            Open Consumes Workspace
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      </CardHeader>

      <CardContent>
        {error ? (
          <div className="mb-3">
            <ErrorBanner message={error} />
          </div>
        ) : null}

        {templates.length === 0 ? (
          <p className="text-xs text-[#8a8a94]">
            No consume templates created yet. Open the Consumes workspace to
            build reusable templates.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.07]">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-semibold text-[#f5f5f7]">
                      {tpl.name}
                    </p>
                    <Badge variant="neutral" className="tabular-nums">
                      {tpl.items.length} items
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[#8a8a94]">
                    {tpl.items
                      .slice(0, 6)
                      .map((i) => `${i.quantity}× ${i.itemName}`)
                      .join(" · ")}
                    {tpl.items.length > 6 ? ` +${tpl.items.length - 6} more` : ""}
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
