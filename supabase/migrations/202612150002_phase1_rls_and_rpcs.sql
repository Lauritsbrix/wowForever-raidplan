-- Phase 1: Row Level Security (RLS) & Transactional Authorized RPCs
-- Strictly enforces multi-guild isolation, RBAC, atomic ownership transfer, and audit logging.

-- ============================================================================
-- 1. Membership & Role Helper Functions (non-recursive for RLS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_active_guild_member(p_guild_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.guild_members gm
    INNER JOIN public.guilds g ON g.id = gm.guild_id
    WHERE gm.guild_id = p_guild_id
      AND gm.user_id = auth.uid()
      AND g.deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.has_active_guild_role(
  p_guild_id uuid,
  p_roles public.guild_role[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.guild_members gm
    INNER JOIN public.guilds g ON g.id = gm.guild_id
    WHERE gm.guild_id = p_guild_id
      AND gm.user_id = auth.uid()
      AND g.deleted_at IS NULL
      AND gm.role = ANY(p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.shares_active_guild_with(p_other_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.guild_members me
    INNER JOIN public.guild_members other ON other.guild_id = me.guild_id
    INNER JOIN public.guilds g ON g.id = me.guild_id
    WHERE me.user_id = auth.uid()
      AND other.user_id = p_other_user_id
      AND g.deleted_at IS NULL
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_guild_member(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_active_guild_role(uuid, public.guild_role[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.shares_active_guild_with(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_guild_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_guild_role(uuid, public.guild_role[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.shares_active_guild_with(uuid) TO authenticated;

-- ============================================================================
-- 2. Enable & Force RLS on All Exposed Tables
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.guilds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guilds FORCE ROW LEVEL SECURITY;

ALTER TABLE public.guild_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_members FORCE ROW LEVEL SECURITY;

ALTER TABLE public.guild_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_invites FORCE ROW LEVEL SECURITY;

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;

-- Profiles policies
DROP POLICY IF EXISTS profiles_select_self_or_guildmate ON public.profiles;
CREATE POLICY profiles_select_self_or_guildmate
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.shares_active_guild_with(user_id)
  );

DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Guilds policies (read for members of active guilds; mutations exclusively via RPCs)
DROP POLICY IF EXISTS guilds_select_member ON public.guilds;
CREATE POLICY guilds_select_member
  ON public.guilds
  FOR SELECT
  TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_active_guild_member(id)
  );

-- Guild Members policies (read for members of active guilds; mutations exclusively via RPCs)
DROP POLICY IF EXISTS guild_members_select_member ON public.guild_members;
CREATE POLICY guild_members_select_member
  ON public.guild_members
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

-- Guild Invites policies (read strictly for Owner/Admin/Officer of active guild; mutations via RPCs)
DROP POLICY IF EXISTS guild_invites_select_staff ON public.guild_invites;
CREATE POLICY guild_invites_select_staff
  ON public.guild_invites
  FOR SELECT
  TO authenticated
  USING (
    public.has_active_guild_role(
      guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  );

-- Audit Log policies (read strictly for Owner/Admin/Officer of active guild; append-only via RPCs)
DROP POLICY IF EXISTS audit_log_select_staff ON public.audit_log;
CREATE POLICY audit_log_select_staff
  ON public.audit_log
  FOR SELECT
  TO authenticated
  USING (
    public.has_active_guild_role(
      guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  );

-- ============================================================================
-- 3. Authorized Transactional RPCs
-- ============================================================================

-- 3.1 Create guild + owner membership atomically
CREATE OR REPLACE FUNCTION public.create_guild_with_owner(
  p_name text,
  p_slug text,
  p_region text,
  p_timezone text DEFAULT 'Europe/Copenhagen'
)
RETURNS public.guilds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_guild public.guilds;
  v_clean_name text := trim(p_name);
  v_clean_slug text := lower(trim(p_slug));
  v_clean_region text := lower(trim(p_region));
  v_clean_tz text := trim(coalesce(nullif(p_timezone, ''), 'Europe/Copenhagen'));
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'Profile must exist before creating a guild' USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.guilds (name, slug, region, timezone, owner_id)
  VALUES (v_clean_name, v_clean_slug, v_clean_region, v_clean_tz, v_user_id)
  RETURNING * INTO v_guild;

  INSERT INTO public.guild_members (guild_id, user_id, role)
  VALUES (v_guild.id, v_user_id, 'owner');

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_guild.id,
    v_user_id,
    'guild.created',
    'guild',
    v_guild.id::text,
    jsonb_build_object('name', v_guild.name, 'region', v_guild.region, 'timezone', v_guild.timezone)
  );

  RETURN v_guild;
END;
$$;

-- 3.2 Update guild settings (Owner / Admin / Officer)
CREATE OR REPLACE FUNCTION public.update_guild_settings(
  p_guild_id uuid,
  p_name text,
  p_region text,
  p_timezone text
)
RETURNS public.guilds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_guild public.guilds;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to update guild settings' USING ERRCODE = '42501';
  END IF;

  UPDATE public.guilds
  SET
    name = trim(p_name),
    region = lower(trim(p_region)),
    timezone = trim(p_timezone)
  WHERE id = p_guild_id
    AND deleted_at IS NULL
  RETURNING * INTO v_guild;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Guild not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_guild.id,
    v_user_id,
    'guild.settings_updated',
    'guild',
    v_guild.id::text,
    jsonb_build_object('name', v_guild.name, 'region', v_guild.region, 'timezone', v_guild.timezone)
  );

  RETURN v_guild;
END;
$$;

-- 3.3 Create invite link (Owner / Admin / Officer; stores SHA-256 hash only)
CREATE OR REPLACE FUNCTION public.create_guild_invite(
  p_guild_id uuid,
  p_token_hash text,
  p_label text,
  p_expires_at timestamptz,
  p_max_uses integer DEFAULT NULL
)
RETURNS public.guild_invites
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_invite public.guild_invites;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to create invites' USING ERRCODE = '42501';
  END IF;

  IF p_expires_at <= now() THEN
    RAISE EXCEPTION 'Invite expiration must be in the future' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.guild_invites (
    guild_id,
    token_hash,
    label,
    expires_at,
    max_uses,
    created_by
  )
  VALUES (
    p_guild_id,
    p_token_hash,
    nullif(trim(coalesce(p_label, '')), ''),
    p_expires_at,
    p_max_uses,
    v_user_id
  )
  RETURNING * INTO v_invite;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'invite.created',
    'guild_invite',
    v_invite.id::text,
    jsonb_build_object('expires_at', v_invite.expires_at, 'max_uses', v_invite.max_uses)
  );

  RETURN v_invite;
END;
$$;

-- 3.4 Revoke invite link (Owner / Admin / Officer)
CREATE OR REPLACE FUNCTION public.revoke_guild_invite(
  p_guild_id uuid,
  p_invite_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to revoke invites' USING ERRCODE = '42501';
  END IF;

  UPDATE public.guild_invites
  SET revoked_at = now()
  WHERE id = p_invite_id
    AND guild_id = p_guild_id
    AND revoked_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active invite not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'invite.revoked',
    'guild_invite',
    p_invite_id::text,
    '{}'::jsonb
  );
END;
$$;

-- 3.5 Redeem invite link atomically (joins as raider; idempotent for existing members)
CREATE OR REPLACE FUNCTION public.redeem_guild_invite(p_token_hash text)
RETURNS TABLE (
  guild_id uuid,
  guild_slug text,
  guild_name text,
  already_member boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_invite public.guild_invites;
  v_guild public.guilds;
  v_already boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'Profile must exist before redeeming an invite' USING ERRCODE = '23503';
  END IF;

  SELECT *
  INTO v_invite
  FROM public.guild_invites
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite link is invalid' USING ERRCODE = 'P0002';
  END IF;

  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invite link has been revoked' USING ERRCODE = '42501';
  END IF;

  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'Invite link has expired' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_guild
  FROM public.guilds
  WHERE id = v_invite.guild_id
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Guild is no longer active' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.guild_members
    WHERE guild_members.guild_id = v_guild.id
      AND guild_members.user_id = v_user_id
  )
  INTO v_already;

  IF NOT v_already THEN
    IF v_invite.max_uses IS NOT NULL AND v_invite.use_count >= v_invite.max_uses THEN
      RAISE EXCEPTION 'Invite link has reached its usage limit' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.guild_members (guild_id, user_id, role)
    VALUES (v_guild.id, v_user_id, 'raider');

    UPDATE public.guild_invites
    SET use_count = use_count + 1
    WHERE id = v_invite.id;

    INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
    VALUES (
      v_guild.id,
      v_user_id,
      'member.joined_via_invite',
      'guild_member',
      v_user_id::text,
      jsonb_build_object('invite_id', v_invite.id)
    );
  END IF;

  RETURN QUERY SELECT v_guild.id, v_guild.slug, v_guild.name, v_already;
END;
$$;

-- 3.6 Update member role (Owner ONLY; cannot assign 'owner' or modify self)
CREATE OR REPLACE FUNCTION public.update_member_role(
  p_guild_id uuid,
  p_target_user_id uuid,
  p_new_role public.guild_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_old_role public.guild_role;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(p_guild_id, ARRAY['owner']::public.guild_role[]) THEN
    RAISE EXCEPTION 'Only the guild owner can assign privileged roles' USING ERRCODE = '42501';
  END IF;

  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use ownership transfer to assign a new owner' USING ERRCODE = '22023';
  END IF;

  IF p_target_user_id = v_user_id THEN
    RAISE EXCEPTION 'Owner cannot change their own role directly' USING ERRCODE = '22023';
  END IF;

  SELECT role
  INTO v_old_role
  FROM public.guild_members
  WHERE guild_id = p_guild_id
    AND user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user is not a member of this guild' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot demote guild owner via role update' USING ERRCODE = '42501';
  END IF;

  UPDATE public.guild_members
  SET role = p_new_role
  WHERE guild_id = p_guild_id
    AND user_id = p_target_user_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'member.role_updated',
    'guild_member',
    p_target_user_id::text,
    jsonb_build_object('previous_role', v_old_role, 'new_role', p_new_role)
  );
END;
$$;

-- 3.7 Remove guild member (Owner can remove admin/officer/raider; Admin/Officer can remove raider only)
CREATE OR REPLACE FUNCTION public.remove_guild_member(
  p_guild_id uuid,
  p_target_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_role public.guild_role;
  v_target_role public.guild_role;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_target_user_id = v_user_id THEN
    RAISE EXCEPTION 'Use leave_guild to leave the guild yourself' USING ERRCODE = '22023';
  END IF;

  SELECT gm.role
  INTO v_actor_role
  FROM public.guild_members gm
  INNER JOIN public.guilds g ON g.id = gm.guild_id
  WHERE gm.guild_id = p_guild_id
    AND gm.user_id = v_user_id
    AND g.deleted_at IS NULL;

  IF v_actor_role IS NULL OR v_actor_role = 'raider' THEN
    RAISE EXCEPTION 'Insufficient permissions to remove members' USING ERRCODE = '42501';
  END IF;

  SELECT role
  INTO v_target_role
  FROM public.guild_members
  WHERE guild_id = p_guild_id
    AND user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Guild owner cannot be removed' USING ERRCODE = '42501';
  END IF;

  IF v_actor_role IN ('admin', 'officer') AND v_target_role <> 'raider' THEN
    RAISE EXCEPTION 'Only the guild owner can remove admins or officers' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.guild_members
  WHERE guild_id = p_guild_id
    AND user_id = p_target_user_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'member.removed',
    'guild_member',
    p_target_user_id::text,
    jsonb_build_object('removed_role', v_target_role)
  );
END;
$$;

-- 3.8 Leave guild (forbidden for Owner; must transfer or delete first)
CREATE OR REPLACE FUNCTION public.leave_guild(p_guild_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role public.guild_role;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT gm.role
  INTO v_role
  FROM public.guild_members gm
  INNER JOIN public.guilds g ON g.id = gm.guild_id
  WHERE gm.guild_id = p_guild_id
    AND gm.user_id = v_user_id
    AND g.deleted_at IS NULL
  FOR UPDATE;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'You are not a member of this guild' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'owner' THEN
    RAISE EXCEPTION 'Owner cannot leave the guild without transferring ownership or deleting the guild' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.guild_members
  WHERE guild_id = p_guild_id
    AND user_id = v_user_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'member.left',
    'guild_member',
    v_user_id::text,
    jsonb_build_object('previous_role', v_role)
  );
END;
$$;

-- 3.9 Atomic Ownership Transfer (Owner ONLY; previous owner becomes admin)
CREATE OR REPLACE FUNCTION public.transfer_guild_ownership(
  p_guild_id uuid,
  p_new_owner_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_guild public.guilds;
  v_target_role public.guild_role;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = v_user_id THEN
    RAISE EXCEPTION 'You are already the owner of this guild' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_guild
  FROM public.guilds
  WHERE id = p_guild_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Guild not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_guild.owner_id <> v_user_id OR NOT public.has_active_guild_role(p_guild_id, ARRAY['owner']::public.guild_role[]) THEN
    RAISE EXCEPTION 'Only the current guild owner can transfer ownership' USING ERRCODE = '42501';
  END IF;

  SELECT role
  INTO v_target_role
  FROM public.guild_members
  WHERE guild_id = p_guild_id
    AND user_id = p_new_owner_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'New owner must be an existing member of the guild' USING ERRCODE = 'P0002';
  END IF;

  -- Demote current owner to admin first to satisfy single-owner partial unique index
  UPDATE public.guild_members
  SET role = 'admin'
  WHERE guild_id = p_guild_id
    AND user_id = v_user_id;

  UPDATE public.guild_members
  SET role = 'owner'
  WHERE guild_id = p_guild_id
    AND user_id = p_new_owner_user_id;

  UPDATE public.guilds
  SET owner_id = p_new_owner_user_id
  WHERE id = p_guild_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'guild.ownership_transferred',
    'guild',
    p_guild_id::text,
    jsonb_build_object(
      'previous_owner_id', v_user_id,
      'new_owner_id', p_new_owner_user_id,
      'target_previous_role', v_target_role
    )
  );
END;
$$;

-- 3.10 Delete Guild (Owner ONLY; requires exact guild name confirmation; revokes invites)
CREATE OR REPLACE FUNCTION public.delete_guild(
  p_guild_id uuid,
  p_confirm_name text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_guild public.guilds;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_guild
  FROM public.guilds
  WHERE id = p_guild_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Guild not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_guild.owner_id <> v_user_id OR NOT public.has_active_guild_role(p_guild_id, ARRAY['owner']::public.guild_role[]) THEN
    RAISE EXCEPTION 'Only the guild owner can delete the guild' USING ERRCODE = '42501';
  END IF;

  IF trim(coalesce(p_confirm_name, '')) <> v_guild.name THEN
    RAISE EXCEPTION 'Guild name confirmation does not match' USING ERRCODE = '22023';
  END IF;

  UPDATE public.guilds
  SET deleted_at = now()
  WHERE id = p_guild_id;

  UPDATE public.guild_invites
  SET revoked_at = now()
  WHERE guild_id = p_guild_id
    AND revoked_at IS NULL;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'guild.deleted',
    'guild',
    p_guild_id::text,
    jsonb_build_object('name', v_guild.name)
  );
END;
$$;

-- Lock down RPC execution strictly to authenticated users
REVOKE ALL ON FUNCTION public.create_guild_with_owner(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_guild_settings(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_guild_invite(uuid, text, text, timestamptz, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_guild_invite(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.redeem_guild_invite(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_member_role(uuid, uuid, public.guild_role) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remove_guild_member(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.leave_guild(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transfer_guild_ownership(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_guild(uuid, text) FROM PUBLIC;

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
