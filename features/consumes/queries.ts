import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConsumeRuleInput } from "@/lib/consumes/engine";
import type { RaidRole } from "@/lib/wow/spec-roles";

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
