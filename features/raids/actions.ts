"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/features/guilds/actions";
import { loadRaidWorkspaceData } from "@/features/raids/queries";
import {
  createRaidSchema,
  createRaidTemplateSchema,
  raidRevisionActionSchema,
  saveDraftRosterSchema,
  saveRaidGroupBlueprintSchema,
  toRaidConstraintsJson,
  updateRaidSchema,
  upsertSignupSchema,
} from "@/features/raids/schemas";
import {
  canDraftAndPublish,
  canManageRaids,
  type GuildRole,
} from "@/lib/auth/permissions";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import {
  draftRaidRoster,
  type BenchEntry,
  type DraftLockedSlot,
  type DraftRosterSlot,
  type ManualPlacementConflict,
  type UnmetRequirement,
} from "@/lib/draft/engine";
import { resolveVerifiedSpecRole } from "@/lib/wow/spec-roles";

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

export async function createRaidTemplateAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = createRaidTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid raid template.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageRaids(membership.role)) {
    return {
      ok: false,
      error: "Only guild officers, admins, or the owner can create templates.",
    };
  }

  const constraints = toRaidConstraintsJson(parsed.data);
  const { data, error } = await supabase.rpc("create_raid_template", {
    p_guild_id: parsed.data.guildId,
    p_raid_type_id: parsed.data.raidTypeId,
    p_name: parsed.data.name,
    p_constraints_json: constraints,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not create template." };
  }

  revalidatePath(`/g/${membership.slug}/raids`);
  return { ok: true, data: { id: (data as { id: string }).id } };
}

export async function deleteRaidTemplateAction(
  guildId: string,
  templateId: string,
): Promise<ActionResult> {
  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, guildId, user.id);
  if (!membership || !canManageRaids(membership.role)) {
    return { ok: false, error: "Insufficient permissions." };
  }

  const { error } = await supabase.rpc("delete_raid_template", {
    p_guild_id: guildId,
    p_template_id: templateId,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids`);
  return { ok: true };
}

export async function createRaidAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = createRaidSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid raid configuration.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageRaids(membership.role)) {
    return {
      ok: false,
      error: "Only guild officers, admins, or the owner can create raids.",
    };
  }

  const constraints = toRaidConstraintsJson(parsed.data);
  const { data, error } = await supabase.rpc("create_raid", {
    p_guild_id: parsed.data.guildId,
    p_raid_type_id: parsed.data.raidTypeId,
    p_template_id: parsed.data.templateId ?? null,
    p_name: parsed.data.name,
    p_description: parsed.data.description ?? null,
    p_start_at: parsed.data.startAt,
    p_signup_deadline: parsed.data.signupDeadline,
    p_constraints_json: constraints,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not create raid." };
  }

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/raids`);
  return { ok: true, data: { id: (data as { id: string }).id } };
}

export async function updateRaidAction(input: unknown): Promise<ActionResult> {
  const parsed = updateRaidSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid raid update.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageRaids(membership.role)) {
    return { ok: false, error: "Insufficient permissions to edit raid." };
  }

  const constraints = toRaidConstraintsJson(parsed.data);
  const { error } = await supabase.rpc("update_raid", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_name: parsed.data.name,
    p_description: parsed.data.description ?? null,
    p_start_at: parsed.data.startAt,
    p_signup_deadline: parsed.data.signupDeadline,
    p_constraints_json: constraints,
    p_expected_revision: parsed.data.expectedRevision,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids`);
  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return { ok: true };
}

export async function cancelRaidAction(input: unknown): Promise<ActionResult> {
  const parsed = raidRevisionActionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid raid cancellation request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canManageRaids(membership.role)) {
    return { ok: false, error: "Insufficient permissions to cancel raid." };
  }

  const { error } = await supabase.rpc("cancel_raid", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_expected_revision: parsed.data.expectedRevision,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids`);
  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return { ok: true };
}

export async function upsertRaidSignupAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = upsertSignupSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid signup submission.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership) {
    return { ok: false, error: "Guild access denied." };
  }

  const { error } = await supabase.rpc("upsert_raid_signup", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_character_id: parsed.data.characterId,
    p_status: parsed.data.status,
    p_allow_offspec: parsed.data.allowOffspec,
    p_note: parsed.data.note ?? null,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids`);
  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return { ok: true };
}

export async function runAutoDraftAction(input: {
  guildId: string;
  raidId: string;
  expectedRevision: number;
  mode?: "preserve_manual" | "rebuild_all";
  preserveLocks?: boolean;
}): Promise<
  ActionResult<{
    revision: number;
    slots: DraftRosterSlot[];
    bench: BenchEntry[];
    unmetRequirements: UnmetRequirement[];
    manualPlacementConflicts: ManualPlacementConflict[];
  }>
> {
  const parsed = raidRevisionActionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid draft request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canDraftAndPublish(membership.role)) {
    return {
      ok: false,
      error: "Only guild officers, admins, or the owner can draft raid teams.",
    };
  }

  const workspace = await loadRaidWorkspaceData(
    supabase,
    parsed.data.guildId,
    parsed.data.raidId,
    user.id,
    membership.role,
  );
  if (!workspace || workspace.loadError) {
    return {
      ok: false,
      error: workspace?.loadError ?? "Raid could not be loaded.",
    };
  }

  const preserveManual =
    input.mode === "preserve_manual" ||
    (input.mode === undefined && Boolean(input.preserveLocks));

  const currentDraftSlots = workspace.draftVersion?.slots ?? [];
  const manualPlacements: DraftLockedSlot[] = preserveManual
    ? currentDraftSlots
        .filter(
          (s) =>
            s.placementSource === "manual" && s.characterId && s.userId,
        )
        .map((s) => ({
          slotIndex: s.slotIndex,
          characterId: s.characterId!,
          userId: s.userId!,
          characterName: s.characterName ?? "Raider",
          className: s.className ?? "Unknown",
          mainSpec: s.mainSpec ?? "Unknown",
          offSpec: s.offSpec,
          assignedSpec: s.assignedSpec ?? s.mainSpec ?? "Unknown",
          assignedRole: s.assignedRole,
        }))
    : [];

  const draft = draftRaidRoster({
    raidSize: workspace.raid.size,
    constraints: workspace.raid.constraints,
    signups: workspace.signups,
    lockedSlots: [],
    manualPlacements,
    groupBlueprint: workspace.groupBlueprint,
    specRoleResolver: resolveVerifiedSpecRole,
  });

  const payloadSlots = draft.slots.map((slot) => ({
    slotIndex: slot.slotIndex,
    characterId: slot.characterId,
    assignedSpec: slot.assignedSpec,
    assignedRole: slot.assignedRole,
    locked: false,
    placementSource: slot.placementSource ?? "auto",
  }));

  const { data, error } = await supabase.rpc("save_raid_draft_roster", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_expected_revision: parsed.data.expectedRevision,
    p_slots_json: payloadSlots,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const newRevision =
    (row as { revision: number } | null)?.revision ??
    parsed.data.expectedRevision + 1;

  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return {
    ok: true,
    data: {
      revision: newRevision,
      slots: draft.slots,
      bench: draft.bench,
      unmetRequirements: draft.unmetRequirements,
      manualPlacementConflicts: draft.manualPlacementConflicts,
    },
  };
}

export async function saveRaidGroupBlueprintAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = saveRaidGroupBlueprintSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid group blueprint.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canDraftAndPublish(membership.role)) {
    return {
      ok: false,
      error: "Only guild officers, admins, or the owner can save group blueprints.",
    };
  }

  const { error } = await supabase.rpc("upsert_raid_group_blueprint", {
    p_guild_id: parsed.data.guildId,
    p_raid_type_id: parsed.data.raidTypeId,
    p_groups_json: parsed.data.groups,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/g/${membership.slug}/raids`);
  return { ok: true };
}

export async function saveDraftRosterAction(
  input: unknown,
): Promise<ActionResult<{ revision: number }>> {
  const parsed = saveDraftRosterSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid roster draft.",
    };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canDraftAndPublish(membership.role)) {
    return { ok: false, error: "Insufficient permissions to edit roster." };
  }

  const { data, error } = await supabase.rpc("save_raid_draft_roster", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_expected_revision: parsed.data.expectedRevision,
    p_slots_json: parsed.data.slots,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const newRevision =
    (row as { revision: number } | null)?.revision ??
    parsed.data.expectedRevision + 1;

  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return { ok: true, data: { revision: newRevision } };
}

export async function publishRaidRosterAction(
  input: unknown,
): Promise<ActionResult<{ revision: number }>> {
  const parsed = raidRevisionActionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid publish request." };
  }

  const { supabase, user } = await requireAuthenticatedUser();
  const membership = await getMembership(supabase, parsed.data.guildId, user.id);
  if (!membership || !canDraftAndPublish(membership.role)) {
    return {
      ok: false,
      error: "Only guild officers, admins, or the owner can publish rosters.",
    };
  }

  const { data, error } = await supabase.rpc("publish_raid_roster", {
    p_guild_id: parsed.data.guildId,
    p_raid_id: parsed.data.raidId,
    p_expected_revision: parsed.data.expectedRevision,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const newRevision =
    (row as { revision: number } | null)?.revision ??
    parsed.data.expectedRevision + 1;

  revalidatePath(`/g/${membership.slug}`);
  revalidatePath(`/g/${membership.slug}/raids`);
  revalidatePath(`/g/${membership.slug}/raids/${parsed.data.raidId}`);
  return { ok: true, data: { revision: newRevision } };
}
