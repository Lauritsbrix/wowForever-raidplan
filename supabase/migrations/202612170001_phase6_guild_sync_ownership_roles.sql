-- Phase 6 (Slice 1): Blizzard Guild Sync, Rank Filtering, 1-Main-Per-User Claim Ownership,
-- Manual Role Selection, Immutable Signup Role Snapshots & Officer Dashboard Notifications.
-- Strictly additive; prior migrations (202612150001 - 202612160002) remain unmodified.
-- Implements approved Owner Decisions: D-21 (OD-8 Revised C), D-22 (OD-9 A), D-23 (OD-10 B).

-- Add 'released' status to character_claim_status for OD-10 B ownership release & main switches
-- (Referenced inside PL/pgSQL runtime bodies only, never in top-level DDL predicates, to stay transaction-safe.)
ALTER TYPE public.character_claim_status ADD VALUE IF NOT EXISTS 'released';

-- ============================================================================
-- 1. Blizzard Guild Integration, Configurable Ranks & Synced Roster Cache
--    (OD-8 Revised C: public.characters is NOT bulk-populated; roster lives here)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.blizzard_guild_integrations (
  guild_id uuid PRIMARY KEY REFERENCES public.guilds(id) ON DELETE CASCADE,
  region text NOT NULL CHECK (region IN ('eu', 'us', 'kr', 'tw')),
  blizzard_guild_id text NOT NULL CHECK (char_length(trim(blizzard_guild_id)) BETWEEN 1 AND 64),
  guild_slug text NOT NULL CHECK (char_length(trim(guild_slug)) BETWEEN 2 AND 80),
  guild_name text NOT NULL CHECK (char_length(trim(guild_name)) BETWEEN 1 AND 100),
  faction text CHECK (faction IS NULL OR char_length(trim(faction)) <= 32),
  reported_member_count integer CHECK (reported_member_count IS NULL OR reported_member_count >= 0),
  is_active boolean NOT NULL DEFAULT true,
  last_synced_at timestamptz,
  last_sync_status text NOT NULL DEFAULT 'never' CHECK (last_sync_status IN ('never', 'ok', 'error')),
  last_sync_error text,
  last_sync_summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  linked_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- OD-9 Option A: One active application guild per (region, immutable blizzard_guild_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_blizzard_guild_unique_active_identity
  ON public.blizzard_guild_integrations (region, blizzard_guild_id)
  WHERE is_active = true;

DROP TRIGGER IF EXISTS trg_blizzard_guild_integrations_updated_at ON public.blizzard_guild_integrations;
CREATE TRIGGER trg_blizzard_guild_integrations_updated_at
  BEFORE UPDATE ON public.blizzard_guild_integrations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.blizzard_guild_ranks (
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  rank_index integer NOT NULL CHECK (rank_index BETWEEN 0 AND 99),
  label text NOT NULL CHECK (char_length(trim(label)) BETWEEN 1 AND 40),
  is_eligible boolean NOT NULL DEFAULT false,
  last_seen_member_count integer NOT NULL DEFAULT 0 CHECK (last_seen_member_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, rank_index)
);

DROP TRIGGER IF EXISTS trg_blizzard_guild_ranks_updated_at ON public.blizzard_guild_ranks;
CREATE TRIGGER trg_blizzard_guild_ranks_updated_at
  BEFORE UPDATE ON public.blizzard_guild_ranks
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.blizzard_guild_roster_members (
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  external_id text NOT NULL CHECK (char_length(trim(external_id)) BETWEEN 1 AND 64),
  character_slug text NOT NULL CHECK (char_length(trim(character_slug)) BETWEEN 2 AND 80),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 40),
  surname text NOT NULL DEFAULT '' CHECK (char_length(trim(surname)) <= 40),
  level integer CHECK (level IS NULL OR level BETWEEN 1 AND 100),
  class_id integer,
  class_name text NOT NULL CHECK (char_length(trim(class_name)) BETWEEN 1 AND 40),
  race_name text CHECK (race_name IS NULL OR char_length(trim(race_name)) <= 40),
  faction text CHECK (faction IS NULL OR char_length(trim(faction)) <= 32),
  blizzard_rank integer NOT NULL CHECK (blizzard_rank BETWEEN 0 AND 99),
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_blizzard_roster_guild_rank
  ON public.blizzard_guild_roster_members (guild_id, blizzard_rank);

CREATE INDEX IF NOT EXISTS idx_blizzard_roster_guild_name
  ON public.blizzard_guild_roster_members (guild_id, lower(name));

-- ============================================================================
-- 2. Minimal Additive Columns & Constraints on characters & raid_signups
-- ============================================================================

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS class_id integer,
  ADD COLUMN IF NOT EXISTS main_spec_id integer,
  ADD COLUMN IF NOT EXISTS off_spec_id integer,
  ADD COLUMN IF NOT EXISTS main_role text CHECK (main_role IS NULL OR main_role IN ('tank', 'healer', 'dps')),
  ADD COLUMN IF NOT EXISTS off_role text CHECK (off_role IS NULL OR off_role IN ('tank', 'healer', 'dps')),
  ADD COLUMN IF NOT EXISTS blizzard_rank integer CHECK (blizzard_rank IS NULL OR blizzard_rank BETWEEN 0 AND 99),
  ADD COLUMN IF NOT EXISTS request_kind text NOT NULL DEFAULT 'initial_claim' CHECK (request_kind IN ('initial_claim', 'main_change')),
  ADD COLUMN IF NOT EXISTS released_at timestamptz,
  ADD COLUMN IF NOT EXISTS released_reason text;

-- Safe backfill of verified Paladin IDs & roles for existing Phase 2 rows (zero unverified guesses)
UPDATE public.characters
SET
  class_id = COALESCE(class_id, CASE WHEN lower(class_name) = 'paladin' THEN 2 ELSE NULL END),
  main_spec_id = COALESCE(
    main_spec_id,
    CASE
      WHEN lower(class_name) = 'paladin' AND lower(main_spec) = 'holy' THEN 594
      WHEN lower(class_name) = 'paladin' AND lower(main_spec) = 'protection' THEN 267
      WHEN lower(class_name) = 'paladin' AND lower(main_spec) = 'retribution' THEN 184
      ELSE NULL
    END
  ),
  off_spec_id = COALESCE(
    off_spec_id,
    CASE
      WHEN lower(class_name) = 'paladin' AND lower(coalesce(off_spec, '')) = 'holy' THEN 594
      WHEN lower(class_name) = 'paladin' AND lower(coalesce(off_spec, '')) = 'protection' THEN 267
      WHEN lower(class_name) = 'paladin' AND lower(coalesce(off_spec, '')) = 'retribution' THEN 184
      ELSE NULL
    END
  ),
  main_role = COALESCE(
    main_role,
    CASE
      WHEN lower(class_name) = 'paladin' AND lower(main_spec) = 'holy' THEN 'healer'
      WHEN lower(class_name) = 'paladin' AND lower(main_spec) = 'protection' THEN 'tank'
      WHEN lower(class_name) = 'paladin' AND lower(main_spec) = 'retribution' THEN 'dps'
      ELSE NULL
    END
  ),
  off_role = COALESCE(
    off_role,
    CASE
      WHEN lower(class_name) = 'paladin' AND lower(coalesce(off_spec, '')) = 'holy' THEN 'healer'
      WHEN lower(class_name) = 'paladin' AND lower(coalesce(off_spec, '')) = 'protection' THEN 'tank'
      WHEN lower(class_name) = 'paladin' AND lower(coalesce(off_spec, '')) = 'retribution' THEN 'dps'
      ELSE NULL
    END
  )
WHERE lower(class_name) = 'paladin';

-- Narrow character uniqueness to approved ownership so competing pending claims can be reviewed by officers,
-- while enforcing strictly 1 approved main and at most 1 active pending request per player per guild.
DROP INDEX IF EXISTS public.idx_characters_unique_active_external;
DROP INDEX IF EXISTS public.idx_characters_unique_active_slug;

CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_unique_approved_external
  ON public.characters (guild_id, region, external_id)
  WHERE claim_status = 'approved';

CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_unique_approved_slug
  ON public.characters (guild_id, region, lower(character_slug))
  WHERE claim_status = 'approved';

CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_one_approved_main_per_user
  ON public.characters (guild_id, user_id)
  WHERE claim_status = 'approved';

CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_one_pending_request_per_user
  ON public.characters (guild_id, user_id)
  WHERE claim_status = 'pending';

-- Immutable signup role & spec snapshots (changing a character's role never silently mutates existing signups)
ALTER TABLE public.raid_signups
  ADD COLUMN IF NOT EXISTS signup_main_spec text,
  ADD COLUMN IF NOT EXISTS signup_main_role text CHECK (signup_main_role IS NULL OR signup_main_role IN ('tank', 'healer', 'dps')),
  ADD COLUMN IF NOT EXISTS signup_off_spec text,
  ADD COLUMN IF NOT EXISTS signup_off_role text CHECK (signup_off_role IS NULL OR signup_off_role IN ('tank', 'healer', 'dps'));

UPDATE public.raid_signups rs
SET
  signup_main_spec = COALESCE(rs.signup_main_spec, c.main_spec),
  signup_main_role = COALESCE(rs.signup_main_role, c.main_role),
  signup_off_spec = COALESCE(rs.signup_off_spec, c.off_spec),
  signup_off_role = COALESCE(rs.signup_off_role, c.off_role)
FROM public.characters c
WHERE c.id = rs.character_id
  AND c.guild_id = rs.guild_id
  AND rs.signup_main_spec IS NULL;

-- ============================================================================
-- 3. Officer Dashboard Notifications (Phase 6G Foundation — Staff Only)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.guild_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (
    category IN (
      'character_role_changed',
      'claim_requested',
      'main_change_requested',
      'guild_sync_issue',
      'rank_eligibility_lost',
      'withdrawal',
      'replacement_pending',
      'replacement_accepted',
      'replacement_declined',
      'replacement_unavailable',
      'replacement_dm_failed',
      'discord_publish_failed',
      'slot_vacant'
    )
  ),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 500),
  actor_user_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  entity_id uuid,
  raid_id uuid REFERENCES public.raids(id) ON DELETE CASCADE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  dismissed_at timestamptz,
  dismissed_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guild_notifications_active
  ON public.guild_notifications (guild_id, created_at DESC)
  WHERE dismissed_at IS NULL;

-- ============================================================================
-- 4. Least-Privilege Grants & Forced Row Level Security
-- ============================================================================

REVOKE ALL ON TABLE
  public.blizzard_guild_integrations,
  public.blizzard_guild_ranks,
  public.blizzard_guild_roster_members,
  public.guild_notifications
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
  public.blizzard_guild_integrations,
  public.blizzard_guild_ranks,
  public.blizzard_guild_roster_members,
  public.guild_notifications
TO authenticated;

GRANT ALL ON TABLE
  public.blizzard_guild_integrations,
  public.blizzard_guild_ranks,
  public.blizzard_guild_roster_members,
  public.guild_notifications
TO service_role;

ALTER TABLE public.blizzard_guild_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blizzard_guild_integrations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.blizzard_guild_ranks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blizzard_guild_ranks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.blizzard_guild_roster_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blizzard_guild_roster_members FORCE ROW LEVEL SECURITY;

ALTER TABLE public.guild_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_notifications FORCE ROW LEVEL SECURITY;

-- Active guild members can read guild link status, ranks, and synced roster (for searchable claim flow)
DROP POLICY IF EXISTS blizzard_guild_integrations_select_member ON public.blizzard_guild_integrations;
CREATE POLICY blizzard_guild_integrations_select_member
  ON public.blizzard_guild_integrations
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS blizzard_guild_ranks_select_member ON public.blizzard_guild_ranks;
CREATE POLICY blizzard_guild_ranks_select_member
  ON public.blizzard_guild_ranks
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS blizzard_guild_roster_members_select_member ON public.blizzard_guild_roster_members;
CREATE POLICY blizzard_guild_roster_members_select_member
  ON public.blizzard_guild_roster_members
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

-- Officer notifications are strictly restricted to guild Owner/Admin/Officer
DROP POLICY IF EXISTS guild_notifications_select_staff ON public.guild_notifications;
CREATE POLICY guild_notifications_select_staff
  ON public.guild_notifications
  FOR SELECT
  TO authenticated
  USING (
    public.has_active_guild_role(
      guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  );

-- ============================================================================
-- 5. Authorized Transactional RPCs
-- ============================================================================

-- 5.1 Configure or update Blizzard guild connection (OD-9 Option A)
CREATE OR REPLACE FUNCTION public.upsert_blizzard_guild_integration(
  p_guild_id uuid,
  p_region text,
  p_blizzard_guild_id text,
  p_guild_slug text,
  p_guild_name text,
  p_faction text,
  p_reported_member_count integer,
  p_confirm_link_change boolean DEFAULT false
)
RETURNS public.blizzard_guild_integrations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.blizzard_guild_integrations;
  v_row public.blizzard_guild_integrations;
  v_conflict_guild_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Only guild Officers, Admins, or Owner can configure Blizzard guild sync'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('blizzard_sync:' || p_guild_id::text));

  SELECT * INTO v_existing
  FROM public.blizzard_guild_integrations
  WHERE guild_id = p_guild_id;

  -- OD-9 A: Changing an already-established Blizzard guild link requires Owner/Admin + explicit confirmation
  IF FOUND AND (
    v_existing.region <> p_region
    OR v_existing.blizzard_guild_id <> trim(p_blizzard_guild_id)
  ) THEN
    IF NOT public.has_active_guild_role(
      p_guild_id,
      ARRAY['owner', 'admin']::public.guild_role[]
    ) THEN
      RAISE EXCEPTION 'Only the guild Owner or an Admin can change an established Blizzard guild link'
        USING ERRCODE = '42501';
    END IF;
    IF NOT p_confirm_link_change THEN
      RAISE EXCEPTION 'LINK_CHANGE_CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Deactivate any stale Blizzard guild link belonging to soft-deleted app guilds
  UPDATE public.blizzard_guild_integrations b
  SET is_active = false, updated_at = now()
  FROM public.guilds g
  WHERE g.id = b.guild_id
    AND g.deleted_at IS NOT NULL
    AND b.is_active = true
    AND b.region = p_region
    AND b.blizzard_guild_id = trim(p_blizzard_guild_id);

  -- OD-9 A: Enforce 1 active app guild per (region, immutable blizzard_guild_id)
  SELECT b.guild_id INTO v_conflict_guild_id
  FROM public.blizzard_guild_integrations b
  INNER JOIN public.guilds g ON g.id = b.guild_id
  WHERE b.region = p_region
    AND b.blizzard_guild_id = trim(p_blizzard_guild_id)
    AND b.is_active = true
    AND g.deleted_at IS NULL
    AND b.guild_id <> p_guild_id
  LIMIT 1;

  IF v_conflict_guild_id IS NOT NULL THEN
    RAISE EXCEPTION 'This Blizzard guild is already linked to another active guild in this application'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.blizzard_guild_integrations (
    guild_id, region, blizzard_guild_id, guild_slug, guild_name,
    faction, reported_member_count, is_active, linked_by
  )
  VALUES (
    p_guild_id, p_region, trim(p_blizzard_guild_id), lower(trim(p_guild_slug)),
    trim(p_guild_name), p_faction, p_reported_member_count, true, v_user_id
  )
  ON CONFLICT (guild_id) DO UPDATE SET
    region = EXCLUDED.region,
    blizzard_guild_id = EXCLUDED.blizzard_guild_id,
    guild_slug = EXCLUDED.guild_slug,
    guild_name = EXCLUDED.guild_name,
    faction = EXCLUDED.faction,
    reported_member_count = EXCLUDED.reported_member_count,
    is_active = true,
    linked_by = EXCLUDED.linked_by,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'blizzard_guild.linked',
    'blizzard_guild_integration',
    p_guild_id,
    jsonb_build_object(
      'region', v_row.region,
      'blizzard_guild_id', v_row.blizzard_guild_id,
      'guild_slug', v_row.guild_slug,
      'guild_name', v_row.guild_name
    )
  );

  RETURN v_row;
END;
$$;

-- 5.2 Save configurable rank display labels & eligibility flags
CREATE OR REPLACE FUNCTION public.save_blizzard_guild_ranks(
  p_guild_id uuid,
  p_ranks_json jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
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
    RAISE EXCEPTION 'Only guild Officers, Admins, or Owner can configure rank eligibility'
      USING ERRCODE = '42501';
  END IF;

  IF p_ranks_json IS NULL OR jsonb_typeof(p_ranks_json) <> 'array' THEN
    RAISE EXCEPTION 'Invalid rank configuration payload' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_ranks_json)
  LOOP
    INSERT INTO public.blizzard_guild_ranks (
      guild_id, rank_index, label, is_eligible
    )
    VALUES (
      p_guild_id,
      (v_item->>'rankIndex')::integer,
      left(trim(coalesce(v_item->>'label', 'Rank ' || (v_item->>'rankIndex'))), 40),
      coalesce((v_item->>'isEligible')::boolean, false)
    )
    ON CONFLICT (guild_id, rank_index) DO UPDATE SET
      label = EXCLUDED.label,
      is_eligible = EXCLUDED.is_eligible,
      updated_at = now();
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'blizzard_guild.ranks_updated',
    'blizzard_guild_ranks',
    p_guild_id,
    jsonb_build_object('rank_count', v_count)
  );

  RETURN v_count;
END;
$$;

-- 5.3 Record failed guild sync cleanly while preserving last valid snapshot
CREATE OR REPLACE FUNCTION public.record_blizzard_guild_sync_failure(
  p_guild_id uuid,
  p_error_message text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_clean_err text := left(coalesce(nullif(trim(p_error_message), ''), 'Guild synchronization failed'), 300);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions' USING ERRCODE = '42501';
  END IF;

  UPDATE public.blizzard_guild_integrations
  SET
    last_sync_status = 'error',
    last_sync_error = v_clean_err,
    updated_at = now()
  WHERE guild_id = p_guild_id;

  INSERT INTO public.guild_notifications (
    guild_id, category, title, body, actor_user_id
  )
  VALUES (
    p_guild_id,
    'guild_sync_issue',
    'Blizzard guild sync failed',
    v_clean_err || ' — last valid guild roster snapshot was preserved.',
    v_user_id
  );

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'blizzard_guild.sync_failed',
    'blizzard_guild_integration',
    p_guild_id,
    jsonb_build_object('error', v_clean_err)
  );
END;
$$;

-- 5.4 Commit verified manual Sync Guild atomically (OD-8 Revised C + OD-10 Option B)
CREATE OR REPLACE FUNCTION public.commit_blizzard_guild_sync(
  p_guild_id uuid,
  p_region text,
  p_blizzard_guild_id text,
  p_guild_slug text,
  p_guild_name text,
  p_faction text,
  p_reported_member_count integer,
  p_members_json jsonb,
  p_confirm_raid_impact boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_member_count integer;
  v_eligible_count integer := 0;
  v_excluded_count integer := 0;
  v_released_count integer := 0;
  v_removed_signups integer := 0;
  v_cleared_slots integer := 0;
  v_impacted_count integer := 0;
  v_disqualified_ids uuid[];
  v_released_names text[];
  v_summary jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Only guild Officers, Admins, or Owner can synchronize the Blizzard guild'
      USING ERRCODE = '42501';
  END IF;

  IF p_members_json IS NULL OR jsonb_typeof(p_members_json) <> 'array' THEN
    RAISE EXCEPTION 'Malformed roster payload' USING ERRCODE = '22023';
  END IF;

  v_member_count := jsonb_array_length(p_members_json);
  IF coalesce(p_reported_member_count, 0) > 0 AND v_member_count = 0 THEN
    RAISE EXCEPTION 'Refusing to apply empty roster snapshot' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent syncs per guild
  PERFORM pg_advisory_xact_lock(hashtext('blizzard_sync:' || p_guild_id::text));

  -- Ensure integration exists & matches linked Blizzard guild identity
  IF NOT EXISTS (
    SELECT 1
    FROM public.blizzard_guild_integrations
    WHERE guild_id = p_guild_id
      AND region = p_region
      AND blizzard_guild_id = trim(p_blizzard_guild_id)
  ) THEN
    RAISE EXCEPTION 'Blizzard guild integration does not match configured guild identity'
      USING ERRCODE = '22023';
  END IF;

  -- Stage incoming roster in a temp table for set-based diff & upsert
  CREATE TEMP TABLE tmp_incoming_roster (
    external_id text PRIMARY KEY,
    character_slug text NOT NULL,
    name text NOT NULL,
    surname text NOT NULL,
    level integer,
    class_id integer,
    class_name text NOT NULL,
    race_name text,
    faction text,
    blizzard_rank integer NOT NULL
  ) ON COMMIT DROP;

  INSERT INTO tmp_incoming_roster (
    external_id, character_slug, name, surname, level,
    class_id, class_name, race_name, faction, blizzard_rank
  )
  SELECT DISTINCT ON (m->>'externalId')
    trim(m->>'externalId'),
    lower(trim(m->>'characterSlug')),
    trim(m->>'name'),
    coalesce(trim(m->>'surname'), ''),
    NULLIF(m->>'level', '')::integer,
    NULLIF(m->>'classId', '')::integer,
    trim(m->>'className'),
    NULLIF(trim(coalesce(m->>'raceName', '')), ''),
    NULLIF(trim(coalesce(m->>'faction', '')), ''),
    (m->>'rank')::integer
  FROM jsonb_array_elements(p_members_json) AS m
  WHERE trim(coalesce(m->>'externalId', '')) <> '';

  -- Ensure every observed numeric rank has a row in blizzard_guild_ranks (default ineligible until officer enables)
  INSERT INTO public.blizzard_guild_ranks (guild_id, rank_index, label, is_eligible, last_seen_member_count)
  SELECT
    p_guild_id,
    t.blizzard_rank,
    'Rank ' || t.blizzard_rank::text,
    false,
    count(*)::integer
  FROM tmp_incoming_roster t
  GROUP BY t.blizzard_rank
  ON CONFLICT (guild_id, rank_index) DO UPDATE SET
    last_seen_member_count = EXCLUDED.last_seen_member_count,
    updated_at = now();

  -- Reset member counts to 0 for ranks not present in the latest snapshot (keep custom labels/eligibility)
  UPDATE public.blizzard_guild_ranks r
  SET last_seen_member_count = 0, updated_at = now()
  WHERE r.guild_id = p_guild_id
    AND NOT EXISTS (
      SELECT 1 FROM tmp_incoming_roster t WHERE t.blizzard_rank = r.rank_index
    );

  -- Compute eligible vs excluded counts
  SELECT
    count(*) FILTER (WHERE coalesce(r.is_eligible, false) = true),
    count(*) FILTER (WHERE coalesce(r.is_eligible, false) = false)
  INTO v_eligible_count, v_excluded_count
  FROM tmp_incoming_roster t
  LEFT JOIN public.blizzard_guild_ranks r
    ON r.guild_id = p_guild_id AND r.rank_index = t.blizzard_rank;

  -- Identify approved claimed characters that lost an eligible rank or left the Blizzard guild
  SELECT
    coalesce(array_agg(c.id), ARRAY[]::uuid[]),
    coalesce(array_agg(trim(c.name || ' ' || c.surname)), ARRAY[]::text[])
  INTO v_disqualified_ids, v_released_names
  FROM public.characters c
  LEFT JOIN tmp_incoming_roster t ON t.external_id = c.external_id
  LEFT JOIN public.blizzard_guild_ranks r
    ON r.guild_id = p_guild_id AND r.rank_index = t.blizzard_rank
  WHERE c.guild_id = p_guild_id
    AND c.claim_status = 'approved'
    AND (
      t.external_id IS NULL
      OR coalesce(r.is_eligible, false) = false
    );

  -- Check upcoming raid impact for any disqualified approved character
  IF coalesce(array_length(v_disqualified_ids, 1), 0) > 0 THEN
    SELECT count(*) INTO v_impacted_count
    FROM (
      SELECT rs.raid_id
      FROM public.raid_signups rs
      INNER JOIN public.raids rd ON rd.id = rs.raid_id AND rd.guild_id = rs.guild_id
      WHERE rs.guild_id = p_guild_id
        AND rs.character_id = ANY(v_disqualified_ids)
        AND rd.status <> 'cancelled'
        AND rd.start_at > now()
      UNION
      SELECT rrv.raid_id
      FROM public.raid_slots sl
      INNER JOIN public.raid_roster_versions rrv ON rrv.id = sl.version_id AND rrv.guild_id = sl.guild_id
      INNER JOIN public.raids rd ON rd.id = rrv.raid_id AND rd.guild_id = rrv.guild_id
      WHERE sl.guild_id = p_guild_id
        AND sl.character_id = ANY(v_disqualified_ids)
        AND rd.status <> 'cancelled'
        AND rd.start_at > now()
    ) impacted;

    IF v_impacted_count > 0 AND NOT p_confirm_raid_impact THEN
      RAISE EXCEPTION 'SYNC_CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Replace synced roster cache atomically (NEVER bulk-inserts into public.characters)
  DELETE FROM public.blizzard_guild_roster_members WHERE guild_id = p_guild_id;

  INSERT INTO public.blizzard_guild_roster_members (
    guild_id, external_id, character_slug, name, surname, level,
    class_id, class_name, race_name, faction, blizzard_rank, synced_at
  )
  SELECT
    p_guild_id, external_id, character_slug, name, surname, level,
    class_id, class_name, race_name, faction, blizzard_rank, now()
  FROM tmp_incoming_roster;

  -- Update metadata, renames (by stable external_id), and rank for still-eligible approved characters
  -- Never overwrites confirmed manual main_spec, off_spec, main_role, or off_role
  UPDATE public.characters c
  SET
    character_slug = t.character_slug,
    name = t.name,
    surname = t.surname,
    level = coalesce(t.level, c.level),
    class_id = coalesce(t.class_id, c.class_id),
    class_name = t.class_name,
    race_name = coalesce(t.race_name, c.race_name),
    faction = coalesce(t.faction, c.faction),
    blizzard_rank = t.blizzard_rank,
    updated_at = now()
  FROM tmp_incoming_roster t
  INNER JOIN public.blizzard_guild_ranks r
    ON r.guild_id = p_guild_id AND r.rank_index = t.blizzard_rank AND r.is_eligible = true
  WHERE c.guild_id = p_guild_id
    AND c.external_id = t.external_id
    AND c.claim_status = 'approved';

  -- Reject any pending claims whose requested character left the guild or lost rank eligibility
  UPDATE public.characters c
  SET
    claim_status = 'rejected',
    claim_reviewed_by = v_user_id,
    claim_reviewed_at = now(),
    released_reason = 'rank_ineligible_during_sync',
    updated_at = now()
  WHERE c.guild_id = p_guild_id
    AND c.claim_status = 'pending'
    AND NOT EXISTS (
      SELECT 1
      FROM tmp_incoming_roster t
      INNER JOIN public.blizzard_guild_ranks r
        ON r.guild_id = p_guild_id AND r.rank_index = t.blizzard_rank AND r.is_eligible = true
      WHERE t.external_id = c.external_id
    );

  -- OD-10 Option B: Immediately release ownership for disqualified approved characters & clean upcoming raids
  IF coalesce(array_length(v_disqualified_ids, 1), 0) > 0 THEN
    UPDATE public.characters c
    SET
      claim_status = 'released',
      blizzard_rank = t.blizzard_rank,
      released_at = now(),
      released_reason = CASE
        WHEN t.external_id IS NULL THEN 'left_blizzard_guild'
        ELSE 'rank_ineligible'
      END,
      updated_at = now()
    FROM (
      SELECT unnest(v_disqualified_ids) AS id
    ) d
    LEFT JOIN tmp_incoming_roster t
      ON t.external_id = (SELECT ch.external_id FROM public.characters ch WHERE ch.id = d.id)
    WHERE c.id = d.id
      AND c.guild_id = p_guild_id;

    GET DIAGNOSTICS v_released_count = ROW_COUNT;

    -- Remove upcoming raid signups (preserving all historical raids where start_at <= now())
    DELETE FROM public.raid_signups rs
    USING public.raids rd
    WHERE rs.raid_id = rd.id
      AND rs.guild_id = p_guild_id
      AND rs.character_id = ANY(v_disqualified_ids)
      AND rd.status <> 'cancelled'
      AND rd.start_at > now();

    GET DIAGNOSTICS v_removed_signups = ROW_COUNT;

    -- Clear upcoming roster slots (historical raids start_at <= now() remain immutable)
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
      AND sl.character_id = ANY(v_disqualified_ids)
      AND rd.status <> 'cancelled'
      AND rd.start_at > now();

    GET DIAGNOSTICS v_cleared_slots = ROW_COUNT;

    INSERT INTO public.guild_notifications (
      guild_id, category, title, body, actor_user_id, metadata
    )
    VALUES (
      p_guild_id,
      'rank_eligibility_lost',
      v_released_count::text || ' character(s) released after guild sync',
      'Ownership released due to rank eligibility loss or guild departure: ' ||
        left(array_to_string(v_released_names, ', '), 320),
      v_user_id,
      jsonb_build_object(
        'released_count', v_released_count,
        'removed_signups', v_removed_signups,
        'cleared_slots', v_cleared_slots
      )
    );
  END IF;

  v_summary := jsonb_build_object(
    'total_roster_members', (SELECT count(*) FROM tmp_incoming_roster),
    'eligible_roster_members', v_eligible_count,
    'excluded_roster_members', v_excluded_count,
    'released_characters', v_released_count,
    'removed_upcoming_signups', v_removed_signups,
    'cleared_upcoming_slots', v_cleared_slots
  );

  UPDATE public.blizzard_guild_integrations
  SET
    guild_slug = lower(trim(p_guild_slug)),
    guild_name = trim(p_guild_name),
    faction = coalesce(p_faction, faction),
    reported_member_count = p_reported_member_count,
    last_synced_at = now(),
    last_sync_status = 'ok',
    last_sync_error = NULL,
    last_sync_summary_json = v_summary,
    updated_at = now()
  WHERE guild_id = p_guild_id;

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'blizzard_guild.synced',
    'blizzard_guild_integration',
    p_guild_id,
    v_summary
  );

  RETURN v_summary;
END;
$$;

-- 5.5 Submit an initial claim or Change Main Character request (ALWAYS starts as pending — officer approval required)
CREATE OR REPLACE FUNCTION public.submit_character_claim(
  p_guild_id uuid,
  p_external_id text,
  p_region text,
  p_character_slug text,
  p_name text,
  p_surname text,
  p_level integer,
  p_class_id integer,
  p_class_name text,
  p_race_name text,
  p_faction text,
  p_armory_guild_name text,
  p_ruleset text,
  p_blizzard_rank integer,
  p_main_spec text,
  p_main_spec_id integer,
  p_main_role text,
  p_off_spec text,
  p_off_spec_id integer,
  p_off_role text,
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
  v_is_eligible_in_cache boolean;
  v_cached_rank integer;
  v_existing_main_id uuid;
  v_request_kind text;
  v_character public.characters;
  v_clean_off_spec text := NULLIF(trim(coalesce(p_off_spec, '')), '');
  v_clean_off_role text := CASE WHEN NULLIF(trim(coalesce(p_off_spec, '')), '') IS NULL THEN NULL ELSE p_off_role END;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  IF p_main_role IS NULL OR p_main_role NOT IN ('tank', 'healer', 'dps') THEN
    RAISE EXCEPTION 'A confirmed main raid role (Tank, Healer, or DPS) is required' USING ERRCODE = '22023';
  END IF;

  IF v_clean_off_spec IS NOT NULL AND (v_clean_off_role IS NULL OR v_clean_off_role NOT IN ('tank', 'healer', 'dps')) THEN
    RAISE EXCEPTION 'Confirm a raid role for your off-spec' USING ERRCODE = '22023';
  END IF;

  -- Serialize claim requests per guild to prevent race conditions
  PERFORM pg_advisory_xact_lock(hashtext('char_claim:' || p_guild_id::text));

  -- Block claiming a character already owned by an approved user in this guild
  IF EXISTS (
    SELECT 1
    FROM public.characters
    WHERE guild_id = p_guild_id
      AND region = p_region
      AND external_id = trim(p_external_id)
      AND claim_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'This character is already owned by a guild member' USING ERRCODE = '23505';
  END IF;

  -- Block duplicate pending claim / main-change request for the same user
  IF EXISTS (
    SELECT 1
    FROM public.characters
    WHERE guild_id = p_guild_id
      AND user_id = v_user_id
      AND claim_status = 'pending'
  ) THEN
    RAISE EXCEPTION 'You already have a pending character claim or main-change request awaiting officer review'
      USING ERRCODE = '23505';
  END IF;

  -- If Blizzard guild sync is configured, verify character is in the synced roster with an eligible rank
  SELECT EXISTS (
    SELECT 1 FROM public.blizzard_guild_integrations
    WHERE guild_id = p_guild_id AND is_active = true
  ) INTO v_has_guild_sync;

  IF v_has_guild_sync THEN
    SELECT m.blizzard_rank, coalesce(r.is_eligible, false)
    INTO v_cached_rank, v_is_eligible_in_cache
    FROM public.blizzard_guild_roster_members m
    LEFT JOIN public.blizzard_guild_ranks r
      ON r.guild_id = m.guild_id AND r.rank_index = m.blizzard_rank
    WHERE m.guild_id = p_guild_id
      AND m.external_id = trim(p_external_id);

    IF NOT FOUND OR NOT v_is_eligible_in_cache THEN
      RAISE EXCEPTION 'This character does not currently hold an eligible Blizzard guild rank (ask an officer to run Sync Guild or update rank settings)'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Determine initial claim vs Change Main Character
  SELECT id INTO v_existing_main_id
  FROM public.characters
  WHERE guild_id = p_guild_id
    AND user_id = v_user_id
    AND claim_status = 'approved'
  LIMIT 1;

  v_request_kind := CASE WHEN v_existing_main_id IS NOT NULL THEN 'main_change' ELSE 'initial_claim' END;

  INSERT INTO public.characters (
    guild_id, user_id, external_id, region, character_slug, name, surname,
    level, class_id, class_name, race_name, faction, armory_guild_name, ruleset,
    blizzard_rank, main_spec, main_spec_id, main_role, off_spec, off_spec_id, off_role,
    observed_active_spec, observed_alt_spec, observed_spec_ambiguous,
    claim_status, request_kind, sync_status, fetched_at
  )
  VALUES (
    p_guild_id, v_user_id, trim(p_external_id), p_region, lower(trim(p_character_slug)),
    trim(p_name), trim(coalesce(p_surname, '')), p_level, p_class_id, trim(p_class_name),
    p_race_name, p_faction, p_armory_guild_name, p_ruleset,
    coalesce(v_cached_rank, p_blizzard_rank),
    trim(p_main_spec), p_main_spec_id, p_main_role,
    v_clean_off_spec, CASE WHEN v_clean_off_spec IS NULL THEN NULL ELSE p_off_spec_id END, v_clean_off_role,
    p_observed_active_spec, p_observed_alt_spec, coalesce(p_observed_spec_ambiguous, false),
    'pending', v_request_kind, 'ok', now()
  )
  RETURNING * INTO v_character;

  INSERT INTO public.character_snapshots (
    character_id, guild_id, specializations_json,
    observed_active_spec, observed_alt_spec, observed_spec_ambiguous, fetched_at
  )
  VALUES (
    v_character.id, p_guild_id, coalesce(p_specializations_json, '{}'::jsonb),
    p_observed_active_spec, p_observed_alt_spec, coalesce(p_observed_spec_ambiguous, false), now()
  );

  INSERT INTO public.guild_notifications (
    guild_id, category, title, body, actor_user_id, entity_id, metadata
  )
  VALUES (
    p_guild_id,
    CASE WHEN v_request_kind = 'main_change' THEN 'main_change_requested' ELSE 'claim_requested' END,
    CASE WHEN v_request_kind = 'main_change'
      THEN 'Main character change requested: ' || trim(v_character.name || ' ' || v_character.surname)
      ELSE 'Character claim requested: ' || trim(v_character.name || ' ' || v_character.surname)
    END,
    trim(v_character.name || ' ' || v_character.surname) || ' (' || v_character.class_name || ' · ' ||
      v_character.main_spec || ' ' || upper(v_character.main_role) || ') awaits officer review.',
    v_user_id,
    v_character.id,
    jsonb_build_object(
      'request_kind', v_request_kind,
      'character_id', v_character.id,
      'external_id', v_character.external_id
    )
  );

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    CASE WHEN v_request_kind = 'main_change' THEN 'character.main_change_requested' ELSE 'character.claim_requested' END,
    'character',
    v_character.id,
    jsonb_build_object(
      'character_slug', v_character.character_slug,
      'class_name', v_character.class_name,
      'main_spec', v_character.main_spec,
      'main_role', v_character.main_role,
      'request_kind', v_request_kind
    )
  );

  RETURN v_character;
END;
$$;

-- 5.6 Atomic Officer Claim & Main-Change Review (replaces Phase 2 review_character_claim in place)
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

  IF p_decision = 'rejected' THEN
    UPDATE public.characters
    SET
      claim_status = 'rejected',
      claim_reviewed_by = v_reviewer_id,
      claim_reviewed_at = now(),
      updated_at = now()
    WHERE id = p_character_id
    RETURNING * INTO v_updated;

    INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      p_guild_id,
      v_reviewer_id,
      CASE WHEN v_target.request_kind = 'main_change' THEN 'character.main_change_rejected' ELSE 'character.claim_rejected' END,
      'character',
      p_character_id,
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

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_reviewer_id,
    CASE WHEN v_prev_main.id IS NOT NULL THEN 'character.main_change_approved' ELSE 'character.claim_approved' END,
    'character',
    p_character_id,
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

-- 5.7 Immediate character spec & role update (no officer approval; audits + officer dashboard notification; NO Discord alert)
CREATE OR REPLACE FUNCTION public.update_character_specs_and_roles(
  p_guild_id uuid,
  p_character_id uuid,
  p_main_spec text,
  p_main_spec_id integer,
  p_main_role text,
  p_off_spec text,
  p_off_spec_id integer,
  p_off_role text
)
RETURNS public.characters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_staff boolean;
  v_existing public.characters;
  v_updated public.characters;
  v_clean_off_spec text := NULLIF(trim(coalesce(p_off_spec, '')), '');
  v_clean_off_role text := CASE WHEN NULLIF(trim(coalesce(p_off_spec, '')), '') IS NULL THEN NULL ELSE p_off_role END;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_main_role IS NULL OR p_main_role NOT IN ('tank', 'healer', 'dps') THEN
    RAISE EXCEPTION 'Main raid role (Tank, Healer, or DPS) is required' USING ERRCODE = '22023';
  END IF;

  IF v_clean_off_spec IS NOT NULL AND (v_clean_off_role IS NULL OR v_clean_off_role NOT IN ('tank', 'healer', 'dps')) THEN
    RAISE EXCEPTION 'Off-spec raid role is required when an off-spec is configured' USING ERRCODE = '22023';
  END IF;

  v_is_staff := public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  );

  SELECT * INTO v_existing
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.user_id <> v_user_id AND NOT v_is_staff THEN
    RAISE EXCEPTION 'Not authorized to update this character' USING ERRCODE = '42501';
  END IF;

  UPDATE public.characters
  SET
    main_spec = trim(p_main_spec),
    main_spec_id = p_main_spec_id,
    main_role = p_main_role,
    off_spec = v_clean_off_spec,
    off_spec_id = CASE WHEN v_clean_off_spec IS NULL THEN NULL ELSE p_off_spec_id END,
    off_role = v_clean_off_role,
    updated_at = now()
  WHERE id = p_character_id
  RETURNING * INTO v_updated;

  -- Never silently mutate existing raid_signups! Emit officer dashboard notification + audit history instead.
  IF (
    v_existing.main_spec IS DISTINCT FROM v_updated.main_spec
    OR v_existing.main_role IS DISTINCT FROM v_updated.main_role
    OR v_existing.off_spec IS DISTINCT FROM v_updated.off_spec
    OR v_existing.off_role IS DISTINCT FROM v_updated.off_role
  ) THEN
    INSERT INTO public.guild_notifications (
      guild_id, category, title, body, actor_user_id, entity_id, metadata
    )
    VALUES (
      p_guild_id,
      'character_role_changed',
      'Character role updated: ' || trim(v_updated.name || ' ' || v_updated.surname),
      'Main: ' || v_updated.main_spec || ' (' || upper(v_updated.main_role) || ')' ||
        CASE WHEN v_updated.off_spec IS NOT NULL
          THEN ' · Off: ' || v_updated.off_spec || ' (' || upper(coalesce(v_updated.off_role, '')) || ')'
          ELSE ''
        END || '. Existing raid signups remain unchanged until updated by the player.',
      v_user_id,
      v_updated.id,
      jsonb_build_object(
        'previous_main_spec', v_existing.main_spec,
        'previous_main_role', v_existing.main_role,
        'new_main_spec', v_updated.main_spec,
        'new_main_role', v_updated.main_role,
        'previous_off_spec', v_existing.off_spec,
        'previous_off_role', v_existing.off_role,
        'new_off_spec', v_updated.off_spec,
        'new_off_role', v_updated.off_role
      )
    );

    INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      p_guild_id,
      v_user_id,
      'character.role_updated',
      'character',
      v_updated.id,
      jsonb_build_object(
        'previous_main_spec', v_existing.main_spec,
        'previous_main_role', v_existing.main_role,
        'new_main_spec', v_updated.main_spec,
        'new_main_role', v_updated.main_role,
        'previous_off_spec', v_existing.off_spec,
        'previous_off_role', v_existing.off_role,
        'new_off_spec', v_updated.off_spec,
        'new_off_role', v_updated.off_role
      )
    );
  END IF;

  RETURN v_updated;
END;
$$;

-- 5.8 Officer Release or Reassign Character (preserves historical raid records)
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

  PERFORM pg_advisory_xact_lock(hashtext('char_claim:' || p_guild_id::text));

  SELECT * INTO v_char
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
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

    INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      p_guild_id,
      v_actor_id,
      'character.released_by_officer',
      'character',
      v_char.id,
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

  -- Release old row to keep historical ownership intact, or transfer cleanly if approved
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

  INSERT INTO public.audit_log (guild_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_actor_id,
    'character.reassigned_by_officer',
    'character',
    v_char.id,
    jsonb_build_object(
      'previous_owner_user_id', v_char.user_id,
      'new_owner_user_id', p_new_owner_user_id,
      'character_slug', v_char.character_slug
    )
  );

  RETURN v_result;
END;
$$;

-- 5.9 Dismiss officer dashboard notification
CREATE OR REPLACE FUNCTION public.dismiss_guild_notification(
  p_guild_id uuid,
  p_notification_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
    RAISE EXCEPTION 'Insufficient permissions' USING ERRCODE = '42501';
  END IF;

  UPDATE public.guild_notifications
  SET dismissed_at = now(), dismissed_by = v_user_id
  WHERE id = p_notification_id
    AND guild_id = p_guild_id
    AND dismissed_at IS NULL;
END;
$$;

-- 5.10 Update upsert_raid_signup to snapshot confirmed character spec & roles immutably
--      and enforce approved main eligibility (and hard-lock after raid start_at per OD-4 B)
CREATE OR REPLACE FUNCTION public.upsert_raid_signup(
  p_guild_id uuid,
  p_raid_id uuid,
  p_character_id uuid,
  p_status public.raid_signup_status,
  p_allow_offspec boolean DEFAULT false,
  p_note text DEFAULT NULL
)
RETURNS public.raid_signups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_staff boolean;
  v_raid public.raids;
  v_char public.characters;
  v_signup public.raid_signups;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  v_is_staff := public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  );

  SELECT * INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id AND guild_id = p_guild_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_raid.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled raids cannot accept signups' USING ERRCODE = '22023';
  END IF;

  -- OD-4 Option B: Hard-lock all signup mutations at scheduled raid start
  IF now() >= v_raid.start_at THEN
    RAISE EXCEPTION 'Raid has already started; signups are permanently locked' USING ERRCODE = '22023';
  END IF;

  IF now() > v_raid.signup_deadline AND NOT v_is_staff THEN
    RAISE EXCEPTION 'Signup deadline has passed' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_char
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
    AND user_id = v_user_id
    AND claim_status = 'approved';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You must select your approved main character in this guild' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.raid_signups (
    raid_id, guild_id, user_id, character_id, status, allow_offspec, note,
    signup_main_spec, signup_main_role, signup_off_spec, signup_off_role, signed_at
  )
  VALUES (
    p_raid_id, p_guild_id, v_user_id, p_character_id, p_status,
    CASE WHEN p_status = 'declined' THEN false ELSE coalesce(p_allow_offspec, false) END,
    NULLIF(trim(coalesce(p_note, '')), ''),
    v_char.main_spec, v_char.main_role, v_char.off_spec, v_char.off_role, now()
  )
  ON CONFLICT (raid_id, user_id) DO UPDATE SET
    character_id = EXCLUDED.character_id,
    status = EXCLUDED.status,
    allow_offspec = EXCLUDED.allow_offspec,
    note = EXCLUDED.note,
    signup_main_spec = EXCLUDED.signup_main_spec,
    signup_main_role = EXCLUDED.signup_main_role,
    signup_off_spec = EXCLUDED.signup_off_spec,
    signup_off_role = EXCLUDED.signup_off_role,
    updated_at = now()
  RETURNING * INTO v_signup;

  RETURN v_signup;
END;
$$;

-- 5.11 Update restricted Discord RPCs to enforce approved main eligibility, snapshot signup roles,
--      and hard-lock at raid start_at (OD-4 B + OD-8 C + OD-10 B)
CREATE OR REPLACE FUNCTION public.discord_upsert_signup(
  p_discord_server_id text,
  p_actor_discord_id text,
  p_raid_id uuid,
  p_character_id uuid,
  p_status public.raid_signup_status,
  p_allow_offspec boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx record;
  v_raid public.raids;
  v_char public.characters;
  v_is_staff boolean;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This Discord server is not linked to a guild.');
  END IF;

  IF v_ctx.actor_user_id IS NULL OR v_ctx.actor_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Your Discord account is not an active member of this guild.');
  END IF;

  SELECT * INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id AND guild_id = v_ctx.guild_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Raid not found.');
  END IF;

  IF v_raid.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This raid has been cancelled.');
  END IF;

  IF now() >= v_raid.start_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This raid has already started; signups are locked.');
  END IF;

  v_is_staff := v_ctx.actor_role IN ('owner', 'admin', 'officer');
  IF now() > v_raid.signup_deadline AND NOT v_is_staff THEN
    RETURN jsonb_build_object('ok', false, 'error', 'The signup deadline for this raid has passed.');
  END IF;

  SELECT * INTO v_char
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = v_ctx.guild_id
    AND user_id = v_ctx.actor_user_id
    AND claim_status = 'approved';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You need an approved main character in this guild to sign up.');
  END IF;

  INSERT INTO public.raid_signups (
    raid_id, guild_id, user_id, character_id, status, allow_offspec,
    signup_main_spec, signup_main_role, signup_off_spec, signup_off_role, signed_at
  )
  VALUES (
    p_raid_id, v_ctx.guild_id, v_ctx.actor_user_id, v_char.id, p_status,
    CASE WHEN p_status = 'declined' THEN false ELSE coalesce(p_allow_offspec, false) END,
    v_char.main_spec, v_char.main_role, v_char.off_spec, v_char.off_role, now()
  )
  ON CONFLICT (raid_id, user_id) DO UPDATE SET
    character_id = EXCLUDED.character_id,
    status = EXCLUDED.status,
    allow_offspec = EXCLUDED.allow_offspec,
    signup_main_spec = EXCLUDED.signup_main_spec,
    signup_main_role = EXCLUDED.signup_main_role,
    signup_off_spec = EXCLUDED.signup_off_spec,
    signup_off_role = EXCLUDED.signup_off_role,
    updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'guild_slug', v_ctx.guild_slug,
    'raid_name', v_raid.name,
    'character_name', trim(v_char.name || ' ' || v_char.surname),
    'main_spec', v_char.main_spec,
    'off_spec', v_char.off_spec,
    'status', p_status,
    'allow_offspec', CASE WHEN p_status = 'declined' THEN false ELSE coalesce(p_allow_offspec, false) END
  );
END;
$$;

-- Update discord_get_personal_consumes_context to also honor confirmed signup_main_role (preserving 62fdb9a record init)
CREATE OR REPLACE FUNCTION public.discord_get_personal_consumes_context(
  p_discord_server_id text,
  p_actor_discord_id text,
  p_raid_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx record;
  v_raid public.raids;
  v_pub_version_id uuid;
  v_slot record;
  v_signup record;
  v_rules jsonb;
  v_checks jsonb;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL THEN
    RETURN jsonb_build_object('error', 'server_not_linked');
  END IF;

  IF v_ctx.actor_user_id IS NULL OR v_ctx.actor_role IS NULL THEN
    RETURN jsonb_build_object('error', 'not_guild_member', 'guild_slug', v_ctx.guild_slug);
  END IF;

  SELECT * INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = v_ctx.guild_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'raid_not_found');
  END IF;

  SELECT id INTO v_pub_version_id
  FROM public.raid_roster_versions
  WHERE raid_id = p_raid_id
    AND guild_id = v_ctx.guild_id
    AND state = 'published'
  ORDER BY revision DESC
  LIMIT 1;

  SELECT
    s.assigned_spec,
    s.assigned_role,
    s.snapshot_json->>'class_name' AS class_name,
    trim(coalesce(s.snapshot_json->>'name', '') || ' ' || coalesce(s.snapshot_json->>'surname', '')) AS character_name
  INTO v_slot
  FROM public.raid_slots s
  WHERE s.version_id = v_pub_version_id
    AND s.guild_id = v_ctx.guild_id
    AND s.user_id = v_ctx.actor_user_id
  LIMIT 1;

  SELECT
    c.class_name,
    coalesce(rs.signup_main_spec, c.main_spec) AS assigned_spec,
    coalesce(rs.signup_main_role, c.main_role) AS assigned_role,
    trim(c.name || ' ' || c.surname) AS character_name,
    rs.status AS signup_status
  INTO v_signup
  FROM public.raid_signups rs
  INNER JOIN public.characters c ON c.id = rs.character_id AND c.guild_id = rs.guild_id
  WHERE v_slot.class_name IS NULL
    AND rs.raid_id = p_raid_id
    AND rs.guild_id = v_ctx.guild_id
    AND rs.user_id = v_ctx.actor_user_id
    AND rs.status <> 'declined'
  LIMIT 1;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'itemName', r.item_name,
      'quantity', r.quantity,
      'targetClass', r.target_class,
      'targetRole', r.target_role,
      'note', r.note
    ) ORDER BY r.item_name ASC
  ), '[]'::jsonb)
  INTO v_rules
  FROM public.raid_consume_rules r
  WHERE r.raid_id = p_raid_id
    AND r.guild_id = v_ctx.guild_id;

  SELECT coalesce(jsonb_agg(rc.item_key), '[]'::jsonb)
  INTO v_checks
  FROM public.raid_consume_checks rc
  WHERE rc.raid_id = p_raid_id
    AND rc.guild_id = v_ctx.guild_id
    AND rc.user_id = v_ctx.actor_user_id
    AND rc.checked = true;

  RETURN jsonb_build_object(
    'guild_slug', v_ctx.guild_slug,
    'raid_id', v_raid.id,
    'raid_name', v_raid.name,
    'start_at', v_raid.start_at,
    'source', CASE WHEN v_slot.class_name IS NOT NULL THEN 'published' WHEN v_signup.class_name IS NOT NULL THEN 'preliminary' ELSE 'none' END,
    'character_name', coalesce(v_slot.character_name, v_signup.character_name),
    'class_name', coalesce(v_slot.class_name, v_signup.class_name),
    'assigned_spec', coalesce(v_slot.assigned_spec, v_signup.assigned_spec),
    'assigned_role', coalesce(v_slot.assigned_role, v_signup.assigned_role),
    'rules', v_rules,
    'checked_keys', v_checks
  );
END;
$$;

-- ============================================================================
-- 6. Explicit RPC Execute Permissions (Least Privilege)
-- ============================================================================

REVOKE ALL ON FUNCTION
  public.upsert_blizzard_guild_integration(uuid, text, text, text, text, text, integer, boolean),
  public.save_blizzard_guild_ranks(uuid, jsonb),
  public.record_blizzard_guild_sync_failure(uuid, text),
  public.commit_blizzard_guild_sync(uuid, text, text, text, text, text, integer, jsonb, boolean),
  public.submit_character_claim(uuid, text, text, text, text, text, integer, integer, text, text, text, text, text, integer, text, integer, text, text, integer, text, text, text, boolean, jsonb),
  public.review_character_claim(uuid, uuid, public.character_claim_status),
  public.update_character_specs_and_roles(uuid, uuid, text, integer, text, text, integer, text),
  public.officer_release_or_reassign_character(uuid, uuid, uuid),
  public.dismiss_guild_notification(uuid, uuid),
  public.upsert_raid_signup(uuid, uuid, uuid, public.raid_signup_status, boolean, text)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.upsert_blizzard_guild_integration(uuid, text, text, text, text, text, integer, boolean),
  public.save_blizzard_guild_ranks(uuid, jsonb),
  public.record_blizzard_guild_sync_failure(uuid, text),
  public.commit_blizzard_guild_sync(uuid, text, text, text, text, text, integer, jsonb, boolean),
  public.submit_character_claim(uuid, text, text, text, text, text, integer, integer, text, text, text, text, text, integer, text, integer, text, text, integer, text, text, text, boolean, jsonb),
  public.review_character_claim(uuid, uuid, public.character_claim_status),
  public.update_character_specs_and_roles(uuid, uuid, text, integer, text, text, integer, text),
  public.officer_release_or_reassign_character(uuid, uuid, uuid),
  public.dismiss_guild_notification(uuid, uuid),
  public.upsert_raid_signup(uuid, uuid, uuid, public.raid_signup_status, boolean, text)
TO authenticated, service_role;

-- Restricted Discord RPCs stay strictly on discord_bot_runtime + service_role
REVOKE ALL ON FUNCTION
  public.discord_upsert_signup(text, text, uuid, uuid, public.raid_signup_status, boolean),
  public.discord_get_personal_consumes_context(text, text, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.discord_upsert_signup(text, text, uuid, uuid, public.raid_signup_status, boolean),
  public.discord_get_personal_consumes_context(text, text, uuid)
TO discord_bot_runtime, service_role;
