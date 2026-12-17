import type { SupabaseClient } from "@supabase/supabase-js";
import {
  computeReadinessIndicator,
  resolvePersonalConsumes,
  type ConsumeRuleInput,
  type PersonalConsumeItem,
  type ReadinessIndicator,
} from "@/lib/consumes/engine";
import { resolveEffectiveSpecRole, type RaidRole } from "@/lib/wow/spec-roles";
import type { RaidSize, RaidTypeId } from "@/lib/wow/raid-catalog";

export interface ConsumeTemplateRecord {
  id: string;
  name: string;
  items: ConsumeRuleInput[];
}

export interface RaidConsumeData {
  rules: ConsumeRuleInput[];
  checksByUser: Record<string, string[]>;
  loadError: string | null;
}

export interface PersonalRaidConsumesSummary {
  raidId: string;
  raidName: string;
  raidTypeId: RaidTypeId;
  raidSize: RaidSize;
  startAt: string;
  raidStatus: "open" | "drafting" | "published" | "cancelled";
  ruleCount: number;
  signupStatus: "going" | "tentative" | "declined" | null;
  characterName: string | null;
  className: string | null;
  assignedSpec: string | null;
  assignedRole: RaidRole | null;
  source: "roster" | "signup" | "none";
  items: PersonalConsumeItem[];
  checkedKeys: string[];
  readiness: ReadinessIndicator;
}

export interface GuildConsumesWorkspaceData {
  upcomingRaids: PersonalRaidConsumesSummary[];
  templates: ConsumeTemplateRecord[];
  knownItemNames: string[];
  loadError: string | null;
}

export async function loadGuildConsumeTemplates(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
): Promise<{ templates: ConsumeTemplateRecord[]; loadError: string | null }> {
  const [tplRes, itemsRes] = await Promise.all([
    supabase
      .from("consume_templates")
      .select("id, name")
      .eq("guild_id", guildId)
      .order("created_at", { ascending: false }),
    supabase
      .from("consume_template_items")
      .select("id, template_id, item_name, quantity, target_class, target_role, note")
      .eq("guild_id", guildId)
      .order("item_name", { ascending: true }),
  ]);

  if (tplRes.error) {
    return { templates: [], loadError: tplRes.error.message };
  }

  const itemsByTpl = new Map<string, ConsumeRuleInput[]>();
  for (const row of itemsRes.data ?? []) {
    const list = itemsByTpl.get(row.template_id) ?? [];
    list.push({
      id: row.id,
      itemName: row.item_name,
      quantity: row.quantity,
      targetClass: row.target_class,
      targetRole: row.target_role as RaidRole | null,
      note: row.note,
    });
    itemsByTpl.set(row.template_id, list);
  }

  const templates: ConsumeTemplateRecord[] = (tplRes.data ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    items: itemsByTpl.get(t.id) ?? [],
  }));

  return { templates, loadError: null };
}

export async function loadRaidConsumeData(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
  raidId: string,
): Promise<RaidConsumeData> {
  const [rulesRes, checksRes] = await Promise.all([
    supabase
      .from("raid_consume_rules")
      .select("id, item_name, quantity, target_class, target_role, note")
      .eq("guild_id", guildId)
      .eq("raid_id", raidId)
      .order("item_name", { ascending: true }),
    supabase
      .from("raid_consume_checks")
      .select("user_id, item_key, checked")
      .eq("guild_id", guildId)
      .eq("raid_id", raidId)
      .eq("checked", true),
  ]);

  if (rulesRes.error) {
    return {
      rules: [],
      checksByUser: {},
      loadError: `Could not load consume rules: ${rulesRes.error.message}`,
    };
  }

  const rules: ConsumeRuleInput[] = (rulesRes.data ?? []).map((row) => ({
    id: row.id,
    itemName: row.item_name,
    quantity: row.quantity,
    targetClass: row.target_class,
    targetRole: row.target_role as RaidRole | null,
    note: row.note,
  }));

  const checksByUser: Record<string, string[]> = {};
  for (const row of checksRes.data ?? []) {
    const list = checksByUser[row.user_id] ?? [];
    list.push(row.item_key);
    checksByUser[row.user_id] = list;
  }

  return { rules, checksByUser, loadError: null };
}

export async function loadGuildConsumesWorkspaceData(
  supabase: Pick<SupabaseClient, "from">,
  guildId: string,
  userId: string,
  isStaff: boolean,
): Promise<GuildConsumesWorkspaceData> {
  const cutoffIso = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();

  const [raidsRes, templatesRes] = await Promise.all([
    supabase
      .from("raids")
      .select("id, name, raid_type_id, size, start_at, status")
      .eq("guild_id", guildId)
      .neq("status", "cancelled")
      .gte("start_at", cutoffIso)
      .order("start_at", { ascending: true })
      .limit(12),
    isStaff
      ? loadGuildConsumeTemplates(supabase, guildId)
      : Promise.resolve({ templates: [] as ConsumeTemplateRecord[], loadError: null }),
  ]);

  if (raidsRes.error) {
    return {
      upcomingRaids: [],
      templates: templatesRes.templates,
      knownItemNames: [],
      loadError: `Could not load upcoming raids: ${raidsRes.error.message}`,
    };
  }

  const raidRows = raidsRes.data ?? [];
  const raidIds = raidRows.map((r) => r.id);

  const [rulesRes, checksRes, signupsRes, pubVersionsRes] =
    raidIds.length > 0
      ? await Promise.all([
          supabase
            .from("raid_consume_rules")
            .select("id, raid_id, item_name, quantity, target_class, target_role, note")
            .eq("guild_id", guildId)
            .in("raid_id", raidIds)
            .order("item_name", { ascending: true }),
          supabase
            .from("raid_consume_checks")
            .select("raid_id, item_key, checked")
            .eq("guild_id", guildId)
            .eq("user_id", userId)
            .eq("checked", true)
            .in("raid_id", raidIds),
          supabase
            .from("raid_signups")
            .select(
              "raid_id, status, signup_main_spec, signup_main_role, character:characters!fk_raid_signups_character_same_guild(name, surname, class_name, main_spec, main_role)",
            )
            .eq("guild_id", guildId)
            .eq("user_id", userId)
            .in("raid_id", raidIds),
          supabase
            .from("raid_roster_versions")
            .select("id, raid_id, revision")
            .eq("guild_id", guildId)
            .eq("state", "published")
            .in("raid_id", raidIds)
            .order("revision", { ascending: false }),
        ])
      : [
          { data: [] },
          { data: [] },
          { data: [] },
          { data: [] },
        ];

  // Find latest published version per raid
  const latestPubVersionByRaid = new Map<string, string>();
  for (const v of pubVersionsRes.data ?? []) {
    if (!latestPubVersionByRaid.has(v.raid_id)) {
      latestPubVersionByRaid.set(v.raid_id, v.id);
    }
  }
  const pubVersionIds = Array.from(latestPubVersionByRaid.values());
  const pubSlotByVersion = new Map<
    string,
    {
      assigned_spec: string | null;
      assigned_role: RaidRole | null;
      snapshot_json: {
        name?: string;
        surname?: string;
        class_name?: string;
        main_spec?: string;
      } | null;
    }
  >();

  if (pubVersionIds.length > 0) {
    const { data: mySlots } = await supabase
      .from("raid_slots")
      .select("version_id, assigned_spec, assigned_role, snapshot_json")
      .eq("guild_id", guildId)
      .eq("user_id", userId)
      .in("version_id", pubVersionIds);

    for (const s of mySlots ?? []) {
      pubSlotByVersion.set(s.version_id, {
        assigned_spec: s.assigned_spec,
        assigned_role: s.assigned_role as RaidRole | null,
        snapshot_json: s.snapshot_json as {
          name?: string;
          surname?: string;
          class_name?: string;
          main_spec?: string;
        } | null,
      });
    }
  }

  const rulesByRaid = new Map<string, ConsumeRuleInput[]>();
  const knownItemSet = new Set<string>();
  for (const tpl of templatesRes.templates) {
    for (const it of tpl.items) {
      if (it.itemName.trim()) knownItemSet.add(it.itemName.trim());
    }
  }
  for (const r of rulesRes.data ?? []) {
    const list = rulesByRaid.get(r.raid_id) ?? [];
    list.push({
      id: r.id,
      itemName: r.item_name,
      quantity: r.quantity,
      targetClass: r.target_class,
      targetRole: r.target_role as RaidRole | null,
      note: r.note,
    });
    rulesByRaid.set(r.raid_id, list);
    if (r.item_name.trim()) knownItemSet.add(r.item_name.trim());
  }

  const checksByRaid = new Map<string, string[]>();
  for (const c of checksRes.data ?? []) {
    const list = checksByRaid.get(c.raid_id) ?? [];
    list.push(c.item_key);
    checksByRaid.set(c.raid_id, list);
  }

  interface RawMySignup {
    raid_id: string;
    status: "going" | "tentative" | "declined";
    signup_main_spec?: string | null;
    signup_main_role?: RaidRole | null;
    character:
      | {
          name: string;
          surname: string;
          class_name: string;
          main_spec: string;
          main_role?: RaidRole | null;
        }
      | {
          name: string;
          surname: string;
          class_name: string;
          main_spec: string;
          main_role?: RaidRole | null;
        }[]
      | null;
  }

  const signupByRaid = new Map<string, RawMySignup>();
  for (const su of (signupsRes.data ?? []) as unknown as RawMySignup[]) {
    signupByRaid.set(su.raid_id, su);
  }

  const upcomingRaids: PersonalRaidConsumesSummary[] = raidRows.map((raid) => {
    const rules = rulesByRaid.get(raid.id) ?? [];
    const checkedKeys = checksByRaid.get(raid.id) ?? [];
    const su = signupByRaid.get(raid.id);
    const pubVerId = latestPubVersionByRaid.get(raid.id);
    const pubSlot = pubVerId ? pubSlotByVersion.get(pubVerId) : undefined;

    let characterName: string | null = null;
    let className: string | null = null;
    let assignedSpec: string | null = null;
    let assignedRole: RaidRole | null = null;
    let source: "roster" | "signup" | "none" = "none";

    if (pubSlot) {
      const snap = pubSlot.snapshot_json ?? {};
      characterName = [snap.name, snap.surname].filter(Boolean).join(" ") || null;
      className = snap.class_name ?? null;
      assignedSpec = pubSlot.assigned_spec ?? snap.main_spec ?? null;
      assignedRole =
        pubSlot.assigned_role ??
        resolveEffectiveSpecRole({
          className,
          specName: assignedSpec,
        });
      source = "roster";
    } else if (su && su.status !== "declined") {
      const char = Array.isArray(su.character) ? su.character[0] : su.character;
      if (char) {
        characterName = `${char.name} ${char.surname}`;
        className = char.class_name;
        assignedSpec = su.signup_main_spec ?? char.main_spec;
        assignedRole = resolveEffectiveSpecRole({
          confirmedRole: su.signup_main_role ?? char.main_role ?? null,
          className: char.class_name,
          specName: assignedSpec,
        });
        source = "signup";
      }
    }

    const items =
      className && assignedRole
        ? resolvePersonalConsumes(rules, { className, assignedRole })
        : [];
    const readiness = computeReadinessIndicator(items, new Set(checkedKeys));

    return {
      raidId: raid.id,
      raidName: raid.name,
      raidTypeId: raid.raid_type_id as RaidTypeId,
      raidSize: raid.size as RaidSize,
      startAt: raid.start_at,
      raidStatus: raid.status,
      ruleCount: rules.length,
      signupStatus: su?.status ?? null,
      characterName,
      className,
      assignedSpec,
      assignedRole,
      source,
      items,
      checkedKeys,
      readiness,
    };
  });

  return {
    upcomingRaids,
    templates: templatesRes.templates,
    knownItemNames: Array.from(knownItemSet).sort((a, b) => a.localeCompare(b)),
    loadError: templatesRes.loadError,
  };
}
