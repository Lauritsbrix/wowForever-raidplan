"use server";

import { revalidatePath } from "next/cache";
import {
  characterActionTargetSchema,
  previewCharacterSchema,
  registerCharacterSchema,
  reviewClaimSchema,
  updateCharacterSpecsSchema,
} from "@/features/characters/schemas";
import type { ActionResult } from "@/features/guilds/actions";
import {
  defaultArmoryProvider,
  type ArmoryRegion,
  type RefreshedArmoryCharacter,
} from "@/lib/armory/provider";
import { parseCharacterIdentifier } from "@/lib/armory/spec-detection";
import { isStaffRole, type GuildRole } from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { requireAuthenticatedUser } from "@/lib/auth/session";

async function getActiveMembership(
  supabase: Awaited<ReturnType<typeof requireAuthenticatedUser>>["supabase"],
  guildId: string,
  userId: string,
): Promise<{ role: GuildRole; slug: string } | null> {
  const { data } = await supabase
    .from("guild_members")
    .select("role, guilds!inner(slug)")
    .eq("guild_id", guildId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;
  const rel = data.guilds as unknown as { slug: string } | { slug: string }[];
  const slug = Array.isArray(rel) ? rel[0]?.slug : rel?.slug;
  if (!slug) return null;
  return { role: data.role as GuildRole, slug };
}

export async function previewArmoryCharacterAction(
  input: unknown,
): Promise<ActionResult<RefreshedArmoryCharacter>> {
  const parsed = previewCharacterSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid character lookup.",
    };
  }

  const identifier = parseCharacterIdentifier(
    parsed.data.firstName,
    parsed.data.surname,
  );
  if (!identifier.ok) {
    return { ok: false, error: identifier.error };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getActiveMembership(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const rate = checkRateLimit(`armory:preview:${user.id}`, 15, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Too many Armory lookups. Please wait ${rate.retryAfterSeconds}s.`,
    };
  }

  const lookup = await defaultArmoryProvider.refreshCharacter({
    region: parsed.data.region,
    characterSlug: identifier.slug,
  });

  if (!lookup.ok) {
    return { ok: false, error: lookup.message };
  }

  return { ok: true, data: lookup.data };
}

export async function registerCharacterAction(
  input: unknown,
): Promise<ActionResult<{ id: string; claimStatus: string }>> {
  const parsed = registerCharacterSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid character registration.",
    };
  }

  const identifier = parseCharacterIdentifier(
    parsed.data.firstName,
    parsed.data.surname,
  );
  if (!identifier.ok) {
    return { ok: false, error: identifier.error };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getActiveMembership(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const rate = checkRateLimit(`armory:register:${user.id}`, 10, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Too many character import attempts. Please wait ${rate.retryAfterSeconds}s.`,
    };
  }

  // Always fetch authoritative character data server-side before saving
  const refreshed = await defaultArmoryProvider.refreshCharacter({
    region: parsed.data.region,
    characterSlug: identifier.slug,
  });

  if (!refreshed.ok) {
    return { ok: false, error: refreshed.message };
  }

  const char = refreshed.data;
  const cleanOffSpec =
    parsed.data.offSpec && parsed.data.offSpec.trim().length > 0
      ? parsed.data.offSpec.trim()
      : null;

  const { data, error } = await supabase.rpc("register_guild_character", {
    p_guild_id: parsed.data.guildId,
    p_external_id: char.externalId,
    p_region: char.region,
    p_character_slug: char.characterSlug,
    p_name: char.name,
    p_surname: char.surname,
    p_level: char.level,
    p_class_name: char.className,
    p_race_name: char.raceName,
    p_faction: char.faction,
    p_armory_guild_name: char.armoryGuildName,
    p_ruleset: char.ruleset,
    p_main_spec: parsed.data.mainSpec.trim(),
    p_off_spec: cleanOffSpec,
    p_observed_active_spec: char.observedActiveSpec,
    p_observed_alt_spec: char.observedAltSpec,
    p_observed_spec_ambiguous: char.observedSpecAmbiguous,
    p_specializations_json: char.specializationsSnapshot,
  });

  if (error || !data) {
    if (error?.code === "23505") {
      return {
        ok: false,
        error:
          "This character is already claimed in this guild. Ask an officer to resolve any claim conflict.",
      };
    }
    return {
      ok: false,
      error: error?.message ?? "Could not register character.",
    };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/characters`);

  const row = data as { id: string; claim_status: string };
  return { ok: true, data: { id: row.id, claimStatus: row.claim_status } };
}

export async function refreshCharacterAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = characterActionTargetSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid character refresh request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getActiveMembership(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const rate = checkRateLimit(`armory:refresh:${user.id}`, 15, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Too many refresh requests. Please wait ${rate.retryAfterSeconds}s.`,
    };
  }

  const { data: existing } = await supabase
    .from("characters")
    .select("id, user_id, region, character_slug")
    .eq("id", parsed.data.characterId)
    .eq("guild_id", parsed.data.guildId)
    .maybeSingle();

  if (!existing) {
    return { ok: false, error: "Character not found." };
  }

  if (existing.user_id !== user.id && !isStaffRole(membership.role)) {
    return {
      ok: false,
      error: "You do not have permission to refresh this character.",
    };
  }

  const refreshed = await defaultArmoryProvider.refreshCharacter({
    region: existing.region as ArmoryRegion,
    characterSlug: existing.character_slug,
  });

  if (!refreshed.ok) {
    // Preserve existing character data, fetched_at, confirmed specs, and previous snapshots
    await supabase.rpc("record_character_sync_failure", {
      p_guild_id: parsed.data.guildId,
      p_character_id: parsed.data.characterId,
      p_error_message: refreshed.message,
    });
    revalidatePath(`/g/${membership.slug}/characters`);
    return {
      ok: false,
      error: `${refreshed.message} Previous character snapshot was preserved.`,
    };
  }

  const char = refreshed.data;
  const { error } = await supabase.rpc("record_character_sync_success", {
    p_guild_id: parsed.data.guildId,
    p_character_id: parsed.data.characterId,
    p_name: char.name,
    p_surname: char.surname,
    p_level: char.level,
    p_class_name: char.className,
    p_race_name: char.raceName,
    p_faction: char.faction,
    p_armory_guild_name: char.armoryGuildName,
    p_ruleset: char.ruleset,
    p_observed_active_spec: char.observedActiveSpec,
    p_observed_alt_spec: char.observedAltSpec,
    p_observed_spec_ambiguous: char.observedSpecAmbiguous,
    p_specializations_json: char.specializationsSnapshot,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/characters`);
  return { ok: true };
}

export async function updateCharacterSpecsAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = updateCharacterSpecsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid spec update.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getActiveMembership(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const cleanOffSpec =
    parsed.data.offSpec && parsed.data.offSpec.trim().length > 0
      ? parsed.data.offSpec.trim()
      : null;

  const { error } = await supabase.rpc("update_character_specs", {
    p_guild_id: parsed.data.guildId,
    p_character_id: parsed.data.characterId,
    p_main_spec: parsed.data.mainSpec.trim(),
    p_off_spec: cleanOffSpec,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/characters`);
  return { ok: true };
}

export async function reviewCharacterClaimAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = reviewClaimSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid claim review request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getActiveMembership(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership || !isStaffRole(membership.role)) {
    return {
      ok: false,
      error: "Only guild officers, admins, or the owner can review claims.",
    };
  }

  const { error } = await supabase.rpc("review_character_claim", {
    p_guild_id: parsed.data.guildId,
    p_character_id: parsed.data.characterId,
    p_decision: parsed.data.decision,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/characters`);
  return { ok: true };
}

export async function deleteCharacterAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = characterActionTargetSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid delete request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getActiveMembership(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const { error } = await supabase.rpc("delete_guild_character", {
    p_guild_id: parsed.data.guildId,
    p_character_id: parsed.data.characterId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/characters`);
  return { ok: true };
}
