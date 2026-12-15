import {
  SettingsWorkspace,
  type AuditItem,
  type TransferCandidate,
} from "@/features/guilds/settings-workspace";
import {
  canTransferOwnership,
  canViewAuditLog,
  type GuildRole,
} from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Settings",
};

interface MemberCandidateRow {
  user_id: string;
  role: GuildRole;
  profiles: { display_name: string } | { display_name: string }[] | null;
}

interface AuditQueryRow {
  id: string;
  action: string;
  entity_type: string;
  created_at: string;
  profiles: { display_name: string } | { display_name: string }[] | null;
}

export default async function GuildSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);

  let transferCandidates: TransferCandidate[] = [];
  if (canTransferOwnership(role)) {
    const { data: rawCandidates } = await supabase
      .from("guild_members")
      .select("user_id, role, profiles!inner(display_name)")
      .eq("guild_id", guild.id)
      .neq("user_id", user.id);

    transferCandidates = (
      (rawCandidates ?? []) as unknown as MemberCandidateRow[]
    ).map((row) => {
      const profile = Array.isArray(row.profiles)
        ? row.profiles[0]
        : row.profiles;
      return {
        userId: row.user_id,
        role: row.role,
        displayName: profile?.display_name ?? "Member",
      };
    });
  }

  let auditLogs: AuditItem[] = [];
  if (canViewAuditLog(role)) {
    const { data: rawAudit } = await supabase
      .from("audit_log")
      .select("id, action, entity_type, created_at, profiles(display_name)")
      .eq("guild_id", guild.id)
      .order("created_at", { ascending: false })
      .limit(20);

    auditLogs = ((rawAudit ?? []) as unknown as AuditQueryRow[]).map((row) => {
      const profile = Array.isArray(row.profiles)
        ? row.profiles[0]
        : row.profiles;
      return {
        id: row.id,
        action: row.action,
        entityType: row.entity_type,
        createdAt: row.created_at,
        actorName: profile?.display_name ?? "Former member",
      };
    });
  }

  return (
    <SettingsWorkspace
      guild={guild}
      currentUserRole={role}
      transferCandidates={transferCandidates}
      auditLogs={auditLogs}
    />
  );
}
