import type { SupabaseClient } from "@supabase/supabase-js";
import type { GuildCharacterItem } from "@/features/characters/characters-workspace";

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

// characters has two FKs to profiles:
//   - characters_user_id_fkey (character owner)
//   - characters_claim_reviewed_by_fkey (staff reviewer)
// Always disambiguate explicitly for PostgREST to avoid HTTP 300 (PGRST201).
export const CHARACTERS_SELECT_QUERY =
  "id, user_id, region, character_slug, name, surname, level, class_name, race_name, faction, ruleset, main_spec, off_spec, observed_active_spec, observed_alt_spec, observed_spec_ambiguous, claim_status, sync_status, last_sync_error, fetched_at, owner:profiles!characters_user_id_fkey(display_name)";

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
  owner: { display_name: string } | { display_name: string }[] | null;
}

export interface LoadGuildCharactersResult {
  characters: GuildCharacterItem[];
  loadError: string | null;
}

export async function loadGuildCharacters(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
  nowMs = Date.now(),
): Promise<LoadGuildCharactersResult> {
  const { data, error } = await supabase
    .from("characters")
    .select(CHARACTERS_SELECT_QUERY)
    .eq("guild_id", guildId)
    .order("name", { ascending: true });

  if (error) {
    console.error("[characters] Failed to load guild characters", {
      code: error.code,
      message: error.message,
    });
    return {
      characters: [],
      loadError: `Could not load guild characters (${error.code ?? "DB_ERROR"}): ${error.message}`,
    };
  }

  const characters: GuildCharacterItem[] = (
    (data ?? []) as unknown as CharacterQueryRow[]
  ).map((row) => {
    const ownerProfile = Array.isArray(row.owner) ? row.owner[0] : row.owner;
    const fetchedMs = new Date(row.fetched_at).getTime();

    return {
      id: row.id,
      userId: row.user_id,
      ownerDisplayName: ownerProfile?.display_name ?? "Guild member",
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

  return { characters, loadError: null };
}
