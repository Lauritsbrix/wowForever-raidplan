"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createGuildSchema,
  createInviteSchema,
  deleteGuildSchema,
  removeMemberSchema,
  transferOwnershipSchema,
  updateGuildSettingsSchema,
  updateMemberRoleSchema,
} from "@/features/guilds/schemas";
import {
  buildInviteUrl,
  generateInviteToken,
  hashInviteToken,
} from "@/lib/auth/invites";
import {
  canAssignPrivilegedRoles,
  canDeleteGuild,
  canInviteOrRemoveRaiders,
  canLeaveGuild,
  canManageGuildSettings,
  canRemoveTargetMember,
  canTransferOwnership,
  type GuildRole,
} from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { requireAuthenticatedUser } from "@/lib/auth/session";

export interface ActionResult<T = undefined> {
  ok: boolean;
  error?: string;
  data?: T;
}

async function getMemberRoleOrNull(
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

  if (!data) {
    return null;
  }

  const guildRelation = data.guilds as unknown as { slug: string } | { slug: string }[];
  const slug = Array.isArray(guildRelation)
    ? guildRelation[0]?.slug
    : guildRelation?.slug;

  if (!slug) {
    return null;
  }

  return { role: data.role as GuildRole, slug };
}

export async function createGuildAction(
  input: unknown,
): Promise<ActionResult<{ slug: string }>> {
  const parsed = createGuildSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid guild details.",
    };
  }

  const { supabase } = await requireAuthenticatedUser("/guilds");
  const { data, error } = await supabase.rpc("create_guild_with_owner", {
    p_name: parsed.data.name,
    p_slug: parsed.data.slug,
    p_region: parsed.data.region,
    p_timezone: parsed.data.timezone,
  });

  if (error || !data) {
    if (error?.code === "23505") {
      return {
        ok: false,
        error: "That guild slug is already taken. Choose another slug.",
      };
    }
    return {
      ok: false,
      error: error?.message ?? "Could not create guild.",
    };
  }

  revalidatePath("/guilds");
  return { ok: true, data: { slug: (data as { slug: string }).slug } };
}

export async function updateGuildSettingsAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = updateGuildSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid guild settings.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership || !canManageGuildSettings(membership.role)) {
    return {
      ok: false,
      error: "You do not have permission to update guild settings.",
    };
  }

  const { error } = await supabase.rpc("update_guild_settings", {
    p_guild_id: parsed.data.guildId,
    p_name: parsed.data.name,
    p_region: parsed.data.region,
    p_timezone: parsed.data.timezone,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath("/guilds");
  return { ok: true };
}

export async function createInviteAction(
  input: unknown,
): Promise<ActionResult<{ inviteUrl: string; expiresAt: string }>> {
  const parsed = createInviteSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid invite parameters.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const rate = checkRateLimit(`invite:create:${user.id}`, 10, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Too many invite links created. Try again in ${rate.retryAfterSeconds}s.`,
    };
  }

  const membership = await getMemberRoleOrNull(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership || !canInviteOrRemoveRaiders(membership.role)) {
    return {
      ok: false,
      error: "You do not have permission to create guild invites.",
    };
  }

  const rawToken = generateInviteToken();
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(
    Date.now() + parsed.data.expiresInHours * 60 * 60 * 1000,
  ).toISOString();
  const maxUses =
    typeof parsed.data.maxUses === "number" ? parsed.data.maxUses : null;

  const { error } = await supabase.rpc("create_guild_invite", {
    p_guild_id: parsed.data.guildId,
    p_token_hash: tokenHash,
    p_label: parsed.data.label ?? null,
    p_expires_at: expiresAt,
    p_max_uses: maxUses,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/members`);
  return {
    ok: true,
    data: {
      inviteUrl: buildInviteUrl(rawToken),
      expiresAt,
    },
  };
}

export async function revokeInviteAction(
  guildId: string,
  inviteId: string,
): Promise<ActionResult> {
  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(supabase, guildId, user.id);
  if (!membership || !canInviteOrRemoveRaiders(membership.role)) {
    return {
      ok: false,
      error: "You do not have permission to revoke invites.",
    };
  }

  const { error } = await supabase.rpc("revoke_guild_invite", {
    p_guild_id: guildId,
    p_invite_id: inviteId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/members`);
  return { ok: true };
}

export async function redeemInviteAction(
  rawToken: string,
): Promise<ActionResult<{ guildSlug: string; guildName: string; alreadyMember: boolean }>> {
  const trimmed = rawToken.trim();
  if (trimmed.length < 16 || trimmed.length > 128) {
    return { ok: false, error: "Invite link is malformed." };
  }

  const { supabase, user } = await requireAuthenticatedUser(
    `/invite/${encodeURIComponent(trimmed)}`,
  );

  const rate = checkRateLimit(`invite:redeem:${user.id}`, 12, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Too many invite attempts. Please wait ${rate.retryAfterSeconds}s.`,
    };
  }

  const tokenHash = hashInviteToken(trimmed);
  const { data, error } = await supabase.rpc("redeem_guild_invite", {
    p_token_hash: tokenHash,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.guild_slug !== "string") {
    return { ok: false, error: "Invite link could not be redeemed." };
  }

  revalidatePath("/guilds");
  revalidatePath(`/g/${row.guild_slug}/members`);

  return {
    ok: true,
    data: {
      guildSlug: row.guild_slug,
      guildName: row.guild_name,
      alreadyMember: Boolean(row.already_member),
    },
  };
}

export async function updateMemberRoleAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = updateMemberRoleSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid role update.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership || !canAssignPrivilegedRoles(membership.role)) {
    return {
      ok: false,
      error: "Only the guild owner can change member roles.",
    };
  }

  const { error } = await supabase.rpc("update_member_role", {
    p_guild_id: parsed.data.guildId,
    p_target_user_id: parsed.data.targetUserId,
    p_new_role: parsed.data.newRole,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/members`);
  revalidatePath(`/g/${membership.slug}/settings`);
  return { ok: true };
}

export async function removeMemberAction(input: unknown): Promise<ActionResult> {
  const parsed = removeMemberSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid member removal.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const { data: target } = await supabase
    .from("guild_members")
    .select("role")
    .eq("guild_id", parsed.data.guildId)
    .eq("user_id", parsed.data.targetUserId)
    .maybeSingle();

  if (
    !target ||
    !canRemoveTargetMember(
      membership.role,
      target.role as GuildRole,
      parsed.data.targetUserId === user.id,
    )
  ) {
    return {
      ok: false,
      error: "You do not have permission to remove this member.",
    };
  }

  const { error } = await supabase.rpc("remove_guild_member", {
    p_guild_id: parsed.data.guildId,
    p_target_user_id: parsed.data.targetUserId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/members`);
  return { ok: true };
}

export async function leaveGuildAction(guildId: string): Promise<ActionResult> {
  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(supabase, guildId, user.id);
  if (!membership) {
    return { ok: false, error: "You are not a member of this guild." };
  }

  if (!canLeaveGuild(membership.role)) {
    return {
      ok: false,
      error:
        "Guild owner cannot leave without transferring ownership or deleting the guild.",
    };
  }

  const { error } = await supabase.rpc("leave_guild", {
    p_guild_id: guildId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath("/guilds");
  redirect("/guilds");
}

export async function transferOwnershipAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = transferOwnershipSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid ownership transfer.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership || !canTransferOwnership(membership.role)) {
    return {
      ok: false,
      error: "Only the current guild owner can transfer ownership.",
    };
  }

  const { error } = await supabase.rpc("transfer_guild_ownership", {
    p_guild_id: parsed.data.guildId,
    p_new_owner_user_id: parsed.data.newOwnerUserId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/members`);
  revalidatePath(`/g/${membership.slug}/settings`);
  return { ok: true };
}

export async function deleteGuildAction(input: unknown): Promise<ActionResult> {
  const parsed = deleteGuildSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid confirmation.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMemberRoleOrNull(
    supabase,
    parsed.data.guildId,
    user.id,
  );
  if (!membership || !canDeleteGuild(membership.role)) {
    return {
      ok: false,
      error: "Only the guild owner can delete this guild.",
    };
  }

  const { error } = await supabase.rpc("delete_guild", {
    p_guild_id: parsed.data.guildId,
    p_confirm_name: parsed.data.confirmName,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath("/guilds");
  redirect("/guilds");
}
