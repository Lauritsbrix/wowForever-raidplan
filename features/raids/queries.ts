import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DraftRosterSlot,
  DraftSignupInput,
  GroupBlueprintConfig,
  RaidConstraints,
  RaidGroupBlueprint,
} from "@/lib/draft/engine";
import { isStaffRole, type GuildRole } from "@/lib/auth/permissions";
import type { RaidSize, RaidTypeId } from "@/lib/wow/raid-catalog";
import type { RaidRole } from "@/lib/wow/spec-roles";

export interface RaidSummaryItem {
  id: string;
  raidTypeId: RaidTypeId;
  name: string;
  description: string | null;
  startAt: string;
  signupDeadline: string;
  size: RaidSize;
  groupSize: 5;
  status: "open" | "drafting" | "published" | "cancelled";
  revision: number;
  publishedRevision: number | null;
  constraints: RaidConstraints;
  goingCount: number;
  tentativeCount: number;
}

export interface RaidTemplateItem {
  id: string;
  raidTypeId: RaidTypeId;
  name: string;
  size: RaidSize;
  constraints: RaidConstraints;
}

export interface MemberCharacterOption {
  id: string;
  name: string;
  surname: string;
  className: string;
  mainSpec: string;
  mainRole: RaidRole | null;
  offSpec: string | null;
  offRole: RaidRole | null;
  claimStatus: "pending" | "approved" | "rejected" | "released";
}

export interface RaidSignupDetail extends DraftSignupInput {
  ownerDisplayName: string;
  note: string | null;
}

export interface RosterVersionData {
  id: string;
  revision: number;
  state: "draft" | "published";
  publishedAt: string | null;
  slots: DraftRosterSlot[];
}

export interface RaidWorkspaceData {
  raid: RaidSummaryItem;
  signups: RaidSignupDetail[];
  myCharacters: MemberCharacterOption[];
  draftVersion: RosterVersionData | null;
  publishedVersion: RosterVersionData | null;
  groupBlueprint: RaidGroupBlueprint | null;
  loadError: string | null;
}

export const RAID_SIGNUPS_SELECT_QUERY =
  "id, user_id, character_id, status, allow_offspec, note, signed_at, signup_main_spec, signup_main_role, signup_off_spec, signup_off_role, owner:profiles!raid_signups_user_id_fkey(display_name), character:characters!fk_raid_signups_character_same_guild(id, name, surname, class_name, main_spec, main_role, off_spec, off_role, claim_status)";

function parseConstraints(raw: unknown): RaidConstraints {
  if (!raw || typeof raw !== "object") {
    return { roleQuotas: null, classConstraints: {} };
  }
  const obj = raw as Record<string, unknown>;
  const rq = obj.roleQuotas;
  let roleQuotas: RaidConstraints["roleQuotas"] = null;
  if (rq && typeof rq === "object") {
    const r = rq as Record<string, unknown>;
    if (
      typeof r.tank === "number" &&
      typeof r.healer === "number" &&
      typeof r.dps === "number"
    ) {
      roleQuotas = { tank: r.tank, healer: r.healer, dps: r.dps };
    }
  }
  const classConstraints =
    obj.classConstraints && typeof obj.classConstraints === "object"
      ? (obj.classConstraints as RaidConstraints["classConstraints"])
      : {};
  return { roleQuotas, classConstraints };
}

export async function loadGuildRaidsAndTemplates(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
): Promise<{
  raids: RaidSummaryItem[];
  templates: RaidTemplateItem[];
  loadError: string | null;
}> {
  const [raidsRes, templatesRes, signupsRes] = await Promise.all([
    supabase
      .from("raids")
      .select(
        "id, raid_type_id, name, description, start_at, signup_deadline, size, group_size, constraints_json, status, revision, published_revision",
      )
      .eq("guild_id", guildId)
      .order("start_at", { ascending: true }),
    supabase
      .from("raid_templates")
      .select("id, raid_type_id, name, size, constraints_json")
      .eq("guild_id", guildId)
      .order("created_at", { ascending: false }),
    supabase
      .from("raid_signups")
      .select("raid_id, status")
      .eq("guild_id", guildId),
  ]);

  if (raidsRes.error) {
    return {
      raids: [],
      templates: [],
      loadError: `Could not load raids (${raidsRes.error.code ?? "DB_ERROR"}): ${raidsRes.error.message}`,
    };
  }

  const goingMap = new Map<string, number>();
  const tentativeMap = new Map<string, number>();
  for (const row of signupsRes.data ?? []) {
    if (row.status === "going") {
      goingMap.set(row.raid_id, (goingMap.get(row.raid_id) ?? 0) + 1);
    } else if (row.status === "tentative") {
      tentativeMap.set(row.raid_id, (tentativeMap.get(row.raid_id) ?? 0) + 1);
    }
  }

  const raids: RaidSummaryItem[] = (raidsRes.data ?? []).map((row) => ({
    id: row.id,
    raidTypeId: row.raid_type_id as RaidTypeId,
    name: row.name,
    description: row.description,
    startAt: row.start_at,
    signupDeadline: row.signup_deadline,
    size: row.size as RaidSize,
    groupSize: 5,
    status: row.status,
    revision: row.revision,
    publishedRevision: row.published_revision,
    constraints: parseConstraints(row.constraints_json),
    goingCount: goingMap.get(row.id) ?? 0,
    tentativeCount: tentativeMap.get(row.id) ?? 0,
  }));

  const templates: RaidTemplateItem[] = (templatesRes.data ?? []).map((row) => ({
    id: row.id,
    raidTypeId: row.raid_type_id as RaidTypeId,
    name: row.name,
    size: row.size as RaidSize,
    constraints: parseConstraints(row.constraints_json),
  }));

  return { raids, templates, loadError: null };
}

interface SlotRow {
  slot_index: number;
  character_id: string | null;
  user_id: string | null;
  assigned_spec: string | null;
  assigned_role: RaidRole | null;
  locked: boolean;
  placement_source?: "auto" | "manual" | null;
  snapshot_json: {
    name?: string;
    surname?: string;
    class_name?: string;
    main_spec?: string;
    off_spec?: string | null;
  } | null;
}

function hydrateSlots(raidSize: RaidSize, rows: SlotRow[]): DraftRosterSlot[] {
  const map = new Map<number, SlotRow>();
  for (const r of rows) {
    map.set(r.slot_index, r);
  }

  return Array.from({ length: raidSize }, (_, idx) => {
    const row = map.get(idx);
    if (!row || !row.character_id) {
      return {
        slotIndex: idx,
        groupIndex: Math.floor(idx / 5),
        characterId: null,
        userId: null,
        characterName: null,
        className: null,
        mainSpec: null,
        offSpec: null,
        assignedSpec: null,
        assignedRole: null,
        usedOffspec: false,
        locked: false,
        placementSource: "auto",
      };
    }

    const snap = row.snapshot_json ?? {};
    const fullName = [snap.name, snap.surname].filter(Boolean).join(" ") || "Raider";
    const mainSpec = snap.main_spec ?? row.assigned_spec ?? "—";
    const offSpec = snap.off_spec ?? null;
    const assignedSpec = row.assigned_spec ?? mainSpec;

    return {
      slotIndex: idx,
      groupIndex: Math.floor(idx / 5),
      characterId: row.character_id,
      userId: row.user_id,
      characterName: fullName,
      className: snap.class_name ?? "Unknown",
      mainSpec,
      offSpec,
      assignedSpec,
      assignedRole: row.assigned_role,
      usedOffspec: assignedSpec.toLowerCase() !== mainSpec.toLowerCase(),
      locked: false,
      placementSource: row.placement_source === "manual" ? "manual" : "auto",
    };
  });
}

export async function loadRaidWorkspaceData(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
  raidId: string,
  userId: string,
  role: GuildRole,
): Promise<RaidWorkspaceData | null> {
  const { data: raidRow, error: raidError } = await supabase
    .from("raids")
    .select(
      "id, raid_type_id, name, description, start_at, signup_deadline, size, group_size, constraints_json, status, revision, published_revision",
    )
    .eq("guild_id", guildId)
    .eq("id", raidId)
    .maybeSingle();

  if (raidError || !raidRow) {
    return null;
  }

  const raidSize = raidRow.size as RaidSize;
  const staff = isStaffRole(role);

  const [signupsRes, myCharsRes, latestDraftRes, latestPublishedRes, blueprintRes] =
    await Promise.all([
      supabase
        .from("raid_signups")
        .select(RAID_SIGNUPS_SELECT_QUERY)
        .eq("guild_id", guildId)
        .eq("raid_id", raidId)
        .order("signed_at", { ascending: true }),
      supabase
        .from("characters")
        .select(
          "id, name, surname, class_name, main_spec, main_role, off_spec, off_role, claim_status",
        )
        .eq("guild_id", guildId)
        .eq("user_id", userId)
        .eq("claim_status", "approved")
        .order("name", { ascending: true }),
      staff
        ? supabase
            .from("raid_roster_versions")
            .select("id, revision, state, published_at")
            .eq("guild_id", guildId)
            .eq("raid_id", raidId)
            .eq("state", "draft")
            .order("revision", { ascending: false })
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase
        .from("raid_roster_versions")
        .select("id, revision, state, published_at")
        .eq("guild_id", guildId)
        .eq("raid_id", raidId)
        .eq("state", "published")
        .order("revision", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("raid_group_blueprints")
        .select("raid_type_id, groups_json")
        .eq("guild_id", guildId)
        .eq("raid_type_id", raidRow.raid_type_id)
        .maybeSingle(),
    ]);

  if (signupsRes.error) {
    return {
      raid: {
        id: raidRow.id,
        raidTypeId: raidRow.raid_type_id as RaidTypeId,
        name: raidRow.name,
        description: raidRow.description,
        startAt: raidRow.start_at,
        signupDeadline: raidRow.signup_deadline,
        size: raidSize,
        groupSize: 5,
        status: raidRow.status,
        revision: raidRow.revision,
        publishedRevision: raidRow.published_revision,
        constraints: parseConstraints(raidRow.constraints_json),
        goingCount: 0,
        tentativeCount: 0,
      },
      signups: [],
      myCharacters: [],
      draftVersion: null,
      publishedVersion: null,
      groupBlueprint: null,
      loadError: `Could not load signups (${signupsRes.error.code ?? "DB_ERROR"}): ${signupsRes.error.message}`,
    };
  }

  interface RawSignupRow {
    id: string;
    user_id: string;
    character_id: string;
    status: "going" | "tentative" | "declined";
    allow_offspec: boolean;
    note: string | null;
    signed_at: string;
    signup_main_spec: string | null;
    signup_main_role: RaidRole | null;
    signup_off_spec: string | null;
    signup_off_role: RaidRole | null;
    owner: { display_name: string } | { display_name: string }[] | null;
    character:
      | {
          id: string;
          name: string;
          surname: string;
          class_name: string;
          main_spec: string;
          main_role: RaidRole | null;
          off_spec: string | null;
          off_role: RaidRole | null;
          claim_status: "pending" | "approved" | "rejected" | "released";
        }
      | {
          id: string;
          name: string;
          surname: string;
          class_name: string;
          main_spec: string;
          main_role: RaidRole | null;
          off_spec: string | null;
          off_role: RaidRole | null;
          claim_status: "pending" | "approved" | "rejected" | "released";
        }[]
      | null;
  }

  const signups: RaidSignupDetail[] = (
    (signupsRes.data ?? []) as unknown as RawSignupRow[]
  )
    .map((row): RaidSignupDetail | null => {
      const owner = Array.isArray(row.owner) ? row.owner[0] : row.owner;
      const char = Array.isArray(row.character)
        ? row.character[0]
        : row.character;
      if (!char) return null;
      // Preserve immutable signup spec & role snapshot from signup time (fallback to character only for legacy rows)
      return {
        signupId: row.id,
        userId: row.user_id,
        characterId: row.character_id,
        characterName: `${char.name} ${char.surname}`,
        className: char.class_name,
        mainSpec: row.signup_main_spec ?? char.main_spec,
        offSpec: row.signup_off_spec !== undefined && row.signup_main_spec !== null
          ? row.signup_off_spec
          : char.off_spec,
        confirmedMainRole: row.signup_main_role ?? char.main_role ?? null,
        confirmedOffRole: row.signup_main_spec !== null
          ? (row.signup_off_role ?? null)
          : (char.off_role ?? null),
        claimStatus: char.claim_status,
        signupStatus: row.status,
        allowOffspec: row.allow_offspec,
        signedAt: row.signed_at,
        ownerDisplayName: owner?.display_name ?? "Guild member",
        note: row.note,
      };
    })
    .filter((item): item is RaidSignupDetail => item !== null);

  const myCharacters: MemberCharacterOption[] = (myCharsRes.data ?? []).map(
    (c) => ({
      id: c.id,
      name: c.name,
      surname: c.surname,
      className: c.class_name,
      mainSpec: c.main_spec,
      mainRole: (c.main_role as RaidRole | null) ?? null,
      offSpec: c.off_spec,
      offRole: (c.off_role as RaidRole | null) ?? null,
      claimStatus: c.claim_status,
    }),
  );

  const latestDraftMeta = staff ? (latestDraftRes.data ?? null) : null;
  const latestPublishedMeta = latestPublishedRes.data ?? null;

  const versionIdsToLoad = [latestDraftMeta?.id, latestPublishedMeta?.id].filter(
    (id): id is string => Boolean(id),
  );

  const slotsByVersion = new Map<string, SlotRow[]>();
  if (versionIdsToLoad.length > 0) {
    // Try selecting placement_source (available after migration 202612170003); gracefully fall back if pending
    let slotRes = await supabase
      .from("raid_slots")
      .select(
        "version_id, slot_index, character_id, user_id, assigned_spec, assigned_role, locked, placement_source, snapshot_json",
      )
      .eq("guild_id", guildId)
      .in("version_id", versionIdsToLoad)
      .order("slot_index", { ascending: true });

    if (slotRes.error && slotRes.error.message.includes("placement_source")) {
      slotRes = await supabase
        .from("raid_slots")
        .select(
          "version_id, slot_index, character_id, user_id, assigned_spec, assigned_role, locked, snapshot_json",
        )
        .eq("guild_id", guildId)
        .in("version_id", versionIdsToLoad)
        .order("slot_index", { ascending: true }) as typeof slotRes;
    }

    for (const row of slotRes.data ?? []) {
      const list = slotsByVersion.get(row.version_id) ?? [];
      list.push(row as unknown as SlotRow);
      slotsByVersion.set(row.version_id, list);
    }
  }

  const groupBlueprint: RaidGroupBlueprint | null =
    !blueprintRes.error &&
    blueprintRes.data &&
    Array.isArray(blueprintRes.data.groups_json)
      ? {
          raidTypeId: blueprintRes.data.raid_type_id,
          groups: blueprintRes.data.groups_json as GroupBlueprintConfig[],
        }
      : null;

  const draftVersion: RosterVersionData | null = latestDraftMeta
    ? {
        id: latestDraftMeta.id,
        revision: latestDraftMeta.revision,
        state: "draft",
        publishedAt: null,
        slots: hydrateSlots(
          raidSize,
          slotsByVersion.get(latestDraftMeta.id) ?? [],
        ),
      }
    : null;

  const publishedVersion: RosterVersionData | null = latestPublishedMeta
    ? {
        id: latestPublishedMeta.id,
        revision: latestPublishedMeta.revision,
        state: "published",
        publishedAt: latestPublishedMeta.published_at,
        slots: hydrateSlots(
          raidSize,
          slotsByVersion.get(latestPublishedMeta.id) ?? [],
        ),
      }
    : null;

  return {
    raid: {
      id: raidRow.id,
      raidTypeId: raidRow.raid_type_id as RaidTypeId,
      name: raidRow.name,
      description: raidRow.description,
      startAt: raidRow.start_at,
      signupDeadline: raidRow.signup_deadline,
      size: raidSize,
      groupSize: 5,
      status: raidRow.status,
      revision: raidRow.revision,
      publishedRevision: raidRow.published_revision,
      constraints: parseConstraints(raidRow.constraints_json),
      goingCount: signups.filter((s) => s.signupStatus === "going").length,
      tentativeCount: signups.filter((s) => s.signupStatus === "tentative")
        .length,
    },
    signups,
    myCharacters,
    draftVersion,
    publishedVersion,
    groupBlueprint,
    loadError: null,
  };
}
