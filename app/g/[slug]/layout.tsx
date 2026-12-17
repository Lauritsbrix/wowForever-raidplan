import { GuildShell } from "@/components/layout/guild-shell";
import { signOutAction } from "@/features/auth/actions";
import { requireGuildContext } from "@/lib/auth/session";

function getUpcomingCutoffIso(): string {
  return new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
}

export default async function GuildLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, guild, role, profile } = await requireGuildContext(slug);

  const cutoffIso = getUpcomingCutoffIso();
  const { data: nextRaidRow } = await supabase
    .from("raids")
    .select("id, name, start_at, size")
    .eq("guild_id", guild.id)
    .neq("status", "cancelled")
    .gte("start_at", cutoffIso)
    .order("start_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  return (
    <GuildShell
      guild={guild}
      role={role}
      user={{
        displayName: profile.display_name,
        discordUserId: profile.discord_user_id,
      }}
      nextRaid={
        nextRaidRow
          ? {
              id: nextRaidRow.id,
              name: nextRaidRow.name,
              startAt: nextRaidRow.start_at,
              size: nextRaidRow.size,
            }
          : null
      }
      signOutAction={signOutAction}
    >
      {children}
    </GuildShell>
  );
}
