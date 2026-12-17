import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock3,
  FlaskConical,
  RefreshCw,
  Settings,
  Swords,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { WowClassIcon, WowSpecIcon } from "@/components/ui/wow-icons";
import { OfficerNotificationsCard } from "@/features/blizzard-guild/officer-notifications-card";
import {
  loadBlizzardGuildSettings,
  loadOfficerNotifications,
} from "@/features/blizzard-guild/queries";
import { loadRaidConsumeData } from "@/features/consumes/queries";
import { isStaffRole } from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";
import {
  computeReadinessIndicator,
  resolvePersonalConsumes,
} from "@/lib/consumes/engine";
import { getWowClassColor } from "@/lib/wow/class-colors";
import { getRaidCatalogEntry, type RaidTypeId } from "@/lib/wow/raid-catalog";
import {
  resolveEffectiveSpecRole,
  type RaidRole,
} from "@/lib/wow/spec-roles";

function formatInTz(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(iso));
  }
}

function pickNextUpcomingRaid<T extends { start_at: string }>(
  raids: readonly T[],
): T | null {
  const cutoffMs = Date.now() - 4 * 60 * 60 * 1000;
  return (
    raids.find((r) => Date.parse(r.start_at) >= cutoffMs) ?? raids[0] ?? null
  );
}

function SignupStatusBadge({
  status,
}: {
  status: "going" | "tentative" | "declined" | null;
}) {
  if (status === "going") return <Badge variant="success">Going</Badge>;
  if (status === "tentative") return <Badge variant="warning">Tentative</Badge>;
  if (status === "declined") return <Badge variant="danger">Declined</Badge>;
  return <Badge variant="neutral">Not signed up</Badge>;
}

export default async function GuildOverviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);

  const isStaff = isStaffRole(role);

  const [
    { count: memberCount },
    { count: characterCount },
    { count: raidCount },
    pendingClaimsRes,
    officerNotifications,
    blizzardSettings,
    { data: myCharsData },
    { data: upcomingRaids },
  ] = await Promise.all([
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
    isStaff
      ? supabase
          .from("characters")
          .select("id, request_kind")
          .eq("guild_id", guild.id)
          .eq("claim_status", "pending")
      : Promise.resolve({ data: [] as { id: string; request_kind: string | null }[] }),
    isStaff
      ? loadOfficerNotifications(supabase, guild.id)
      : Promise.resolve([]),
    isStaff
      ? loadBlizzardGuildSettings(supabase, guild.id)
      : Promise.resolve(null),
    supabase
      .from("characters")
      .select(
        "id, name, surname, class_name, main_spec, main_role, off_spec, off_role, claim_status, request_kind",
      )
      .eq("guild_id", guild.id)
      .eq("user_id", user.id)
      .in("claim_status", ["approved", "pending"])
      .order("name", { ascending: true })
      .limit(6),
    supabase
      .from("raids")
      .select(
        "id, raid_type_id, name, start_at, signup_deadline, size, status, constraints_json",
      )
      .eq("guild_id", guild.id)
      .neq("status", "cancelled")
      .order("start_at", { ascending: true })
      .limit(6),
  ]);

  const myCharacters = myCharsData ?? [];
  const allUpcoming = upcomingRaids ?? [];
  const nextRaid = pickNextUpcomingRaid(allUpcoming);

  // Officer operational signals
  const pendingRows = pendingClaimsRes.data ?? [];
  const pendingInitialCount = pendingRows.filter(
    (r) => r.request_kind !== "main_change",
  ).length;
  const pendingMainChangeCount = pendingRows.filter(
    (r) => r.request_kind === "main_change",
  ).length;
  const raidsNeedingAttention = isStaff
    ? allUpcoming.filter((r) => r.status !== "published")
    : [];

  // Load current user's signup, published slot, and personal consumes for the next raid
  let mySignupStatus: "going" | "tentative" | "declined" | null = null;
  let mySignupCharName: string | null = null;
  let myPersonalConsumes: ReturnType<typeof resolvePersonalConsumes> = [];
  let myReadiness: ReturnType<typeof computeReadinessIndicator> | null = null;
  let effectiveClassName: string | null = null;
  let effectiveRole: RaidRole | null = null;
  let nextRaidGoingCount = 0;

  if (nextRaid) {
    const [mySignupRes, latestPublishedRes, consumeData, goingCountRes] =
      await Promise.all([
        supabase
          .from("raid_signups")
          .select(
            "status, character_id, signup_main_spec, signup_main_role, character:characters!fk_raid_signups_character_same_guild(name, surname, class_name, main_spec, main_role)",
          )
          .eq("guild_id", guild.id)
          .eq("raid_id", nextRaid.id)
          .eq("user_id", user.id)
          .maybeSingle(),
        supabase
          .from("raid_roster_versions")
          .select("id")
          .eq("guild_id", guild.id)
          .eq("raid_id", nextRaid.id)
          .eq("state", "published")
          .order("revision", { ascending: false })
          .limit(1)
          .maybeSingle(),
        loadRaidConsumeData(supabase, guild.id, nextRaid.id),
        supabase
          .from("raid_signups")
          .select("*", { count: "exact", head: true })
          .eq("guild_id", guild.id)
          .eq("raid_id", nextRaid.id)
          .eq("status", "going"),
      ]);

    nextRaidGoingCount = goingCountRes.count ?? 0;

    const signupRow = mySignupRes.data as {
      status: "going" | "tentative" | "declined";
      signup_main_spec?: string | null;
      signup_main_role?: RaidRole | null;
      character:
        | {
            name: string;
            surname: string;
            class_name: string;
            main_spec: string;
            main_role?: RaidRole | null;
          }
        | {
            name: string;
            surname: string;
            class_name: string;
            main_spec: string;
            main_role?: RaidRole | null;
          }[]
        | null;
    } | null;

    if (signupRow) {
      mySignupStatus = signupRow.status;
      const char = Array.isArray(signupRow.character)
        ? signupRow.character[0]
        : signupRow.character;
      if (char) {
        mySignupCharName = `${char.name} ${char.surname}`;
        if (signupRow.status !== "declined") {
          effectiveClassName = char.class_name;
          effectiveRole = resolveEffectiveSpecRole({
            confirmedRole: signupRow.signup_main_role ?? char.main_role ?? null,
            className: char.class_name,
            specName: signupRow.signup_main_spec ?? char.main_spec,
          });
        }
      }
    }

    if (latestPublishedRes.data?.id) {
      const { data: pubSlot } = await supabase
        .from("raid_slots")
        .select("assigned_spec, assigned_role, snapshot_json")
        .eq("guild_id", guild.id)
        .eq("version_id", latestPublishedRes.data.id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (pubSlot) {
        const snap = (pubSlot.snapshot_json ?? {}) as {
          class_name?: string;
          main_spec?: string;
        };
        effectiveClassName = snap.class_name ?? effectiveClassName;
        effectiveRole =
          (pubSlot.assigned_role as RaidRole | null) ??
          resolveEffectiveSpecRole({
            className: effectiveClassName,
            specName: pubSlot.assigned_spec ?? snap.main_spec ?? null,
          });
      }
    }

    if (effectiveClassName && effectiveRole) {
      myPersonalConsumes = resolvePersonalConsumes(consumeData.rules, {
        className: effectiveClassName,
        assignedRole: effectiveRole,
      });
      myReadiness = computeReadinessIndicator(
        myPersonalConsumes,
        new Set(consumeData.checksByUser[user.id] ?? []),
      );
    }
  }

  const nextCatalog = nextRaid
    ? getRaidCatalogEntry(nextRaid.raid_type_id as RaidTypeId)
    : null;

  return (
    <div className="space-y-5">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#f5f5f7]">
            {guild.name}
          </h1>
          <p className="mt-0.5 text-xs text-[#8a8a94]">
            {guild.region.toUpperCase()} · {guild.timezone} ·{" "}
            {memberCount ?? 1} members · {characterCount ?? 0} approved mains ·{" "}
            {raidCount ?? 0} active raids
          </p>
        </div>
        <RoleBadge role={role} />
      </div>

      {/* Officer Operational Overview Strip (Staff Only) */}
      {isStaff ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {/* Pending Claims & Main Changes */}
            <Link
              href={`/g/${guild.slug}/characters`}
              className={`rounded-2xl border p-3.5 transition-colors ${
                pendingRows.length > 0
                  ? "border-[#ff9f0a]/40 bg-[#ff9f0a]/[0.07] hover:bg-[#ff9f0a]/[0.11]"
                  : "border-white/[0.08] bg-[#141419] hover:border-white/15"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a94]">
                  Character Claims
                </span>
                <Swords
                  className={`h-4 w-4 ${pendingRows.length > 0 ? "text-[#ff9f0a]" : "text-[#8a8a94]"}`}
                />
              </div>
              <p className="mt-1 tabular-nums text-lg font-bold text-[#f5f5f7]">
                {pendingRows.length} pending
              </p>
              <p className="mt-0.5 text-[11px] text-[#a1a1aa]">
                {pendingInitialCount} new claim{pendingInitialCount === 1 ? "" : "s"} ·{" "}
                {pendingMainChangeCount} main change{pendingMainChangeCount === 1 ? "" : "s"}
              </p>
            </Link>

            {/* Raids Requiring Attention */}
            <Link
              href={
                raidsNeedingAttention[0]
                  ? `/g/${guild.slug}/raids/${raidsNeedingAttention[0].id}`
                  : `/g/${guild.slug}/raids`
              }
              className="rounded-2xl border border-white/[0.08] bg-[#141419] p-3.5 transition-colors hover:border-white/15"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a94]">
                  Raids Needing Roster
                </span>
                <Calendar className="h-4 w-4 text-[#0a84ff]" />
              </div>
              <p className="mt-1 tabular-nums text-lg font-bold text-[#f5f5f7]">
                {raidsNeedingAttention.length} unpublished
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[#a1a1aa]">
                {raidsNeedingAttention[0]
                  ? `Next: ${raidsNeedingAttention[0].name}`
                  : "All upcoming rosters published"}
              </p>
            </Link>

            {/* Blizzard Guild Sync Status */}
            <Link
              href={`/g/${guild.slug}/settings`}
              className={`rounded-2xl border p-3.5 transition-colors ${
                blizzardSettings?.integration?.lastSyncStatus === "error"
                  ? "border-[#ff453a]/40 bg-[#ff453a]/[0.07]"
                  : "border-white/[0.08] bg-[#141419] hover:border-white/15"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a94]">
                  Blizzard Guild Sync
                </span>
                {blizzardSettings?.integration?.lastSyncStatus === "error" ? (
                  <AlertTriangle className="h-4 w-4 text-[#ff6961]" />
                ) : blizzardSettings?.integration?.lastSyncStatus === "ok" ? (
                  <CheckCircle2 className="h-4 w-4 text-[#30d158]" />
                ) : (
                  <RefreshCw className="h-4 w-4 text-[#8a8a94]" />
                )}
              </div>
              <p className="mt-1 truncate text-sm font-bold text-[#f5f5f7]">
                {blizzardSettings?.integration
                  ? blizzardSettings.integration.guildName
                  : "Not connected"}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[#a1a1aa]">
                {blizzardSettings?.integration
                  ? `${blizzardSettings.eligibleMemberCount} eligible · ${blizzardSettings.integration.lastSyncStatus}`
                  : "Configure in Settings"}
              </p>
            </Link>
          </div>

          {/* Officer Actionable Notifications */}
          <OfficerNotificationsCard
            guildId={guild.id}
            guildSlug={guild.slug}
            notifications={officerNotifications}
            pendingClaimCount={pendingRows.length}
          />
        </div>
      ) : null}

      {/* Primary Player Focus Row: Next Upcoming Raid + Personal Consumes */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="flex flex-col justify-between lg:col-span-7">
          <CardHeader>
            <div className="min-w-0">
              <CardTitle>Next Upcoming Raid</CardTitle>
              <CardDescription>
                Your signup status, raid schedule, and direct workspace access.
              </CardDescription>
            </div>
            {nextRaid ? (
              <SignupStatusBadge status={mySignupStatus} />
            ) : (
              <Badge variant="neutral">None scheduled</Badge>
            )}
          </CardHeader>

          <CardContent className="space-y-3">
            {nextRaid ? (
              <div className="rounded-2xl border border-white/[0.08] bg-[#111115] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-base font-semibold text-[#f5f5f7]">
                    {nextRaid.name}
                  </p>
                  <Badge variant="admin" className="tabular-nums">
                    {nextCatalog?.name ?? nextRaid.raid_type_id} ·{" "}
                    {nextRaid.size}p ({nextRaidGoingCount} going)
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#a1a1aa]">
                  <span className="inline-flex items-center gap-1.5 text-[#f5f5f7]">
                    <Calendar className="h-3.5 w-3.5 text-[#0a84ff]" />
                    Starts {formatInTz(nextRaid.start_at, guild.timezone)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="h-3.5 w-3.5 text-[#8a8a94]" />
                    Deadline {formatInTz(nextRaid.signup_deadline, guild.timezone)}
                  </span>
                </div>
                {mySignupCharName ? (
                  <p className="mt-2 text-xs text-[#a1a1aa]">
                    Signed up with{" "}
                    <strong className="text-[#f5f5f7]">
                      {mySignupCharName}
                    </strong>
                    .
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-[#a1a1aa]">
                    You haven&apos;t signed up for this raid yet.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-[#a1a1aa]">
                No raids are scheduled for this guild yet. Visit Raids to
                schedule Barrow Deeps (10), Hyjal Summit (20), or Onyxia&apos;s
                Lair (40).
              </p>
            )}
          </CardContent>

          <CardFooter>
            <span className="text-xs text-[#8a8a94]">
              Times in {guild.timezone}
            </span>
            <Button asChild size="sm">
              <Link
                href={
                  nextRaid
                    ? `/g/${guild.slug}/raids/${nextRaid.id}`
                    : `/g/${guild.slug}/raids`
                }
              >
                {nextRaid ? "Open Raid Builder" : "View Raids"}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardFooter>
        </Card>

        <Card className="flex flex-col justify-between lg:col-span-5">
          <CardHeader>
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-[#30d158]" />
              <div>
                <CardTitle>Personal Consumes</CardTitle>
                <CardDescription>
                  {nextRaid
                    ? nextRaid.name
                    : "Synced privately with Discord /consumes"}
                </CardDescription>
              </div>
            </div>
            {myReadiness ? (
              <Badge
                variant={
                  myReadiness.status === "green"
                    ? "success"
                    : myReadiness.status === "yellow"
                      ? "warning"
                      : myReadiness.status === "red"
                        ? "danger"
                        : "neutral"
                }
                className="tabular-nums"
              >
                {myReadiness.totalCount > 0
                  ? `${myReadiness.checkedCount}/${myReadiness.totalCount}`
                  : "None"}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-[#a1a1aa]">
            {!nextRaid ? (
              <p>
                Your class and role consumes will appear here and in Discord{" "}
                <span className="font-mono">/consumes</span> once a raid is
                scheduled.
              </p>
            ) : !effectiveClassName ? (
              <p>
                Sign up for{" "}
                <strong className="text-[#f5f5f7]">{nextRaid.name}</strong> to
                see your personal consume checklist.
              </p>
            ) : !effectiveRole ? (
              <p>
                Your consume checklist appears once your raid role is confirmed.
              </p>
            ) : myPersonalConsumes.length === 0 ? (
              <p>
                No consume requirements apply to {effectiveClassName} (
                {effectiveRole.toUpperCase()}).
              </p>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {myPersonalConsumes.slice(0, 4).map((item) => (
                  <li
                    key={item.itemKey}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <span className="truncate font-medium text-[#f5f5f7]">
                      {item.quantity}× {item.itemName}
                    </span>
                    {item.notes.length > 0 ? (
                      <span className="truncate text-[11px] text-[#8a8a94]">
                        {item.notes[0]}
                      </span>
                    ) : null}
                  </li>
                ))}
                {myPersonalConsumes.length > 4 ? (
                  <li className="pt-2 text-[11px] text-[#8a8a94]">
                    +{myPersonalConsumes.length - 4} more items in Consumes
                    workspace
                  </li>
                ) : null}
              </ul>
            )}
          </CardContent>
          <CardFooter>
            <span className="text-xs text-[#8a8a94]">
              Synced with <span className="font-mono">/consumes</span>
            </span>
            <Button asChild size="sm" variant="secondary">
              <Link href={`/g/${guild.slug}/consumes`}>
                Open Consumes
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Second Row: Your Main Character + Quick Guild Links */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="flex flex-col justify-between lg:col-span-8">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Swords className="h-4 w-4 text-[#9d6bff]" />
              <div>
                <CardTitle>Your Character</CardTitle>
                <CardDescription>
                  Confirmed specializations &amp; roles in {guild.name}
                </CardDescription>
              </div>
            </div>
            <Button asChild size="sm" variant="secondary">
              <Link href={`/g/${guild.slug}/characters`}>Manage</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {myCharacters.length === 0 ? (
              <p className="text-xs text-[#a1a1aa]">
                No character claimed in this guild yet. Open Characters to claim
                your WoW Forever main and request officer approval.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.07]">
                {myCharacters.map((char) => (
                  <div
                    key={char.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <WowClassIcon className={char.class_name} size={18} />
                        <span className="truncate font-semibold text-[#f5f5f7]">
                          {char.name} {char.surname}
                        </span>
                        <span
                          className="shrink-0 text-[11px] font-medium"
                          style={{ color: getWowClassColor(char.class_name) }}
                        >
                          {char.class_name}
                        </span>
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#a1a1aa]">
                        <WowSpecIcon
                          className={char.class_name}
                          specName={char.main_spec}
                          size={13}
                        />
                        <span>
                          Main: {char.main_spec}
                          {char.main_role ? ` (${char.main_role.toUpperCase()})` : ""}
                        </span>
                        {char.off_spec ? (
                          <>
                            <span>·</span>
                            <WowSpecIcon
                              className={char.class_name}
                              specName={char.off_spec}
                              size={13}
                            />
                            <span>
                              Off: {char.off_spec}
                              {char.off_role ? ` (${char.off_role.toUpperCase()})` : ""}
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                    <Badge
                      variant={
                        char.claim_status === "approved"
                          ? "success"
                          : char.claim_status === "pending"
                            ? "warning"
                            : "danger"
                      }
                    >
                      {char.claim_status === "pending" &&
                      char.request_kind === "main_change"
                        ? "Main change pending"
                        : char.claim_status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="flex flex-col justify-between lg:col-span-4">
          <CardHeader>
            <div>
              <CardTitle>Guild Directory</CardTitle>
              <CardDescription>
                Members &amp; guild configuration
              </CardDescription>
            </div>
            <Users className="h-4 w-4 text-[#0a84ff]" />
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-white/[0.06] bg-[#111115] p-2.5 text-center">
              <p className="tabular-nums text-xl font-bold text-[#f5f5f7]">
                {memberCount ?? 1}
              </p>
              <p className="mt-0.5 text-[10px] text-[#8a8a94]">Members</p>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#111115] p-2.5 text-center">
              <p className="tabular-nums text-xl font-bold text-[#f5f5f7]">
                {characterCount ?? 0}
              </p>
              <p className="mt-0.5 text-[10px] text-[#8a8a94]">Mains</p>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#111115] p-2.5 text-center">
              <p className="tabular-nums text-xl font-bold text-[#f5f5f7]">
                {raidCount ?? 0}
              </p>
              <p className="mt-0.5 text-[10px] text-[#8a8a94]">Raids</p>
            </div>
          </CardContent>
          <CardFooter>
            <Button asChild size="sm" variant="secondary">
              <Link href={`/g/${guild.slug}/members`}>Members</Link>
            </Button>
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
