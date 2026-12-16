import {
  loadSyncedRosterCandidates,
} from "@/features/blizzard-guild/queries";
import {
  CharactersWorkspace,
  type GuildMemberOption,
} from "@/features/characters/characters-workspace";
import { loadGuildCharacters } from "@/features/characters/queries";
import { isBlizzardArmoryConfigured } from "@/lib/armory/provider";
import { isStaffRole } from "@/lib/auth/permissions";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Characters",
};

interface MemberRow {
  user_id: string;
  profiles:
    | { display_name: string; discord_user_id: string }
    | { display_name: string; discord_user_id: string }[]
    | null;
}

export default async function GuildCharactersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);
  const staff = isStaffRole(role);

  const [{ characters, loadError }, syncedRoster, membersRes] =
    await Promise.all([
      loadGuildCharacters(supabase, guild.id),
      loadSyncedRosterCandidates(supabase, guild.id),
      staff
        ? supabase
            .from("guild_members")
            .select("user_id, profiles!inner(display_name, discord_user_id)")
            .eq("guild_id", guild.id)
        : Promise.resolve({ data: [] }),
    ]);

  const guildMembers: GuildMemberOption[] = (
    (membersRes.data ?? []) as unknown as MemberRow[]
  ).map((row) => {
    const p = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      userId: row.user_id,
      displayName: p?.display_name ?? "Member",
      discordUserId: p?.discord_user_id ?? "",
    };
  });

  return (
    <CharactersWorkspace
      guildId={guild.id}
      defaultRegion={guild.region}
      currentUserId={user.id}
      currentUserRole={role}
      armoryConfigured={isBlizzardArmoryConfigured()}
      characters={characters}
      loadError={loadError}
      blizzardIntegration={syncedRoster.integration}
      blizzardRanks={syncedRoster.ranks}
      syncedRosterMembers={syncedRoster.members}
      guildMembers={guildMembers}
    />
  );
}
