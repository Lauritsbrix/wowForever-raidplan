import { cache } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { GuildRole } from "@/lib/auth/permissions";

export interface UserProfile {
  user_id: string;
  discord_user_id: string;
  display_name: string;
  avatar_url: string | null;
}

export interface GuildRecord {
  id: string;
  slug: string;
  name: string;
  region: string;
  timezone: string;
  owner_id: string;
  created_at: string;
}

export interface GuildMembershipContext {
  supabase: SupabaseClient;
  user: User;
  profile: UserProfile;
  guild: GuildRecord;
  role: GuildRole;
}

export function extractDiscordIdentity(user: User): {
  discordUserId: string;
  displayName: string;
  avatarUrl: string | null;
} {
  const discordIdentity = user.identities?.find(
    (identity) => identity.provider === "discord",
  );
  const identityData =
    (discordIdentity?.identity_data as Record<string, unknown> | undefined) ??
    {};
  const meta = (user.user_metadata as Record<string, unknown> | undefined) ?? {};

  const rawDiscordId =
    discordIdentity?.id ??
    identityData.provider_id ??
    identityData.sub ??
    meta.provider_id ??
    meta.sub;

  if (typeof rawDiscordId !== "string" || rawDiscordId.trim().length === 0) {
    throw new Error(
      "Missing immutable Discord user ID on authenticated session.",
    );
  }

  const rawName =
    meta.custom_claims &&
    typeof (meta.custom_claims as Record<string, unknown>).global_name ===
      "string"
      ? ((meta.custom_claims as Record<string, unknown>).global_name as string)
      : typeof meta.full_name === "string"
        ? meta.full_name
        : typeof meta.name === "string"
          ? meta.name
          : typeof identityData.full_name === "string"
            ? identityData.full_name
            : typeof identityData.name === "string"
              ? identityData.name
              : `Discord User ${rawDiscordId.slice(-4)}`;

  const avatarUrl =
    typeof meta.avatar_url === "string"
      ? meta.avatar_url
      : typeof identityData.avatar_url === "string"
        ? identityData.avatar_url
        : null;

  return {
    discordUserId: rawDiscordId.trim(),
    displayName: rawName.trim().slice(0, 80) || "Raider",
    avatarUrl,
  };
}

export async function syncUserProfile(
  supabase: SupabaseClient,
  user: User,
): Promise<UserProfile> {
  const identity = extractDiscordIdentity(user);

  const { data, error } = await supabase
    .from("profiles")
    .upsert(
      {
        user_id: user.id,
        discord_user_id: identity.discordUserId,
        display_name: identity.displayName,
        avatar_url: identity.avatarUrl,
      },
      { onConflict: "user_id" },
    )
    .select("user_id, discord_user_id, display_name, avatar_url")
    .single();

  if (error || !data) {
    throw new Error(
      `Failed to synchronize user profile: ${error?.message ?? "unknown error"}`,
    );
  }

  return data as UserProfile;
}

const loadAuthenticatedSession = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("user_id, discord_user_id, display_name, avatar_url")
    .eq("user_id", user.id)
    .maybeSingle();

  const profile = existingProfile
    ? (existingProfile as UserProfile)
    : await syncUserProfile(supabase, user);

  return { supabase, user, profile };
});

export async function requireAuthenticatedUser(nextPath?: string): Promise<{
  supabase: SupabaseClient;
  user: User;
  profile: UserProfile;
}> {
  if (!isSupabaseConfigured()) {
    redirect("/login?error=config");
  }

  const session = await loadAuthenticatedSession();

  if (!session) {
    const query = nextPath ? `?next=${encodeURIComponent(nextPath)}` : "";
    redirect(`/login${query}`);
  }

  return session;
}

const loadGuildMembershipBySlug = cache(async (slug: string) => {
  const { supabase, user, profile } = await requireAuthenticatedUser(
    `/g/${slug}`,
  );

  // Never trust slug for authorization: RLS restricts guilds to active memberships,
  // and we explicitly verify membership + role server-side using guild.id.
  const { data: guild } = await supabase
    .from("guilds")
    .select("id, slug, name, region, timezone, owner_id, created_at")
    .eq("slug", slug)
    .maybeSingle();

  if (!guild) {
    return null;
  }

  const { data: membership } = await supabase
    .from("guild_members")
    .select("role")
    .eq("guild_id", guild.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!membership) {
    return null;
  }

  return {
    supabase,
    user,
    profile,
    guild: guild as GuildRecord,
    role: membership.role as GuildRole,
  };
});

export async function requireGuildContext(
  slug: string,
  allowedRoles?: readonly GuildRole[],
): Promise<GuildMembershipContext> {
  const context = await loadGuildMembershipBySlug(slug);
  if (!context) {
    notFound();
  }

  if (allowedRoles && !allowedRoles.includes(context.role)) {
    notFound();
  }

  return context;
}
