-- Phase 2: Characters, Specialization Snapshots, Claim Approval, RLS & Authorized RPCs
-- Strictly follows verified WoW Forever API contract (firstname-surname slugs, specializations only; NO ilvl or equipment).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'character_claim_status') THEN
    CREATE TYPE public.character_claim_status AS ENUM ('pending', 'approved', 'rejected');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'character_sync_status') THEN
    CREATE TYPE public.character_sync_status AS ENUM ('ok', 'stale', 'error');
  END IF;
END $$;

-- ============================================================================
-- 1. Tables & Cross-Guild Constraints
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.characters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  external_id text NOT NULL CHECK (char_length(trim(external_id)) BETWEEN 1 AND 64),
  region text NOT NULL CHECK (region IN ('eu', 'us', 'kr', 'tw')),
  character_slug text NOT NULL CHECK (character_slug ~ '^[^\s/]+-[^\s/]+$'),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 40),
  surname text NOT NULL CHECK (char_length(trim(surname)) BETWEEN 1 AND 40),
  level integer CHECK (level IS NULL OR level BETWEEN 1 AND 100),
  class_name text NOT NULL CHECK (char_length(trim(class_name)) BETWEEN 1 AND 40),
  race_name text CHECK (race_name IS NULL OR char_length(trim(race_name)) <= 40),
  faction text CHECK (faction IS NULL OR char_length(trim(faction)) <= 32),
  armory_guild_name text CHECK (armory_guild_name IS NULL OR char_length(trim(armory_guild_name)) <= 80),
  ruleset text CHECK (ruleset IS NULL OR char_length(trim(ruleset)) <= 40),
  main_spec text NOT NULL CHECK (char_length(trim(main_spec)) BETWEEN 1 AND 40),
  off_spec text CHECK (off_spec IS NULL OR char_length(trim(off_spec)) BETWEEN 1 AND 40),
  observed_active_spec text,
  observed_alt_spec text,
  observed_spec_ambiguous boolean NOT NULL DEFAULT false,
  claim_status public.character_claim_status NOT NULL DEFAULT 'pending',
  claim_reviewed_by uuid REFERENCES public.profiles(user_id),
  claim_reviewed_at timestamptz,
  sync_status public.character_sync_status NOT NULL DEFAULT 'ok',
  last_sync_error text,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, guild_id),
  CONSTRAINT fk_characters_guild_membership
    FOREIGN KEY (guild_id, user_id)
    REFERENCES public.guild_members (guild_id, user_id)
    ON DELETE CASCADE
);

-- Enforce unique active character claim per guild (rejected claims do not permanently block future claims)
CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_unique_active_external
  ON public.characters (guild_id, region, external_id)
  WHERE claim_status IN ('pending', 'approved');

CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_unique_active_slug
  ON public.characters (guild_id, region, lower(character_slug))
  WHERE claim_status IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS idx_characters_guild_user
  ON public.characters (guild_id, user_id);

CREATE INDEX IF NOT EXISTS idx_characters_guild_claim_status
  ON public.characters (guild_id, claim_status);

DROP TRIGGER IF EXISTS trg_characters_updated_at ON public.characters;
CREATE TRIGGER trg_characters_updated_at
  BEFORE UPDATE ON public.characters
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.character_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  specializations_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_active_spec text,
  observed_alt_spec text,
  observed_spec_ambiguous boolean NOT NULL DEFAULT false,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_character_snapshots_same_guild
    FOREIGN KEY (character_id, guild_id)
    REFERENCES public.characters (id, guild_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_character_snapshots_character_fetched
  ON public.character_snapshots (character_id, fetched_at DESC);

-- ============================================================================
-- 2. Explicit Least-Privilege Grants & Row Level Security
-- ============================================================================

GRANT USAGE ON TYPE public.character_claim_status, public.character_sync_status
  TO authenticated, service_role;

REVOKE ALL ON TABLE
  public.characters,
  public.character_snapshots
FROM PUBLIC, anon, authenticated;

-- Read-only table privileges for authenticated (gated by RLS).
-- All mutations execute through authorized SECURITY DEFINER RPCs below.
GRANT SELECT ON TABLE public.characters TO authenticated;
GRANT SELECT ON TABLE public.character_snapshots TO authenticated;

GRANT ALL ON TABLE
  public.characters,
  public.character_snapshots
TO service_role;

ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.characters FORCE ROW LEVEL SECURITY;

ALTER TABLE public.character_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.character_snapshots FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS characters_select_guild_member ON public.characters;
CREATE POLICY characters_select_guild_member
  ON public.characters
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS character_snapshots_select_guild_member ON public.character_snapshots;
CREATE POLICY character_snapshots_select_guild_member
  ON public.character_snapshots
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

-- ============================================================================
-- 3. Authorized Transactional RPCs
-- ============================================================================

-- 3.1 Register a guild character + initial specializations snapshot atomically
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
  v_is_staff boolean;
  v_claim_status public.character_claim_status;
  v_character public.characters;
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
  v_claim_status := CASE WHEN v_is_staff THEN 'approved'::public.character_claim_status ELSE 'pending'::public.character_claim_status END;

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
    main_spec,
    off_spec,
    observed_active_spec,
    observed_alt_spec,
    observed_spec_ambiguous,
    claim_status,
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
    trim(p_main_spec),
    nullif(trim(coalesce(p_off_spec, '')), ''),
    nullif(trim(coalesce(p_observed_active_spec, '')), ''),
    nullif(trim(coalesce(p_observed_alt_spec, '')), ''),
    coalesce(p_observed_spec_ambiguous, false),
    v_claim_status,
    CASE WHEN v_is_staff THEN v_user_id ELSE NULL END,
    CASE WHEN v_is_staff THEN now() ELSE NULL END,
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

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'character.registered',
    'character',
    v_character.id::text,
    jsonb_build_object(
      'character_slug', v_character.character_slug,
      'class_name', v_character.class_name,
      'main_spec', v_character.main_spec,
      'off_spec', v_character.off_spec,
      'claim_status', v_character.claim_status
    )
  );

  RETURN v_character;
END;
$$;

-- 3.2 Update confirmed main/off spec (character owner OR guild staff)
CREATE OR REPLACE FUNCTION public.update_character_specs(
  p_guild_id uuid,
  p_character_id uuid,
  p_main_spec text,
  p_off_spec text
)
RETURNS public.characters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.characters;
  v_updated public.characters;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  IF v_existing.user_id <> v_user_id
    AND NOT public.has_active_guild_role(
      p_guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  THEN
    RAISE EXCEPTION 'Insufficient permissions to update character specs' USING ERRCODE = '42501';
  END IF;

  UPDATE public.characters
  SET
    main_spec = trim(p_main_spec),
    off_spec = nullif(trim(coalesce(p_off_spec, '')), '')
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'character.specs_updated',
    'character',
    v_updated.id::text,
    jsonb_build_object(
      'main_spec', v_updated.main_spec,
      'off_spec', v_updated.off_spec
    )
  );

  RETURN v_updated;
END;
$$;

-- 3.3 Record successful Armory refresh (preserves player-confirmed main_spec/off_spec)
CREATE OR REPLACE FUNCTION public.record_character_sync_success(
  p_guild_id uuid,
  p_character_id uuid,
  p_name text,
  p_surname text,
  p_level integer,
  p_class_name text,
  p_race_name text,
  p_faction text,
  p_armory_guild_name text,
  p_ruleset text,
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
  v_existing public.characters;
  v_updated public.characters;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  IF v_existing.user_id <> v_user_id
    AND NOT public.has_active_guild_role(
      p_guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  THEN
    RAISE EXCEPTION 'Insufficient permissions to refresh character' USING ERRCODE = '42501';
  END IF;

  UPDATE public.characters
  SET
    name = trim(p_name),
    surname = trim(p_surname),
    level = p_level,
    class_name = trim(p_class_name),
    race_name = nullif(trim(coalesce(p_race_name, '')), ''),
    faction = nullif(trim(coalesce(p_faction, '')), ''),
    armory_guild_name = nullif(trim(coalesce(p_armory_guild_name, '')), ''),
    ruleset = nullif(trim(coalesce(p_ruleset, '')), ''),
    observed_active_spec = nullif(trim(coalesce(p_observed_active_spec, '')), ''),
    observed_alt_spec = nullif(trim(coalesce(p_observed_alt_spec, '')), ''),
    observed_spec_ambiguous = coalesce(p_observed_spec_ambiguous, false),
    sync_status = 'ok',
    last_sync_error = NULL,
    fetched_at = now()
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_updated;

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
    v_updated.id,
    p_guild_id,
    coalesce(p_specializations_json, '{}'::jsonb),
    v_updated.observed_active_spec,
    v_updated.observed_alt_spec,
    v_updated.observed_spec_ambiguous,
    v_updated.fetched_at
  );

  RETURN v_updated;
END;
$$;

-- 3.4 Record failed Armory refresh WITHOUT losing existing snapshot, fetched_at, or specs
CREATE OR REPLACE FUNCTION public.record_character_sync_failure(
  p_guild_id uuid,
  p_character_id uuid,
  p_error_message text
)
RETURNS public.characters
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.characters;
  v_updated public.characters;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  IF v_existing.user_id <> v_user_id
    AND NOT public.has_active_guild_role(
      p_guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  THEN
    RAISE EXCEPTION 'Insufficient permissions to update sync status' USING ERRCODE = '42501';
  END IF;

  UPDATE public.characters
  SET
    sync_status = 'error',
    last_sync_error = left(trim(coalesce(p_error_message, 'Armory sync failed')), 280)
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

-- 3.5 Review character claim (Owner / Admin / Officer ONLY)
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
  v_user_id uuid := auth.uid();
  v_updated public.characters;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Only guild officers, admins, or the owner can review character claims' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Claim decision must be approved or rejected' USING ERRCODE = '22023';
  END IF;

  UPDATE public.characters
  SET
    claim_status = p_decision,
    claim_reviewed_by = v_user_id,
    claim_reviewed_at = now()
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'character.claim_' || p_decision::text,
    'character',
    v_updated.id::text,
    jsonb_build_object(
      'character_slug', v_updated.character_slug,
      'owner_user_id', v_updated.user_id
    )
  );

  RETURN v_updated;
END;
$$;

-- 3.6 Delete guild character (character owner OR guild staff)
CREATE OR REPLACE FUNCTION public.delete_guild_character(
  p_guild_id uuid,
  p_character_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.characters;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Character not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  IF v_existing.user_id <> v_user_id
    AND NOT public.has_active_guild_role(
      p_guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  THEN
    RAISE EXCEPTION 'Insufficient permissions to delete character' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'character.deleted',
    'character',
    p_character_id::text,
    jsonb_build_object('character_slug', v_existing.character_slug)
  );
END;
$$;

-- Lock down RPC execution strictly to authenticated users (zero PUBLIC/anon access)
REVOKE ALL ON FUNCTION public.register_guild_character(
  uuid, text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, boolean, jsonb
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_character_specs(uuid, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_character_sync_success(
  uuid, uuid, text, text, integer, text, text, text, text, text, text, text, boolean, jsonb
) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_character_sync_failure(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_character_claim(uuid, uuid, public.character_claim_status) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_guild_character(uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.register_guild_character(
  uuid, text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, boolean, jsonb
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_character_specs(uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_character_sync_success(
  uuid, uuid, text, text, integer, text, text, text, text, text, text, text, boolean, jsonb
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_character_sync_failure(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_character_claim(uuid, uuid, public.character_claim_status) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_guild_character(uuid, uuid) TO authenticated;
