import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { StatusStepper } from "@/components/ui/status-stepper";
import { DiscordLoginCard } from "@/features/auth/discord-login-card";
import { sanitizeNextPath } from "@/lib/auth/redirects";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = {
  title: "Sign In",
};

const RAID_CATALOG_SUMMARY = [
  { name: "Barrow Deeps", players: 10, groups: 2 },
  { name: "Hyjal Summit", players: 20, groups: 4 },
  { name: "Onyxia's Lair", players: 40, groups: 8 },
] as const;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const configured = isSupabaseConfigured();
  const nextPath = sanitizeNextPath(params.next, "/guilds");

  if (configured) {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      redirect(nextPath);
    }
  }

  const initialError =
    params.error === "auth_callback"
      ? "Discord sign-in could not be completed. Please try again."
      : params.error === "config"
        ? "Supabase credentials are not configured in this environment yet."
        : undefined;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col items-center justify-center gap-8 px-4 py-10 lg:flex-row lg:items-center lg:gap-12">
      {/* Left Widget Stack (iOS/App Clip mood) */}
      <section className="w-full max-w-[440px] space-y-4">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[#f5f5f7]">
                  WoW Forever Raid Manager
                </p>
                <p className="mt-0.5 text-xs text-[#ff9f0a]">
                  ● Deterministic Roster Engine
                </p>
              </div>
              <span className="text-[11px] font-medium text-[#6e6e76]">
                5 / group
              </span>
            </div>

            <StatusStepper
              className="mt-5"
              steps={[
                { label: "Signups", state: "complete" },
                { label: "Draft", state: "complete" },
                { label: "Publish", state: "current" },
                { label: "Remind", state: "upcoming" },
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6e6e76]">
              Supported Raid Catalog
            </p>
            <div className="mt-3 divide-y divide-white/[0.07]">
              {RAID_CATALOG_SUMMARY.map((raid) => (
                <div
                  key={raid.name}
                  className="flex items-center justify-between py-2.5 text-sm"
                >
                  <span className="font-medium text-[#f5f5f7]">{raid.name}</span>
                  <span className="tabular-nums text-xs text-[#a1a1aa]">
                    {raid.players} players · {raid.groups} groups
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Right App Clip Sign-in Card */}
      <section className="flex w-full justify-center lg:w-auto">
        <DiscordLoginCard
          configured={configured}
          nextPath={nextPath}
          initialError={initialError}
        />
      </section>
    </main>
  );
}
