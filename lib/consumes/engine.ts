import type { RaidRole } from "@/lib/wow/spec-roles";

export interface ConsumeRuleInput {
  id?: string;
  itemName: string;
  quantity: number;
  targetClass: string | null;
  targetRole: RaidRole | null;
  note: string | null;
}

export interface PersonalConsumeItem {
  itemKey: string;
  itemName: string;
  quantity: number;
  notes: string[];
}

export type ReadinessStatus = "green" | "yellow" | "red" | "grey";

export interface ReadinessIndicator {
  status: ReadinessStatus;
  checkedCount: number;
  totalCount: number;
}

export function normalizeConsumeItemKey(itemName: string): string {
  return itemName.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Resolves applicable consume requirements for a single raider.
 * - Decision 6d-B: Returns [] (Grey readiness) until an assigned/known role is available.
 * - Matches targetClass (null = all classes) AND targetRole (null = all roles).
 * - Deduplicates overlapping items by keeping the HIGHEST quantity.
 */
export function resolvePersonalConsumes(
  rules: readonly ConsumeRuleInput[],
  target: {
    className: string | null | undefined;
    assignedRole: RaidRole | null | undefined;
  },
): PersonalConsumeItem[] {
  if (!target.assignedRole || !target.className) {
    return [];
  }

  const classKey = target.className.trim().toLowerCase();
  const roleKey = target.assignedRole;

  const deduped = new Map<
    string,
    { itemName: string; quantity: number; notes: Set<string> }
  >();

  for (const rule of rules) {
    const ruleClass = rule.targetClass?.trim().toLowerCase() || null;
    const ruleRole = rule.targetRole ?? null;

    if (ruleClass !== null && ruleClass !== classKey) {
      continue;
    }
    if (ruleRole !== null && ruleRole !== roleKey) {
      continue;
    }

    const cleanName = rule.itemName.trim();
    const key = normalizeConsumeItemKey(cleanName);
    if (!key) continue;

    const existing = deduped.get(key);
    const cleanNote = rule.note?.trim() || null;

    if (!existing) {
      deduped.set(key, {
        itemName: cleanName,
        quantity: rule.quantity,
        notes: cleanNote ? new Set([cleanNote]) : new Set(),
      });
    } else {
      if (rule.quantity > existing.quantity) {
        existing.quantity = rule.quantity;
        existing.itemName = cleanName;
      }
      if (cleanNote) {
        existing.notes.add(cleanNote);
      }
    }
  }

  return Array.from(deduped.entries())
    .map(([itemKey, val]) => ({
      itemKey,
      itemName: val.itemName,
      quantity: val.quantity,
      notes: Array.from(val.notes),
    }))
    .sort((a, b) => a.itemName.localeCompare(b.itemName));
}

export function computeReadinessIndicator(
  applicableItems: readonly PersonalConsumeItem[],
  checkedKeys: ReadonlySet<string>,
): ReadinessIndicator {
  const totalCount = applicableItems.length;
  if (totalCount === 0) {
    return { status: "grey", checkedCount: 0, totalCount: 0 };
  }

  let checkedCount = 0;
  for (const item of applicableItems) {
    if (checkedKeys.has(item.itemKey)) {
      checkedCount += 1;
    }
  }

  if (checkedCount === 0) {
    return { status: "red", checkedCount: 0, totalCount };
  }
  if (checkedCount === totalCount) {
    return { status: "green", checkedCount, totalCount };
  }
  return { status: "yellow", checkedCount, totalCount };
}
