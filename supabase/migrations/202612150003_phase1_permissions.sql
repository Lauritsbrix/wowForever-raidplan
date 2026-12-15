-- Phase 1: Least-Privilege Table Grants, Schema Usage & Function Hardening
-- Resolves missing SQL privileges when Supabase automatic default API grants are disabled.
-- Preserves all RLS policies, multi-guild isolation, RBAC, and single-owner invariants.

-- ============================================================================
-- 1. Schema & Enum Type Usage
-- ============================================================================

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT USAGE ON TYPE public.guild_role TO authenticated, service_role;

-- ============================================================================
-- 2. Explicit Least-Privilege Table Grants
-- ============================================================================

-- Start from a clean zero-privilege baseline for PUBLIC, anon, and authenticated
REVOKE ALL ON TABLE
  public.profiles,
  public.guilds,
  public.guild_members,
  public.guild_invites,
  public.audit_log
FROM PUBLIC, anon, authenticated;

-- profiles: authenticated users sync their own profile (SELECT/INSERT/UPDATE via RLS; no DELETE)
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;

-- guilds, guild_members, guild_invites, audit_log:
-- authenticated users have SELECT only (gated by RLS).
-- All writes/mutations remain strictly behind authorized SECURITY DEFINER RPCs.
GRANT SELECT ON TABLE public.guilds TO authenticated;
GRANT SELECT ON TABLE public.guild_members TO authenticated;
GRANT SELECT ON TABLE public.guild_invites TO authenticated;
GRANT SELECT ON TABLE public.audit_log TO authenticated;

-- service_role: required for server-only maintenance/cron/integration harnesses
GRANT ALL ON TABLE
  public.profiles,
  public.guilds,
  public.guild_members,
  public.guild_invites,
  public.audit_log
TO service_role;

-- ============================================================================
-- 3. Immutable Discord Identity Guard on profiles UPDATE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_discord_user_id_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.discord_user_id IS DISTINCT FROM OLD.discord_user_id THEN
    RAISE EXCEPTION 'Discord user ID is immutable once linked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_discord_user_id_change() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_discord_user_id_change() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_profiles_immutable_discord_id ON public.profiles;
CREATE TRIGGER trg_profiles_immutable_discord_id
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_discord_user_id_change();

-- ============================================================================
-- 4. Harden search_path (public, pg_temp) & Revoke PUBLIC/anon Execution
--    on All Existing Phase 1 Functions and SECURITY DEFINER RPCs
-- ============================================================================

-- Trigger helper from migration 0001
ALTER FUNCTION public.set_updated_at()
  SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated, service_role;

-- RLS helper SECURITY DEFINER functions from migration 0002
ALTER FUNCTION public.is_active_guild_member(uuid)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.has_active_guild_role(uuid, public.guild_role[])
  SET search_path = public, pg_temp;
ALTER FUNCTION public.shares_active_guild_with(uuid)
  SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.is_active_guild_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_active_guild_role(uuid, public.guild_role[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shares_active_guild_with(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_active_guild_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_guild_role(uuid, public.guild_role[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shares_active_guild_with(uuid) TO authenticated;

-- Authorized transactional SECURITY DEFINER RPCs from migration 0002
ALTER FUNCTION public.create_guild_with_owner(text, text, text, text)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.update_guild_settings(uuid, text, text, text)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.create_guild_invite(uuid, text, text, timestamptz, integer)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.revoke_guild_invite(uuid, uuid)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.redeem_guild_invite(text)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.update_member_role(uuid, uuid, public.guild_role)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.remove_guild_member(uuid, uuid)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.leave_guild(uuid)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.transfer_guild_ownership(uuid, uuid)
  SET search_path = public, pg_temp;
ALTER FUNCTION public.delete_guild(uuid, text)
  SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.create_guild_with_owner(text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_guild_settings(uuid, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_guild_invite(uuid, text, text, timestamptz, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_guild_invite(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.redeem_guild_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_role(uuid, uuid, public.guild_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_guild_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_guild(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_guild_ownership(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_guild(uuid, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_guild_with_owner(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_guild_settings(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_guild_invite(uuid, text, text, timestamptz, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_guild_invite(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_guild_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_role(uuid, uuid, public.guild_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_guild_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_guild(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_guild_ownership(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_guild(uuid, text) TO authenticated;
