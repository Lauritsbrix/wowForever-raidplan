import {
  MembersWorkspace,
  type InviteItem,
  type MemberItem,
} from "@/features/guilds/members-workspace";
import { canInviteOrRemoveRaiders, type GuildRole } from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Members",
};

interface MemberQueryRow {
  user_id: string;
  role: GuildRole;
  joined_at: string;
  profiles:
    | {
        display_name: string;
        discord_user_id: string;
      }
    | {
        display_name: string;
        discord_user_id: string;
      }[]
    | null;
}

const ROLE_ORDER: Record<GuildRole, number> = {
  owner: 0,
  admin: 1,
  officer: 2,
  raider: 3,
};

async function loadStaffInvites(
  supabase: Awaited<ReturnType<typeof requireGuildContext>>["supabase"],
  guildId: string,
): Promise<InviteItem[]> {
  const { data: rawInvites } = await supabase
    .from("guild_invites")
    .select("id, label, expires_at, revoked_at, max_uses, use_count, created_at")
    .eq("guild_id", guildId)
    .order("created_at", { ascending: false })
    .limit(25);

  const nowMs = Date.now();
  return (rawInvites ?? []).map((inv) => ({
    id: inv.id,
    label: inv.label,
    expiresAt: inv.expires_at,
    isExpired: new Date(inv.expires_at).getTime() <= nowMs,
    revokedAt: inv.revoked_at,
    maxUses: inv.max_uses,
    useCount: inv.use_count,
    createdAt: inv.created_at,
  }));
}

export default async function GuildMembersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);

  const { data: rawMembers } = await supabase
    .from("guild_members")
    .select(
      "user_id, role, joined_at, profiles!inner(display_name, discord_user_id)",
    )
    .eq("guild_id", guild.id);

  const members: MemberItem[] = ((rawMembers ?? []) as unknown as MemberQueryRow[])
    .map((row) => {
      const profile = Array.isArray(row.profiles)
        ? row.profiles[0]
        : row.profiles;
      return {
        userId: row.user_id,
        role: row.role,
        joinedAt: row.joined_at,
        displayName: profile?.display_name ?? "Unknown Member",
        discordUserId: profile?.discord_user_id ?? "—",
      };
    })
    .sort((a, b) => {
      const roleDiff = ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
      if (roleDiff !== 0) return roleDiff;
      return a.displayName.localeCompare(b.displayName);
    });

  const invites = canInviteOrRemoveRaiders(role)
    ? await loadStaffInvites(supabase, guild.id)
    : [];

  return (
    <MembersWorkspace
      guildId={guild.id}
      guildName={guild.name}
      currentUserId={user.id}
      currentUserRole={role}
      members={members}
      invites={invites}
    />
  );
}
