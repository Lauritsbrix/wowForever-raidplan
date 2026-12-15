import {
  CharactersWorkspace,
  type GuildCharacterItem,
} from "@/features/characters/characters-workspace";
import { isBlizzardArmoryConfigured } from "@/lib/armory/provider";
import { requireGuildContext } from "@/lib/auth/session";

export const metadata = {
  title: "Characters",
};

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

interface CharacterQueryRow {
  id: string;
  user_id: string;
  region: string;
  character_slug: string;
  name: string;
  surname: string;
  level: number | null;
  class_name: string;
  race_name: string | null;
  faction: string | null;
  ruleset: string | null;
  main_spec: string;
  off_spec: string | null;
  observed_active_spec: string | null;
  observed_alt_spec: string | null;
  observed_spec_ambiguous: boolean;
  claim_status: "pending" | "approved" | "rejected";
  sync_status: "ok" | "stale" | "error";
  last_sync_error: string | null;
  fetched_at: string;
  profiles: { display_name: string } | { display_name: string }[] | null;
}

async function loadGuildCharacters(
  supabase: Awaited<ReturnType<typeof requireGuildContext>>["supabase"],
  guildId: string,
): Promise<GuildCharacterItem[]> {
  const { data } = await supabase
    .from("characters")
    .select(
      "id, user_id, region, character_slug, name, surname, level, class_name, race_name, faction, ruleset, main_spec, off_spec, observed_active_spec, observed_alt_spec, observed_spec_ambiguous, claim_status, sync_status, last_sync_error, fetched_at, profiles(display_name)",
    )
    .eq("guild_id", guildId)
    .order("name", { ascending: true });

  const nowMs = Date.now();
  return ((data ?? []) as unknown as CharacterQueryRow[]).map((row) => {
    const profile = Array.isArray(row.profiles)
      ? row.profiles[0]
      : row.profiles;
    const fetchedMs = new Date(row.fetched_at).getTime();

    return {
      id: row.id,
      userId: row.user_id,
      ownerDisplayName: profile?.display_name ?? "Guild member",
      region: row.region,
      characterSlug: row.character_slug,
      name: row.name,
      surname: row.surname,
      level: row.level,
      className: row.class_name,
      raceName: row.race_name,
      faction: row.faction,
      ruleset: row.ruleset,
      mainSpec: row.main_spec,
      offSpec: row.off_spec,
      observedActiveSpec: row.observed_active_spec,
      observedAltSpec: row.observed_alt_spec,
      observedSpecAmbiguous: row.observed_spec_ambiguous,
      claimStatus: row.claim_status,
      syncStatus: row.sync_status,
      isStale: nowMs - fetchedMs > STALE_THRESHOLD_MS,
      lastSyncError: row.last_sync_error,
      fetchedAt: row.fetched_at,
    };
  });
}

export default async function GuildCharactersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { supabase, user, guild, role } = await requireGuildContext(slug);
  const characters = await loadGuildCharacters(supabase, guild.id);

  return (
    <CharactersWorkspace
      guildId={guild.id}
      defaultRegion={guild.region}
      currentUserId={user.id}
      currentUserRole={role}
      armoryConfigured={isBlizzardArmoryConfigured()}
      characters={characters}
    />
  );
}
