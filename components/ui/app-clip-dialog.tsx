"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface AppClipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow: string;
  title: string;
  accentWord?: string;
  subtitle?: string;
  footerMeta?: string;
  trigger?: React.ReactNode;
  children: React.ReactNode;
}

export function AppClipDialog({
  open,
  onOpenChange,
  eyebrow,
  title,
  accentWord,
  subtitle,
  footerMeta,
  trigger,
  children,
}: AppClipDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <Dialog.Trigger asChild>{trigger}</Dialog.Trigger> : null}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content
          className={cn(
            "fixed left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-[460px] -translate-x-1/2 overflow-hidden rounded-[26px] border border-white/12 bg-[#1c1c21] shadow-[0_28px_80px_-16px_rgba(0,0,0,0.9)] focus:outline-none",
            "bottom-3 sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          )}
        >
          {/* App Clip Hero Header */}
          <div className="app-clip-hero relative border-b border-white/[0.08] px-6 pb-5 pt-5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#b892ff]">
                {eyebrow}
              </span>
              <Dialog.Close
                aria-label="Close dialog"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-[#f5f5f7] transition-colors hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>

            <Dialog.Title className="mt-3 text-2xl font-bold leading-tight tracking-[-0.025em] text-[#f5f5f7]">
              {title}
              {accentWord ? (
                <>
                  {" "}
                  <span className="text-[#9d6bff]">{accentWord}</span>
                </>
              ) : null}
            </Dialog.Title>

            {subtitle ? (
              <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa]">
                {subtitle}
              </Dialog.Description>
            ) : (
              <Dialog.Description className="sr-only">
                {title}
              </Dialog.Description>
            )}
          </div>

          {/* Action Surface */}
          <div className="max-h-[70dvh] overflow-y-auto px-6 py-5">
            {children}
          </div>

          {footerMeta ? (
            <div className="border-t border-white/[0.07] bg-[#17171c] px-6 py-3 text-[11px] text-[#6e6e76]">
              {footerMeta}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
