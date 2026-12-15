import { notFound } from "next/navigation";
import { loadRaidWorkspaceData } from "@/features/raids/queries";
import { RaidWorkspace } from "@/features/raids/raid-workspace";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Raid Workspace",
};

export default async function GuildRaidDetailPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);
  const workspace = await loadRaidWorkspaceData(
    supabase,
    guild.id,
    id,
    user.id,
    role,
  );

  if (!workspace) {
    notFound();
  }

  return (
    <RaidWorkspace
      guildId={guild.id}
      guildSlug={guild.slug}
      guildTimezone={guild.timezone}
      currentUserId={user.id}
      currentUserRole={role}
      workspace={workspace}
    />
  );
}
