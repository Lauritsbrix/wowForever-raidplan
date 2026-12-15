import { loadGuildRaidsAndTemplates } from "@/features/raids/queries";
import { RaidsListWorkspace } from "@/features/raids/raids-list-workspace";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Raids",
};

export default async function GuildRaidsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, guild, role } = await requireGuildContext(slug);
  const { raids, templates, loadError } = await loadGuildRaidsAndTemplates(
    supabase,
    guild.id,
  );

  return (
    <RaidsListWorkspace
      guildId={guild.id}
      guildSlug={guild.slug}
      guildTimezone={guild.timezone}
      currentUserRole={role}
      raids={raids}
      templates={templates}
      loadError={loadError}
    />
  );
}
