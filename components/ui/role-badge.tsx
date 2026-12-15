import { Badge } from "@/components/ui/badge";
import type { GuildRole } from "@/lib/auth/permissions";

const ROLE_LABELS: Record<GuildRole, string> = {
  owner: "Owner",
  admin: "Admin",
  officer: "Officer",
  raider: "Raider",
};

export function RoleBadge({ role }: { role: GuildRole }) {
  return <Badge variant={role}>{ROLE_LABELS[role]}</Badge>;
}
