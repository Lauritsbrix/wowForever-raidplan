import { ConsumesWorkspace } from "@/features/consumes/consumes-workspace";
import { loadGuildConsumesWorkspaceData } from "@/features/consumes/queries";
import { canManageConsumesAndReminders } from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Consumes",
};

export default async function GuildConsumesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);
  const isStaff = canManageConsumesAndReminders(role);

  const data = await loadGuildConsumesWorkspaceData(
    supabase,
    guild.id,
    user.id,
    isStaff,
  );

  return (
    <ConsumesWorkspace
      guildId={guild.id}
      guildSlug={guild.slug}
      guildTimezone={guild.timezone}
      isStaff={isStaff}
      upcomingRaids={data.upcomingRaids}
      templates={data.templates}
      knownItemNames={data.knownItemNames}
      loadError={data.loadError}
    />
  );
}
