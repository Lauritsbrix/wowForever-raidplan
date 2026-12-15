import Link from "next/link";
import { ArrowRight, Globe2, LogOut, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RoleBadge } from "@/components/ui/role-badge";
import { EmptyStateCard } from "@/components/ui/states";
import { signOutAction } from "@/features/auth/actions";
import { CreateGuildModal } from "@/features/guilds/create-guild-modal";
import type { GuildRole } from "@/lib/auth/permissions";
import { requireAuthenticatedUser } from "@/lib/auth/session";

export const metadata = {
  title: "Your Guilds",
};

interface MembershipRow {
  role: GuildRole;
  joined_at: string;
  guilds: {
    id: string;
    slug: string;
    name: string;
    region: string;
    timezone: string;
  } | null;
}

export default async function GuildsPage() {
  const { supabase, user, profile } = await requireAuthenticatedUser("/guilds");

  const { data } = await supabase
    .from("guild_members")
    .select("role, joined_at, guilds!inner(id, slug, name, region, timezone)")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: false });

  const memberships = ((data ?? []) as unknown as MembershipRow[]).filter(
    (row) => row.guilds !== null,
  );

  return (
    <main className="mx-auto min-h-dvh w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9d6bff]">
            WoW Forever Raid Manager
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7] sm:text-3xl">
            Your Guilds
          </h1>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            Signed in as{" "}
            <span className="font-medium text-[#f5f5f7]">
              {profile.display_name}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <CreateGuildModal />
          <form action={signOutAction}>
            <Button type="submit" variant="secondary" size="md">
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </form>
        </div>
      </header>

      {/* Guild Grid */}
      <section className="mt-8">
        {memberships.length === 0 ? (
          <EmptyStateCard
            icon={<Shield className="h-5 w-5 text-[#9d6bff]" />}
            title="No guilds yet"
            description="Create a new guild workspace as Owner, or open an invite link shared by your guild officers."
            action={<CreateGuildModal triggerLabel="Create your first guild" />}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {memberships.map((item) => {
              const guild = item.guilds!;
              return (
                <Card
                  key={guild.id}
                  className="flex flex-col justify-between transition-colors hover:border-white/15"
                >
                  <CardHeader>
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#9d6bff]/30 to-[#0a84ff]/20 ring-1 ring-white/10">
                        <Shield className="h-5 w-5 text-[#c7a8ff]" />
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="truncate">{guild.name}</CardTitle>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-[#6e6e76]">
                          /g/{guild.slug}
                        </p>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <RoleBadge role={item.role} />
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-[#a1a1aa]">
                        <Globe2 className="h-3 w-3" />
                        {guild.region.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-xs text-[#6e6e76]">
                      Timezone: {guild.timezone}
                    </p>
                  </CardContent>

                  <CardFooter>
                    <span className="text-[11px] text-[#6e6e76]">
                      Workspace ready
                    </span>
                    <Button asChild size="sm">
                      <Link href={`/g/${guild.slug}`}>
                        Open
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
