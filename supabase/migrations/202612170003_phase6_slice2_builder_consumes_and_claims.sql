-- Phase 6 Slice 2:
--   1. Legacy Claim Hardening (no automatic staff approval, no self-approval, no self-reassignment)
--   2. Visual Raid Builder placement_source tracking & Per-Raid-Type Group Blueprints (OD-1 A, OD-5 A)
--   3. Transactional Consume Template In-Place Editor RPC (update_consume_template)
--
-- Security guarantees:
--   - Additive only; migrations 0001..202612170002 remain completely untouched.
--   - All existing approved characters remain untouched.
--   - Every audit_log INSERT uses actor_id (never actor_user_id).
--   - Forced RLS + least-privilege explicit grants (zero anon/PUBLIC privileges).

-- ============================================================================
-- 1. Legacy Character Registration & Claim Review Hardening
-- ============================================================================

-- 1.1 Replace legacy register_guild_character so staff are NEVER auto-approved.
--     Every initial claim and main-character change starts as 'pending' and requires
--     an independent authorized reviewer. Preserves existing 18-parameter signature.
CREATE OR REPLACE FUNCTION public.register_guild_character(
  p_guild_id uuid,
  p_external_id text,
  p_region text,
  p_character_slug text,
  p_name text,
  p_surname text,
  p_level integer,
  p_class_name text,
  p_race_name text,
  p_faction text,
  p_armory_guild_name text,
  p_ruleset text,
  p_main_spec text,
  p_off_spec text,
  p_observed_active_spec text,
  p_observed_alt_spec text,
  p_observed_spec_ambiguous boolean,
  p_specializations_json jsonb
)
RETURNS public.characters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_has_guild_sync boolean;
  v_roster_member public.blizzard_guild_roster_members;
  v_rank_eligible boolean;
  v_has_approved_main boolean;
  v_request_kind text;
  v_character public.characters;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('char_claim:' || p_guild_id::text));

  -- Prevent claiming a character already owned by an approved member in this guild
  IF EXISTS (
    SELECT 1
    FROM public.characters
    WHERE guild_id = p_guild_id
      AND region = lower(trim(p_region))
      AND external_id = trim(p_external_id)
      AND claim_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'This character is already owned by a guild member' USING ERRCODE = '23505';
  END IF;

  -- Prevent duplicate active pending requests for the same player in the same guild
  IF EXISTS (
    SELECT 1
    FROM public.characters
    WHERE guild_id = p_guild_id
      AND user_id = v_user_id
      AND claim_status = 'pending'
  ) THEN
    RAISE EXCEPTION 'You already have a pending character claim or main-change request in this guild'
      USING ERRCODE = '23505';
  END IF;

  -- If Blizzard guild sync is active, enforce rank eligibility
  SELECT EXISTS (
    SELECT 1
    FROM public.blizzard_guild_integrations
    WHERE guild_id = p_guild_id
      AND is_active = true
  ) INTO v_has_guild_sync;

  IF v_has_guild_sync THEN
    SELECT * INTO v_roster_member
    FROM public.blizzard_guild_roster_members
    WHERE guild_id = p_guild_id
      AND external_id = trim(p_external_id);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Character must be in the synced Blizzard guild roster before claiming'
        USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(is_eligible, false) INTO v_rank_eligible
    FROM public.blizzard_guild_ranks
    WHERE guild_id = p_guild_id
      AND rank_index = v_roster_member.blizzard_rank;

    IF NOT coalesce(v_rank_eligible, false) THEN
      RAISE EXCEPTION 'Character Blizzard guild rank is not eligible for claiming'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.characters
    WHERE guild_id = p_guild_id
      AND user_id = v_user_id
      AND claim_status = 'approved'
  ) INTO v_has_approved_main;

  v_request_kind := CASE WHEN v_has_approved_main THEN 'main_change' ELSE 'initial_claim' END;

  INSERT INTO public.characters (
    guild_id,
    user_id,
    external_id,
    region,
    character_slug,
    name,
    surname,
    level,
    class_name,
    race_name,
    faction,
    armory_guild_name,
    ruleset,
    blizzard_rank,
    main_spec,
    off_spec,
    observed_active_spec,
    observed_alt_spec,
    observed_spec_ambiguous,
    claim_status,
    request_kind,
    claim_reviewed_by,
    claim_reviewed_at,
    sync_status,
    last_sync_error,
    fetched_at
  )
  VALUES (
    p_guild_id,
    v_user_id,
    trim(p_external_id),
    lower(trim(p_region)),
    lower(trim(p_character_slug)),
    trim(p_name),
    trim(p_surname),
    p_level,
    trim(p_class_name),
    nullif(trim(coalesce(p_race_name, '')), ''),
    nullif(trim(coalesce(p_faction, '')), ''),
    nullif(trim(coalesce(p_armory_guild_name, '')), ''),
    nullif(trim(coalesce(p_ruleset, '')), ''),
    v_roster_member.blizzard_rank,
    trim(p_main_spec),
    nullif(trim(coalesce(p_off_spec, '')), ''),
    nullif(trim(coalesce(p_observed_active_spec, '')), ''),
    nullif(trim(coalesce(p_observed_alt_spec, '')), ''),
    coalesce(p_observed_spec_ambiguous, false),
    'pending'::public.character_claim_status,
    v_request_kind,
    NULL,
    NULL,
    'ok',
    NULL,
    now()
  )
  RETURNING * INTO v_character;

  INSERT INTO public.character_snapshots (
    character_id,
    guild_id,
    specializations_json,
    observed_active_spec,
    observed_alt_spec,
    observed_spec_ambiguous,
    fetched_at
  )
  VALUES (
    v_character.id,
    p_guild_id,
    coalesce(p_specializations_json, '{}'::jsonb),
    v_character.observed_active_spec,
    v_character.observed_alt_spec,
    v_character.observed_spec_ambiguous,
    v_character.fetched_at
  );

  INSERT INTO public.guild_notifications (
    guild_id,
    category,
    title,
    body,
    actor_user_id,
    related_character_id,
    metadata
  )
  VALUES (
    p_guild_id,
    CASE WHEN v_request_kind = 'main_change' THEN 'main_change_pending' ELSE 'character_claim_pending' END,
    CASE WHEN v_request_kind = 'main_change'
      THEN 'Main change request: ' || v_character.name || ' ' || v_character.surname
      ELSE 'New character claim: ' || v_character.name || ' ' || v_character.surname
    END,
    v_character.class_name || ' · Main: ' || v_character.main_spec ||
      CASE WHEN v_character.off_spec IS NOT NULL THEN ' · Off: ' || v_character.off_spec ELSE '' END,
    v_user_id,
    v_character.id,
    jsonb_build_object(
      'request_kind', v_request_kind,
      'character_slug', v_character.character_slug
    )
  );

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'character.registered',
    'character',
    v_character.id::text,
    jsonb_build_object(
      'character_slug', v_character.character_slug,
      'claim_status', v_character.claim_status,
      'request_kind', v_request_kind
    )
  );

  RETURN v_character;
END;
$$;

-- 1.2 Harden review_character_claim: prevent users from approving their own claims
--     (applies to both initial_claim and main_change; preserves existing approved characters).
CREATE OR REPLACE FUNCTION public.review_character_claim(
  p_guild_id uuid,
  p_character_id uuid,
  p_decision public.character_claim_status
)
RETURNS public.characters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reviewer_id uuid := auth.uid();
  v_target public.characters;
  v_prev_main public.characters;
  v_updated public.characters;
  v_has_guild_sync boolean;
  v_still_eligible boolean;
  v_removed_signups integer := 0;
  v_cleared_slots integer := 0;
BEGIN
  IF v_reviewer_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Only guild Officers, Admins, or Owner can review character claims'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected' USING ERRCODE = '22023';
  END IF;

  -- Serialize reviews per guild for atomic race-condition protection
  PERFORM pg_advisory_xact_lock(hashtext('char_claim:' || p_guild_id::text));

  SELECT * INTO v_target
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character claim not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_target.claim_status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending character claims can be reviewed' USING ERRCODE = '22023';
  END IF;

  -- Strict independent reviewer enforcement: never allow self-approval
  IF p_decision = 'approved' AND v_target.user_id = v_reviewer_id THEN
    RAISE EXCEPTION 'Self-approval is not permitted; another authorized Officer, Admin, or Owner must approve this claim'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.characters
    SET
      claim_status = 'rejected',
      claim_reviewed_by = v_reviewer_id,
      claim_reviewed_at = now(),
      updated_at = now()
    WHERE id = p_character_id
    RETURNING * INTO v_updated;

    INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
    VALUES (
      p_guild_id,
      v_reviewer_id,
      CASE WHEN v_target.request_kind = 'main_change' THEN 'character.main_change_rejected' ELSE 'character.claim_rejected' END,
      'character',
      p_character_id::text,
      jsonb_build_object(
        'requester_user_id', v_target.user_id,
        'character_slug', v_target.character_slug
      )
    );

    RETURN v_updated;
  END IF;

  -- Approval path: revalidate rank eligibility & uniqueness atomically
  SELECT EXISTS (
    SELECT 1 FROM public.blizzard_guild_integrations
    WHERE guild_id = p_guild_id AND is_active = true
  ) INTO v_has_guild_sync;

  IF v_has_guild_sync THEN
    SELECT coalesce(r.is_eligible, false) INTO v_still_eligible
    FROM public.blizzard_guild_roster_members m
    LEFT JOIN public.blizzard_guild_ranks r
      ON r.guild_id = m.guild_id AND r.rank_index = m.blizzard_rank
    WHERE m.guild_id = p_guild_id
      AND m.external_id = v_target.external_id;

    IF NOT FOUND OR NOT v_still_eligible THEN
      RAISE EXCEPTION 'Requested character is no longer rank-eligible in the synced Blizzard guild roster'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Ensure no other player already owns this character
  IF EXISTS (
    SELECT 1 FROM public.characters
    WHERE guild_id = p_guild_id
      AND region = v_target.region
      AND external_id = v_target.external_id
      AND claim_status = 'approved'
      AND id <> p_character_id
  ) THEN
    RAISE EXCEPTION 'Another guild member already owns this character' USING ERRCODE = '23505';
  END IF;

  -- If requester already owns an approved main, release previous main & remove its upcoming signups/slots
  SELECT * INTO v_prev_main
  FROM public.characters
  WHERE guild_id = p_guild_id
    AND user_id = v_target.user_id
    AND claim_status = 'approved'
    AND id <> p_character_id
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.characters
    SET
      claim_status = 'released',
      released_at = now(),
      released_reason = 'main_changed',
      updated_at = now()
    WHERE id = v_prev_main.id;

    DELETE FROM public.raid_signups rs
    USING public.raids rd
    WHERE rs.raid_id = rd.id
      AND rs.guild_id = p_guild_id
      AND rs.character_id = v_prev_main.id
      AND rd.status <> 'cancelled'
      AND rd.start_at > now();
    GET DIAGNOSTICS v_removed_signups = ROW_COUNT;

    UPDATE public.raid_slots sl
    SET
      character_id = NULL,
      user_id = NULL,
      assigned_spec = NULL,
      assigned_role = NULL,
      locked = false,
      snapshot_json = '{}'::jsonb
    FROM public.raid_roster_versions rrv
    INNER JOIN public.raids rd ON rd.id = rrv.raid_id AND rd.guild_id = rrv.guild_id
    WHERE sl.version_id = rrv.id
      AND sl.guild_id = p_guild_id
      AND sl.character_id = v_prev_main.id
      AND rd.status <> 'cancelled'
      AND rd.start_at > now();
    GET DIAGNOSTICS v_cleared_slots = ROW_COUNT;
  END IF;

  -- Approve target character
  UPDATE public.characters
  SET
    claim_status = 'approved',
    claim_reviewed_by = v_reviewer_id,
    claim_reviewed_at = now(),
    updated_at = now()
  WHERE id = p_character_id
  RETURNING * INTO v_updated;

  -- Reject any competing pending claims from other players for the same Blizzard character
  UPDATE public.characters
  SET
    claim_status = 'rejected',
    claim_reviewed_by = v_reviewer_id,
    claim_reviewed_at = now(),
    released_reason = 'competing_claim_approved',
    updated_at = now()
  WHERE guild_id = p_guild_id
    AND region = v_target.region
    AND external_id = v_target.external_id
    AND claim_status = 'pending'
    AND id <> p_character_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_reviewer_id,
    CASE WHEN v_prev_main.id IS NOT NULL THEN 'character.main_change_approved' ELSE 'character.claim_approved' END,
    'character',
    p_character_id::text,
    jsonb_build_object(
      'owner_user_id', v_target.user_id,
      'character_slug', v_target.character_slug,
      'previous_main_id', v_prev_main.id,
      'removed_upcoming_signups', v_removed_signups,
      'cleared_upcoming_slots', v_cleared_slots
    )
  );

  RETURN v_updated;
END;
$$;

-- 1.3 Harden officer_release_or_reassign_character:
--     Prevent bypassing claim review on pending claims and prevent self-reassignment.
CREATE OR REPLACE FUNCTION public.officer_release_or_reassign_character(
  p_guild_id uuid,
  p_character_id uuid,
  p_new_owner_user_id uuid DEFAULT NULL
)
RETURNS public.characters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_char public.characters;
  v_result public.characters;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Only guild Officers, Admins, or Owner can release or reassign characters'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id IS NOT NULL AND p_new_owner_user_id = v_actor_id THEN
    RAISE EXCEPTION 'Self-assignment is not permitted; another authorized Officer, Admin, or Owner must assign a character to you'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('char_claim:' || p_guild_id::text));

  SELECT * INTO v_char
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_char.claim_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved characters can be released or reassigned; use claim review for pending requests'
      USING ERRCODE = '22023';
  END IF;

  -- Remove upcoming signups & slots of the released ownership (historical raids start_at <= now() preserved)
  DELETE FROM public.raid_signups rs
  USING public.raids rd
  WHERE rs.raid_id = rd.id
    AND rs.guild_id = p_guild_id
    AND rs.character_id = v_char.id
    AND rd.status <> 'cancelled'
    AND rd.start_at > now();

  UPDATE public.raid_slots sl
  SET
    character_id = NULL,
    user_id = NULL,
    assigned_spec = NULL,
    assigned_role = NULL,
    locked = false,
    snapshot_json = '{}'::jsonb
  FROM public.raid_roster_versions rrv
  INNER JOIN public.raids rd ON rd.id = rrv.raid_id AND rd.guild_id = rrv.guild_id
  WHERE sl.version_id = rrv.id
    AND sl.guild_id = p_guild_id
    AND sl.character_id = v_char.id
    AND rd.status <> 'cancelled'
    AND rd.start_at > now();

  IF p_new_owner_user_id IS NULL THEN
    UPDATE public.characters
    SET
      claim_status = 'released',
      released_at = now(),
      released_reason = 'officer_released',
      updated_at = now()
    WHERE id = v_char.id
    RETURNING * INTO v_result;

    INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
    VALUES (
      p_guild_id,
      v_actor_id,
      'character.released_by_officer',
      'character',
      v_char.id::text,
      jsonb_build_object('previous_owner_user_id', v_char.user_id, 'character_slug', v_char.character_slug)
    );

    RETURN v_result;
  END IF;

  -- Reassignment: target must be an active guild member
  IF NOT EXISTS (
    SELECT 1 FROM public.guild_members
    WHERE guild_id = p_guild_id AND user_id = p_new_owner_user_id
  ) THEN
    RAISE EXCEPTION 'Target user is not an active member of this guild' USING ERRCODE = '22023';
  END IF;

  -- Release target user's previous approved main if they have one (enforcing 1-main invariant)
  UPDATE public.characters
  SET
    claim_status = 'released',
    released_at = now(),
    released_reason = 'officer_reassigned_new_main',
    updated_at = now()
  WHERE guild_id = p_guild_id
    AND user_id = p_new_owner_user_id
    AND claim_status = 'approved'
    AND id <> v_char.id;

  UPDATE public.characters
  SET
    user_id = p_new_owner_user_id,
    claim_status = 'approved',
    claim_reviewed_by = v_actor_id,
    claim_reviewed_at = now(),
    released_at = NULL,
    released_reason = NULL,
    updated_at = now()
  WHERE id = v_char.id
  RETURNING * INTO v_result;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_actor_id,
    'character.reassigned_by_officer',
    'character',
    v_char.id::text,
    jsonb_build_object(
      'previous_owner_user_id', v_char.user_id,
      'new_owner_user_id', p_new_owner_user_id,
      'character_slug', v_char.character_slug
    )
  );

  RETURN v_result;
END;
$$;

-- ============================================================================
-- 2. Visual Raid Builder: placement_source & Saved Per-Raid-Type Group Blueprints (OD-1 A)
-- ============================================================================

-- Track whether a slot was placed automatically or moved manually (used by Redraft -> Preserve Manual Placements).
-- Preserves existing raid_slots.locked column for historical versions and rollback safety.
ALTER TABLE public.raid_slots
  ADD COLUMN IF NOT EXISTS placement_source text NOT NULL DEFAULT 'auto'
    CHECK (placement_source IN ('auto', 'manual'));

-- Per-guild, per-raid-type saved group blueprints (OD-1 Option A: soft placement preferences).
CREATE TABLE IF NOT EXISTS public.raid_group_blueprints (
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  raid_type_id text NOT NULL,
  size integer NOT NULL CHECK (size IN (10, 20, 40)),
  groups_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, raid_type_id),
  CONSTRAINT fk_raid_group_blueprints_catalog
    FOREIGN KEY (raid_type_id, size)
    REFERENCES public.raid_types (id, size)
);

DROP TRIGGER IF EXISTS trg_raid_group_blueprints_updated_at ON public.raid_group_blueprints;
CREATE TRIGGER trg_raid_group_blueprints_updated_at
  BEFORE UPDATE ON public.raid_group_blueprints
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

REVOKE ALL ON TABLE public.raid_group_blueprints FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.raid_group_blueprints TO authenticated;
GRANT ALL ON TABLE public.raid_group_blueprints TO service_role;

ALTER TABLE public.raid_group_blueprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_group_blueprints FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS raid_group_blueprints_select_member ON public.raid_group_blueprints;
CREATE POLICY raid_group_blueprints_select_member
  ON public.raid_group_blueprints
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

-- Upsert Saved Group Blueprint (Owner/Admin/Officer; size strictly derived from raid_types)
CREATE OR REPLACE FUNCTION public.upsert_raid_group_blueprint(
  p_guild_id uuid,
  p_raid_type_id text,
  p_groups_json jsonb
)
RETURNS public.raid_group_blueprints
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_catalog public.raid_types;
  v_blueprint public.raid_group_blueprints;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to edit raid group blueprints' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_catalog
  FROM public.raid_types
  WHERE id = p_raid_type_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid raid type' USING ERRCODE = '22023';
  END IF;

  IF p_groups_json IS NULL OR jsonb_typeof(p_groups_json) <> 'array' THEN
    RAISE EXCEPTION 'Group blueprint payload must be a JSON array' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_groups_json) > (v_catalog.size / 5) THEN
    RAISE EXCEPTION 'Blueprint cannot exceed % groups for %', (v_catalog.size / 5), v_catalog.name
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.raid_group_blueprints (
    guild_id,
    raid_type_id,
    size,
    groups_json,
    updated_by
  )
  VALUES (
    p_guild_id,
    v_catalog.id,
    v_catalog.size,
    p_groups_json,
    v_user_id
  )
  ON CONFLICT (guild_id, raid_type_id)
  DO UPDATE SET
    groups_json = EXCLUDED.groups_json,
    updated_by = v_user_id,
    updated_at = now()
  RETURNING * INTO v_blueprint;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid_blueprint.saved',
    'raid_group_blueprint',
    v_catalog.id,
    jsonb_build_object(
      'raid_type_id', v_catalog.id,
      'size', v_catalog.size,
      'group_count', jsonb_array_length(p_groups_json)
    )
  );

  RETURN v_blueprint;
END;
$$;

-- Update save_raid_draft_roster to persist placement_source ('auto'|'manual')
-- and store locked = false on new Slice 2 drafts (individual locks superseded).
CREATE OR REPLACE FUNCTION public.save_raid_draft_roster(
  p_guild_id uuid,
  p_raid_id uuid,
  p_expected_revision integer,
  p_slots_json jsonb
)
RETURNS TABLE (
  version_id uuid,
  revision integer,
  status public.raid_status
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_raid public.raids;
  v_next_rev integer;
  v_version_id uuid;
  v_slot jsonb;
  v_slot_index integer;
  v_char_id uuid;
  v_char public.characters;
  v_assigned_spec text;
  v_assigned_role text;
  v_placement_source text;
  v_new_status public.raid_status;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to edit raid drafts' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_raid.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot edit a cancelled raid' USING ERRCODE = '42501';
  END IF;

  IF v_raid.revision <> p_expected_revision THEN
    RAISE EXCEPTION 'REVISION_CONFLICT: Roster was updated by another officer. Reload before saving.' USING ERRCODE = '40001';
  END IF;

  IF jsonb_typeof(p_slots_json) <> 'array' THEN
    RAISE EXCEPTION 'Slots payload must be a JSON array' USING ERRCODE = '22023';
  END IF;

  v_next_rev := v_raid.revision + 1;
  v_new_status := CASE WHEN v_raid.status = 'open' THEN 'drafting'::public.raid_status ELSE v_raid.status END;

  INSERT INTO public.raid_roster_versions (
    raid_id,
    guild_id,
    revision,
    state,
    created_by
  )
  VALUES (
    p_raid_id,
    p_guild_id,
    v_next_rev,
    'draft',
    v_user_id
  )
  RETURNING id INTO v_version_id;

  FOR v_slot IN SELECT * FROM jsonb_array_elements(p_slots_json)
  LOOP
    v_slot_index := (v_slot->>'slotIndex')::integer;
    IF v_slot_index IS NULL OR v_slot_index < 0 OR v_slot_index >= v_raid.size THEN
      RAISE EXCEPTION 'Slot index % is out of bounds for raid size %', v_slot_index, v_raid.size USING ERRCODE = '22023';
    END IF;

    v_char_id := NULLIF(v_slot->>'characterId', '')::uuid;
    v_assigned_spec := NULLIF(trim(coalesce(v_slot->>'assignedSpec', '')), '');
    v_assigned_role := NULLIF(trim(coalesce(v_slot->>'assignedRole', '')), '');
    v_placement_source := CASE
      WHEN lower(coalesce(v_slot->>'placementSource', 'auto')) = 'manual' THEN 'manual'
      ELSE 'auto'
    END;

    IF v_char_id IS NULL THEN
      INSERT INTO public.raid_slots (
        version_id,
        guild_id,
        slot_index,
        character_id,
        user_id,
        assigned_spec,
        assigned_role,
        locked,
        placement_source,
        snapshot_json
      )
      VALUES (
        v_version_id,
        p_guild_id,
        v_slot_index,
        NULL,
        NULL,
        NULL,
        NULL,
        false,
        'auto',
        '{}'::jsonb
      );
    ELSE
      SELECT *
      INTO v_char
      FROM public.characters
      WHERE id = v_char_id
        AND guild_id = p_guild_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Character % does not belong to this guild', v_char_id USING ERRCODE = '23503';
      END IF;

      INSERT INTO public.raid_slots (
        version_id,
        guild_id,
        slot_index,
        character_id,
        user_id,
        assigned_spec,
        assigned_role,
        locked,
        placement_source,
        snapshot_json
      )
      VALUES (
        v_version_id,
        p_guild_id,
        v_slot_index,
        v_char.id,
        v_char.user_id,
        coalesce(v_assigned_spec, v_char.main_spec),
        v_assigned_role,
        false,
        v_placement_source,
        jsonb_build_object(
          'name', v_char.name,
          'surname', v_char.surname,
          'class_name', v_char.class_name,
          'main_spec', v_char.main_spec,
          'off_spec', v_char.off_spec
        )
      );
    END IF;
  END LOOP;

  UPDATE public.raids
  SET
    revision = v_next_rev,
    status = v_new_status
  WHERE id = p_raid_id
    AND guild_id = p_guild_id;

  RETURN QUERY SELECT v_version_id, v_next_rev, v_new_status;
END;
$$;

-- Update publish_raid_roster so placement_source is preserved in immutable published snapshots
CREATE OR REPLACE FUNCTION public.publish_raid_roster(
  p_guild_id uuid,
  p_raid_id uuid,
  p_expected_revision integer
)
RETURNS TABLE (
  version_id uuid,
  revision integer,
  published_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_raid public.raids;
  v_latest_draft public.raid_roster_versions;
  v_next_rev integer;
  v_pub_version_id uuid;
  v_now timestamptz := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to publish raid roster' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_raid.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot publish a cancelled raid' USING ERRCODE = '42501';
  END IF;

  IF v_raid.revision <> p_expected_revision THEN
    RAISE EXCEPTION 'REVISION_CONFLICT: Roster changed before publish. Reload and review before publishing.' USING ERRCODE = '40001';
  END IF;

  SELECT *
  INTO v_latest_draft
  FROM public.raid_roster_versions
  WHERE raid_id = p_raid_id
    AND guild_id = p_guild_id
    AND state = 'draft'
  ORDER BY revision DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create or save a draft roster before publishing' USING ERRCODE = 'P0002';
  END IF;

  v_next_rev := v_raid.revision + 1;

  INSERT INTO public.raid_roster_versions (
    raid_id,
    guild_id,
    revision,
    state,
    created_by,
    published_at
  )
  VALUES (
    p_raid_id,
    p_guild_id,
    v_next_rev,
    'published',
    v_user_id,
    v_now
  )
  RETURNING id INTO v_pub_version_id;

  INSERT INTO public.raid_slots (
    version_id,
    guild_id,
    slot_index,
    character_id,
    user_id,
    assigned_spec,
    assigned_role,
    locked,
    placement_source,
    snapshot_json
  )
  SELECT
    v_pub_version_id,
    p_guild_id,
    s.slot_index,
    s.character_id,
    s.user_id,
    s.assigned_spec,
    s.assigned_role,
    s.locked,
    s.placement_source,
    s.snapshot_json
  FROM public.raid_slots s
  WHERE s.version_id = v_latest_draft.id;

  UPDATE public.raids
  SET
    status = 'published',
    revision = v_next_rev,
    published_revision = v_next_rev
  WHERE id = p_raid_id
    AND guild_id = p_guild_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid.roster_published',
    'raid',
    p_raid_id::text,
    jsonb_build_object('published_revision', v_next_rev, 'version_id', v_pub_version_id)
  );

  RETURN QUERY SELECT v_pub_version_id, v_next_rev, v_now;
END;
$$;

-- ============================================================================
-- 3. Transactional Consume Template In-Place Editor RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_consume_template(
  p_guild_id uuid,
  p_template_id uuid,
  p_name text,
  p_items_json jsonb
)
RETURNS public.consume_templates
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_tpl public.consume_templates;
  v_item jsonb;
  v_count integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to edit consume templates' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_items_json) <> 'array' OR jsonb_array_length(p_items_json) = 0 THEN
    RAISE EXCEPTION 'Template must include at least one consume item' USING ERRCODE = '22023';
  END IF;

  UPDATE public.consume_templates
  SET
    name = trim(p_name),
    updated_at = now()
  WHERE id = p_template_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_tpl;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consume template not found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.consume_template_items
  WHERE template_id = p_template_id
    AND guild_id = p_guild_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items_json)
  LOOP
    INSERT INTO public.consume_template_items (
      template_id,
      guild_id,
      item_name,
      quantity,
      target_class,
      target_role,
      note
    )
    VALUES (
      v_tpl.id,
      p_guild_id,
      trim(v_item->>'itemName'),
      (v_item->>'quantity')::integer,
      NULLIF(trim(coalesce(v_item->>'targetClass', '')), ''),
      NULLIF(lower(trim(coalesce(v_item->>'targetRole', ''))), ''),
      NULLIF(trim(coalesce(v_item->>'note', '')), '')
    );
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'consume_template.updated',
    'consume_template',
    v_tpl.id::text,
    jsonb_build_object('name', v_tpl.name, 'item_count', v_count)
  );

  RETURN v_tpl;
END;
$$;

-- ============================================================================
-- 4. Explicit Least-Privilege Function Grants (zero PUBLIC/anon access)
-- ============================================================================

REVOKE ALL ON FUNCTION public.register_guild_character(uuid, text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, boolean, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_character_claim(uuid, uuid, public.character_claim_status) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.officer_release_or_reassign_character(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_raid_group_blueprint(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_raid_draft_roster(uuid, uuid, integer, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_raid_roster(uuid, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_consume_template(uuid, uuid, text, jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.register_guild_character(uuid, text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, boolean, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.review_character_claim(uuid, uuid, public.character_claim_status) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.officer_release_or_reassign_character(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_raid_group_blueprint(uuid, text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_raid_draft_roster(uuid, uuid, integer, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publish_raid_roster(uuid, uuid, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_consume_template(uuid, uuid, text, jsonb) TO authenticated, service_role;
