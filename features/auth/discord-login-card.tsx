"use client";

import * as React from "react";
import { Shield, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/states";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface DiscordLoginCardProps {
  configured: boolean;
  nextPath: string;
  initialError?: string;
}

export function DiscordLoginCard({
  configured,
  nextPath,
  initialError,
}: DiscordLoginCardProps) {
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError ?? null);

  async function handleDiscordSignIn() {
    if (!configured) {
      setError(
        "Supabase environment variables are not configured yet. Follow docs/infrastructure.md and .env.example to connect your Dev Supabase project.",
      );
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const callbackUrl = `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`;
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "discord",
        options: {
          redirectTo: callbackUrl,
        },
      });

      if (oauthError) {
        setError(oauthError.message);
        setLoading(false);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not start Discord sign-in.",
      );
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-[440px] overflow-hidden rounded-[26px] border border-white/12 bg-[#1c1c21] shadow-[0_32px_90px_-20px_rgba(0,0,0,0.95)]">
      {/* Two-part App Clip Hero Header */}
      <div className="app-clip-hero border-b border-white/[0.08] px-7 pb-6 pt-6">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#b892ff]">
            <Sparkles className="h-3.5 w-3.5" />
            WoW Forever
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-semibold text-[#a1a1aa]">
            Multi-Guild
          </span>
        </div>

        <h1 className="mt-5 text-[34px] font-bold leading-[1.06] tracking-[-0.03em] text-[#f5f5f7]">
          Schedule.
          <br />
          Draft.
          <br />
          <span className="text-[#9d6bff]">Raid.</span>
        </h1>

        <p className="mt-3 text-xs leading-relaxed text-[#a1a1aa]">
          Deterministic raid planning for Barrow Deeps (10), Hyjal Summit (20),
          and Onyxia&apos;s Lair (40).
        </p>
      </div>

      {/* Action Surface */}
      <div className="px-7 py-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-[-0.01em] text-[#f5f5f7]">
              Raid Manager
            </h2>
            <p className="mt-0.5 text-xs text-[#a1a1aa]">
              Sign in with your Discord account
            </p>
          </div>
          <Button
            type="button"
            onClick={handleDiscordSignIn}
            disabled={loading || !configured}
            size="md"
            className="shrink-0"
          >
            {loading ? "Redirecting…" : "Sign in"}
          </Button>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-[#a1a1aa]">
          Your guild access and memberships are anchored to your immutable
          Discord user ID. No bot installation is required to sign in.
        </p>

        {!configured ? (
          <div className="mt-4">
            <ErrorBanner
              title="Supabase Dev project not connected"
              message="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local (with Discord OAuth enabled in Supabase) to enable login."
            />
          </div>
        ) : null}

        {error ? (
          <div className="mt-4">
            <ErrorBanner title="Sign-in error" message={error} />
          </div>
        ) : null}
      </div>

      {/* Metadata Footer */}
      <div className="flex items-center justify-between border-t border-white/[0.07] bg-[#16161b] px-7 py-3 text-[11px] text-[#6e6e76]">
        <span className="inline-flex items-center gap-1.5">
          <Shield className="h-3.5 w-3.5 text-[#9d6bff]" />
          Web App · Guild Isolated via RLS
        </span>
        <span className="tabular-nums">Phase 1</span>
      </div>
    </div>
  );
}
