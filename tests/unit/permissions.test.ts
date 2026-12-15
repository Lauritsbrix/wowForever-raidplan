import { describe, expect, it } from "vitest";
import {
  canAssignPrivilegedRoles,
  canDeleteGuild,
  canDraftAndPublish,
  canInviteOrRemoveRaiders,
  canLeaveGuild,
  canManageConsumesAndReminders,
  canManageGuildSettings,
  canManageRaids,
  canRemoveTargetMember,
  canTransferOwnership,
  canViewAuditLog,
  type GuildRole,
} from "@/lib/auth/permissions";

describe("RBAC permission matrix (plan.md Section 3)", () => {
  const operationalChecks = [
    canInviteOrRemoveRaiders,
    canManageRaids,
    canDraftAndPublish,
    canManageConsumesAndReminders,
    canManageGuildSettings,
    canViewAuditLog,
  ];

  it("grants operational permissions equally to owner, admin, and officer, but denies raider", () => {
    for (const check of operationalChecks) {
      expect(check("owner")).toBe(true);
      expect(check("admin")).toBe(true);
      expect(check("officer")).toBe(true);
      expect(check("raider")).toBe(false);
    }
  });

  it("restricts privileged role assignment, ownership transfer, and guild deletion strictly to owner", () => {
    const ownerOnlyChecks = [
      canAssignPrivilegedRoles,
      canTransferOwnership,
      canDeleteGuild,
    ];
    for (const check of ownerOnlyChecks) {
      expect(check("owner")).toBe(true);
      expect(check("admin")).toBe(false);
      expect(check("officer")).toBe(false);
      expect(check("raider")).toBe(false);
    }
  });

  it("prevents owner from leaving without transfer or deletion", () => {
    expect(canLeaveGuild("owner")).toBe(false);
    expect(canLeaveGuild("admin")).toBe(true);
    expect(canLeaveGuild("officer")).toBe(true);
    expect(canLeaveGuild("raider")).toBe(true);
  });

  it("enforces member removal hierarchy", () => {
    const roles: GuildRole[] = ["owner", "admin", "officer", "raider"];

    // Nobody can remove themselves or the owner
    for (const actor of roles) {
      expect(canRemoveTargetMember(actor, "raider", true)).toBe(false);
      expect(canRemoveTargetMember(actor, "owner", false)).toBe(false);
    }

    // Owner can remove admin, officer, raider
    expect(canRemoveTargetMember("owner", "admin", false)).toBe(true);
    expect(canRemoveTargetMember("owner", "officer", false)).toBe(true);
    expect(canRemoveTargetMember("owner", "raider", false)).toBe(true);

    // Admin and Officer can remove raiders only
    for (const staff of ["admin", "officer"] as const) {
      expect(canRemoveTargetMember(staff, "raider", false)).toBe(true);
      expect(canRemoveTargetMember(staff, "officer", false)).toBe(false);
      expect(canRemoveTargetMember(staff, "admin", false)).toBe(false);
    }

    // Raider cannot remove anyone
    expect(canRemoveTargetMember("raider", "raider", false)).toBe(false);
  });
});
