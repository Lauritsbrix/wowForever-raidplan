import Link from "next/link";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/states";
import { InviteRedeemCard } from "@/features/guilds/invite-redeem-card";
import { syncUserProfile } from "@/lib/auth/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = {
  title: "Guild Invite",
};

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const decodedToken = decodeURIComponent(token);

  if (!isSupabaseConfigured()) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-4">
          <ErrorBanner
            title="Supabase not configured"
            message="Configure Dev Supabase credentials in .env.local before redeeming guild invites."
          />
          <Button asChild variant="secondary">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </div>
      </main>
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const nextUrl = `/invite/${encodeURIComponent(decodedToken)}`;
    return (
      <main className="flex min-h-dvh items-center justify-center px-4 py-10">
        <div className="w-full max-w-[440px] overflow-hidden rounded-[26px] border border-white/12 bg-[#1c1c21] shadow-[0_32px_90px_-20px_rgba(0,0,0,0.95)]">
          <div className="app-clip-hero border-b border-white/[0.08] px-7 pb-6 pt-6">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#b892ff]">
              <Link2 className="h-3.5 w-3.5" />
              Guild Invitation
            </span>
            <h1 className="mt-4 text-3xl font-bold leading-tight tracking-[-0.03em] text-[#f5f5f7]">
              Sign in to{" "}
              <span className="text-[#9d6bff]">accept.</span>
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[#a1a1aa]">
              Authenticate with Discord first. You will return directly to this
              invite link afterwards.
            </p>
          </div>
          <div className="flex items-center justify-between gap-4 px-7 py-6">
            <p className="text-xs text-[#a1a1aa]">
              Guild access requires a verified Discord account.
            </p>
            <Button asChild className="shrink-0">
              <Link href={`/login?next=${encodeURIComponent(nextUrl)}`}>
                Sign in
              </Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const profile = await syncUserProfile(supabase, user);

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <InviteRedeemCard
        token={decodedToken}
        userDisplayName={profile.display_name}
      />
    </main>
  );
}
