"use client";

import * as React from "react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Button } from "@/components/ui/button";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: string;
  title: string;
  accentWord?: string;
  description: string;
  confirmLabel: string;
  confirmVariant?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  eyebrow = "Confirm Action",
  title,
  accentWord,
  description,
  confirmLabel,
  confirmVariant = "danger",
  busy = false,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <AppClipDialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      eyebrow={eyebrow}
      title={title}
      accentWord={accentWord}
      subtitle={description}
    >
      <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant={confirmVariant}
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? "Working…" : confirmLabel}
        </Button>
      </div>
    </AppClipDialog>
  );
}
