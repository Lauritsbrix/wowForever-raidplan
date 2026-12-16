"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppErrorBoundary({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div
        role="alert"
        className="w-full max-w-md rounded-[26px] border border-white/12 bg-[#16161a] p-6 text-center shadow-[0_28px_80px_-16px_rgba(0,0,0,0.85)]"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[#ff453a]/30 bg-[#ff453a]/10 text-[#ff6961]">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-lg font-bold tracking-[-0.02em] text-[#f5f5f7]">
          Something went wrong
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          An unexpected error occurred while loading this view. Your saved data
          is unaffected. Try again or return to your guild list.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Button type="button" onClick={reset}>
            <RotateCcw className="h-4 w-4" />
            Try again
          </Button>
          <Button asChild variant="secondary">
            <Link href="/guilds">Back to Guilds</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
