import { CharactersWorkspace } from "@/features/characters/characters-workspace";
import { loadGuildCharacters } from "@/features/characters/queries";
import { isBlizzardArmoryConfigured } from "@/lib/armory/provider";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Characters",
};

export default async function GuildCharactersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);
  const { characters, loadError } = await loadGuildCharacters(
    supabase,
    guild.id,
  );

  return (
    <CharactersWorkspace
      guildId={guild.id}
      defaultRegion={guild.region}
      currentUserId={user.id}
      currentUserRole={role}
      armoryConfigured={isBlizzardArmoryConfigured()}
      characters={characters}
      loadError={loadError}
    />
  );
}
