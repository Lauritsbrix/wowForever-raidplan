"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/states";
import { redeemInviteAction } from "@/features/guilds/actions";

export function InviteRedeemCard({
  token,
  userDisplayName,
}: {
  token: string;
  userDisplayName: string;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [joined, setJoined] = React.useState<{
    guildName: string;
    guildSlug: string;
    alreadyMember: boolean;
  } | null>(null);

  async function handleAccept() {
    setPending(true);
    setError(null);

    const result = await redeemInviteAction(token);
    if (!result.ok || !result.data) {
      setError(result.error ?? "Invite could not be accepted.");
      setPending(false);
      return;
    }

    setJoined(result.data);
    setPending(false);
    router.push(`/g/${result.data.guildSlug}`);
    router.refresh();
  }

  return (
    <div className="w-full max-w-[440px] overflow-hidden rounded-[26px] border border-white/12 bg-[#1c1c21] shadow-[0_32px_90px_-20px_rgba(0,0,0,0.95)]">
      <div className="app-clip-hero border-b border-white/[0.08] px-7 pb-6 pt-6">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#b892ff]">
          <Link2 className="h-3.5 w-3.5" />
          Guild Invitation
        </span>
        <h1 className="mt-4 text-3xl font-bold leading-tight tracking-[-0.03em] text-[#f5f5f7]">
          Join your{" "}
          <span className="text-[#9d6bff]">raid team.</span>
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
          Signed in as <span className="font-medium text-[#f5f5f7]">{userDisplayName}</span>.
          Accepting grants the Raider role inside this guild workspace.
        </p>
      </div>

      <div className="space-y-4 px-7 py-6">
        {joined ? (
          <div className="flex items-start gap-3 rounded-2xl border border-[#30d158]/30 bg-[#30d158]/10 p-4 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#30d158]" />
            <div>
              <p className="font-semibold text-[#f5f5f7]">
                {joined.alreadyMember
                  ? `Already a member of ${joined.guildName}`
                  : `Joined ${joined.guildName}`}
              </p>
              <p className="mt-1 text-xs text-[#a1a1aa]">
                Redirecting you to the guild workspace…
              </p>
            </div>
          </div>
        ) : null}

        {error ? <ErrorBanner title="Invite unavailable" message={error} /> : null}

        <div className="flex items-center justify-between gap-3">
          <Button variant="secondary" asChild>
            <Link href="/guilds">My guilds</Link>
          </Button>
          <Button type="button" onClick={handleAccept} disabled={pending || !!joined}>
            {pending ? "Joining…" : "Accept invite"}
          </Button>
        </div>
      </div>

      <div className="border-t border-white/[0.07] bg-[#16161b] px-7 py-3 text-[11px] text-[#6e6e76]">
        Expiring, revocable guild invite · Validated server-side
      </div>
    </div>
  );
}
