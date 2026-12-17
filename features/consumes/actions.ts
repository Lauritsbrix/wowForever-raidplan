"use server";

import { revalidatePath } from "next/cache";
import {
  createConsumeTemplateSchema,
  saveRaidConsumeRulesSchema,
  toggleConsumeCheckSchema,
  updateConsumeTemplateSchema,
} from "@/features/consumes/schemas";
import type { ActionResult } from "@/features/guilds/actions";
import {
  canManageConsumesAndReminders,
  type GuildRole,
} from "@/lib/auth/permissions";
import { requireAuthenticatedUser } from "@/lib/auth/session";

async function getMembership(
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

export async function createConsumeTemplateAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = createConsumeTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid consume template.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const payload = parsed.data.items.map((item) => ({
    itemName: item.itemName,
    quantity: item.quantity,
    targetClass: item.targetClass?.trim() || null,
    targetRole: item.targetRole || null,
    note: item.note?.trim() || null,
  }));

  const { data, error } = await supabase.rpc("create_consume_template", {
    p_guild_id: parsed.data.guildId,
    p_name: parsed.data.name,
    p_items_json: payload,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not create template." };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath(`/g/${membership.slug}/consumes`);
  return { ok: true, data: { id: (data as { id: string }).id } };
}

export async function updateConsumeTemplateAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = updateConsumeTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid consume template.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const payload = parsed.data.items.map((item) => ({
    itemName: item.itemName,
    quantity: item.quantity,
    targetClass: item.targetClass?.trim() || null,
    targetRole: item.targetRole || null,
    note: item.note?.trim() || null,
  }));

  const { data, error } = await supabase.rpc("update_consume_template", {
    p_guild_id: parsed.data.guildId,
    p_template_id: parsed.data.templateId,
    p_name: parsed.data.name,
    p_items_json: payload,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not update template." };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath(`/g/${membership.slug}/consumes`);
  return { ok: true, data: { id: (data as { id: string }).id } };
}

export async function deleteConsumeTemplateAction(
  guildId: string,
  templateId: string,
): Promise<ActionResult> {
  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const { error } = await supabase.rpc("delete_consume_template", {
    p_guild_id: guildId,
    p_template_id: templateId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/settings`);
  revalidatePath(`/g/${membership.slug}/consumes`);
  return { ok: true };
}

export async function saveRaidConsumeRulesAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = saveRaidConsumeRulesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid consume rules.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageConsumesAndReminders(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const payload = parsed.data.rules.map((item) => ({
    itemName: item.itemName,
    quantity: item.quantity,
    targetClass: item.targetClass?.trim() || null,
    targetRole: item.targetRole || null,
    note: item.note?.trim() || null,
  }));

  const { error } = await supabase.rpc("save_raid_consume_rules", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_rules_json: payload,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  revalidatePath(`/g/${membership.slug}/consumes`);
  return { ok: true };
}

export async function toggleConsumeCheckAction(
  input: unknown,
): Promise<ActionResult<{ checked: boolean }>> {
  const parsed = toggleConsumeCheckSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid checklist update." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const { data, error } = await supabase.rpc("toggle_raid_consume_check", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_item_key: parsed.data.itemKey,
    p_checked: parsed.data.checked,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  revalidatePath(`/g/${membership.slug}/consumes`);
  revalidatePath(`/g/${membership.slug}`);
  return { ok: true, data: { checked: Boolean(data) } };
}
