export const GUILD_ROLES = ["owner", "admin", "officer", "raider"] as const;
export type GuildRole = (typeof GUILD_ROLES)[number];

export const ASSIGNABLE_ROLES = ["admin", "officer", "raider"] as const;
export type AssignableGuildRole = (typeof ASSIGNABLE_ROLES)[number];

const STAFF_ROLES: ReadonlySet<GuildRole> = new Set([
  "owner",
  "admin",
  "officer",
]);

export function isStaffRole(role: GuildRole): boolean {
  return STAFF_ROLES.has(role);
}

export function canInviteOrRemoveRaiders(role: GuildRole): boolean {
  return isStaffRole(role);
}

export function canManageRaids(role: GuildRole): boolean {
  return isStaffRole(role);
}

export function canDraftAndPublish(role: GuildRole): boolean {
  return isStaffRole(role);
}

export function canManageConsumesAndReminders(role: GuildRole): boolean {
  return isStaffRole(role);
}

export function canManageGuildSettings(role: GuildRole): boolean {
  return isStaffRole(role);
}

export function canViewAuditLog(role: GuildRole): boolean {
  return isStaffRole(role);
}

export function canAssignPrivilegedRoles(role: GuildRole): boolean {
  return role === "owner";
}

export function canTransferOwnership(role: GuildRole): boolean {
  return role === "owner";
}

export function canDeleteGuild(role: GuildRole): boolean {
  return role === "owner";
}

export function canLeaveGuild(role: GuildRole): boolean {
  return role !== "owner";
}

export function canRemoveTargetMember(
  actorRole: GuildRole,
  targetRole: GuildRole,
  isSelf: boolean,
): boolean {
  if (isSelf || targetRole === "owner") {
    return false;
  }
  if (actorRole === "owner") {
    return true;
  }
  if (actorRole === "admin" || actorRole === "officer") {
    return targetRole === "raider";
  }
  return false;
}
