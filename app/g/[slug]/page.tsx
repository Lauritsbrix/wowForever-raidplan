import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  Clock3,
  FileText,
  Settings,
  ShieldCheck,
  Swords,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RoleBadge } from "@/components/ui/role-badge";
import { StatusStepper } from "@/components/ui/status-stepper";
import { requireGuildContext } from "@/lib/auth/session";

export default async function GuildOverviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, guild, role } = await requireGuildContext(slug);

  const [{ count: memberCount }, { count: characterCount }, { count: raidCount }] =
    await Promise.all([
      supabase
        .from("guild_members")
        .select("*", { count: "exact", head: true })
        .eq("guild_id", guild.id),
      supabase
        .from("characters")
        .select("*", { count: "exact", head: true })
        .eq("guild_id", guild.id)
        .eq("claim_status", "approved"),
      supabase
        .from("raids")
        .select("*", { count: "exact", head: true })
        .eq("guild_id", guild.id)
        .neq("status", "cancelled"),
    ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#9d6bff]">
            Guild Workspace
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7] sm:text-3xl">
            {guild.name}
          </h1>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            {guild.region.toUpperCase()} · {guild.timezone}
          </p>
        </div>
        <RoleBadge role={role} />
      </div>

      {/* Top Row: Status Stepper Widget + Compact KPI Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Guild Setup & Rollout</CardTitle>
              <CardDescription>
                Phase 1 workspace isolation, Discord identity, and RBAC are active.
              </CardDescription>
            </div>
            <span className="shrink-0 text-xs font-medium text-[#30d158]">
              ● Active
            </span>
          </CardHeader>
          <CardContent className="pt-2">
            <StatusStepper
              steps={[
                { label: "Guild & RBAC", state: "complete" },
                { label: "Armory Sync", state: "complete" },
                { label: "Raid Draft", state: "complete" },
                { label: "Discord & Consumes", state: "current" },
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Guild Snapshot</CardTitle>
              <CardDescription>Members, characters &amp; active raids</CardDescription>
            </div>
            <Users className="h-4 w-4 text-[#0a84ff]" />
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2">
            <div>
              <p className="tabular-nums text-2xl font-bold tracking-[-0.03em] text-[#f5f5f7]">
                {memberCount ?? 1}
              </p>
              <p className="mt-0.5 text-[11px] text-[#6e6e76]">Members</p>
            </div>
            <div>
              <p className="tabular-nums text-2xl font-bold tracking-[-0.03em] text-[#f5f5f7]">
                {characterCount ?? 0}
              </p>
              <p className="mt-0.5 text-[11px] text-[#6e6e76]">Chars</p>
            </div>
            <div>
              <p className="tabular-nums text-2xl font-bold tracking-[-0.03em] text-[#f5f5f7]">
                {raidCount ?? 0}
              </p>
              <p className="mt-0.5 text-[11px] text-[#6e6e76]">Raids</p>
            </div>
          </CardContent>
          <CardFooter>
            <Button asChild size="sm" variant="secondary">
              <Link href={`/g/${guild.slug}/characters`}>
                <Swords className="h-3.5 w-3.5" />
                Chars
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href={`/g/${guild.slug}/raids`}>
                <Calendar className="h-3.5 w-3.5" />
                Raids
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Second Row: Notes Card + Quick Access */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ff9f0a]">
              <FileText className="h-4 w-4" />
              <span>Raid Rules & Catalog</span>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm font-semibold text-[#f5f5f7]">
              Fixed WoW Forever raid sizes
            </p>
            <p className="text-xs leading-relaxed text-[#a1a1aa]">
              Raid size automatically follows the selected raid from the approved
              catalog—five slots per group with deterministic, transparent drafting.
            </p>
            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.07] bg-[#111115] px-3.5">
              <div className="flex items-center justify-between py-2.5 text-xs">
                <span className="font-medium text-[#f5f5f7]">Barrow Deeps</span>
                <span className="tabular-nums text-[#a1a1aa]">10 players · 2 groups</span>
              </div>
              <div className="flex items-center justify-between py-2.5 text-xs">
                <span className="font-medium text-[#f5f5f7]">Hyjal Summit</span>
                <span className="tabular-nums text-[#a1a1aa]">20 players · 4 groups</span>
              </div>
              <div className="flex items-center justify-between py-2.5 text-xs">
                <span className="font-medium text-[#f5f5f7]">Onyxia&apos;s Lair</span>
                <span className="tabular-nums text-[#a1a1aa]">40 players · 8 groups</span>
              </div>
            </div>
          </CardContent>
          <CardFooter>
            <span className="inline-flex items-center gap-1.5">
              <Clock3 className="h-3.5 w-3.5" />
              {guild.timezone}
            </span>
            <Link
              href={`/g/${guild.slug}/raids`}
              className="font-medium text-[#0a84ff] hover:underline"
            >
              Open Raids →
            </Link>
          </CardFooter>
        </Card>

        <Card className="flex flex-col justify-between">
          <CardHeader>
            <div>
              <CardTitle>Governance & Settings</CardTitle>
              <CardDescription>
                Configure guild details, review the audit log, or transfer ownership.
              </CardDescription>
            </div>
            <ShieldCheck className="h-4 w-4 text-[#9d6bff]" />
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs text-[#a1a1aa]">
            <p>
              • <strong className="text-[#f5f5f7]">Owner:</strong> Assigns Admins &
              Officers, transfers ownership atomically, or deletes the guild.
            </p>
            <p>
              • <strong className="text-[#f5f5f7]">Admin / Officer:</strong> Creates
              and revokes invite links, removes raiders, and updates guild settings.
            </p>
            <p>
              • <strong className="text-[#f5f5f7]">Raider:</strong> Views guild
              workspace and manages personal characters and raid signups.
            </p>
          </CardContent>
          <CardFooter>
            <span>Guild preferences & audit trail</span>
            <Button asChild size="sm" variant="secondary">
              <Link href={`/g/${guild.slug}/settings`}>
                <Settings className="h-3.5 w-3.5" />
                Settings
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
