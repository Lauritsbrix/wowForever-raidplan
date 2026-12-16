"use client";

import * as React from "react";

export default function GlobalErrorBoundary({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="dark">
      <body className="flex min-h-dvh items-center justify-center bg-[#09090b] px-4 py-12 text-[#f5f5f7]">
        <div
          role="alert"
          className="w-full max-w-md rounded-[26px] border border-white/12 bg-[#16161a] p-6 text-center"
        >
          <h1 className="text-lg font-bold tracking-[-0.02em]">
            WoW Forever Raid Manager
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
            An unexpected application error occurred. Please reload or try again.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-5 inline-flex h-10 items-center justify-center rounded-full bg-[#0a84ff] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#2693ff]"
          >
            Reload view
          </button>
        </div>
      </body>
    </html>
  );
}
