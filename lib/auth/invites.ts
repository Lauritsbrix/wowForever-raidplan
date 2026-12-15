import { createHash, randomBytes } from "node:crypto";
import { getAppUrl } from "@/lib/supabase/env";

export function generateInviteToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function buildInviteUrl(rawToken: string): string {
  return `${getAppUrl()}/invite/${encodeURIComponent(rawToken)}`;
}
