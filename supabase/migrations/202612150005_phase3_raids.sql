-- Phase 3: Fixed Raid Catalog, Templates, Raids, Signups, Roster Versions & Slots
-- Strictly enforces fixed sizes (10, 20, 40) via composite FK to raid_types,
-- zero ilvl/equipment fields, strict RLS (drafts hidden from raiders), least-privilege grants,
-- and optimistic concurrency (revision) on all roster and raid edits.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'raid_status') THEN
    CREATE TYPE public.raid_status AS ENUM ('open', 'drafting', 'published', 'cancelled');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'raid_signup_status') THEN
    CREATE TYPE public.raid_signup_status AS ENUM ('going', 'tentative', 'declined');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'raid_roster_state') THEN
    CREATE TYPE public.raid_roster_state AS ENUM ('draft', 'published');
  END IF;
END $$;

-- ============================================================================
-- 1. Fixed Read-Only Raid Catalog (Seeded)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.raid_types (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  size integer NOT NULL CHECK (size IN (10, 20, 40)),
  group_size integer NOT NULL DEFAULT 5 CHECK (group_size = 5),
  UNIQUE (id, size)
);

INSERT INTO public.raid_types (id, name, size, group_size)
VALUES
  ('barrow_deeps', 'Barrow Deeps', 10, 5),
  ('hyjal_summit', 'Hyjal Summit', 20, 5),
  ('onyxias_lair', 'Onyxia''s Lair', 40, 5)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 2. Guild Raid Templates & Raids
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.raid_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  raid_type_id text NOT NULL,
  size integer NOT NULL CHECK (size IN (10, 20, 40)),
  group_size integer NOT NULL DEFAULT 5 CHECK (group_size = 5),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  constraints_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, guild_id),
  CONSTRAINT fk_raid_templates_catalog
    FOREIGN KEY (raid_type_id, size)
    REFERENCES public.raid_types (id, size)
);

CREATE INDEX IF NOT EXISTS idx_raid_templates_guild
  ON public.raid_templates (guild_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_raid_templates_updated_at ON public.raid_templates;
CREATE TRIGGER trg_raid_templates_updated_at
  BEFORE UPDATE ON public.raid_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.raids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  raid_type_id text NOT NULL,
  template_id uuid,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 100),
  description text CHECK (description IS NULL OR char_length(trim(description)) <= 500),
  start_at timestamptz NOT NULL,
  signup_deadline timestamptz NOT NULL,
  size integer NOT NULL CHECK (size IN (10, 20, 40)),
  group_size integer NOT NULL DEFAULT 5 CHECK (group_size = 5),
  constraints_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status public.raid_status NOT NULL DEFAULT 'open',
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  published_revision integer CHECK (published_revision IS NULL OR published_revision >= 1),
  created_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (signup_deadline <= start_at),
  UNIQUE (id, guild_id),
  CONSTRAINT fk_raids_catalog
    FOREIGN KEY (raid_type_id, size)
    REFERENCES public.raid_types (id, size),
  CONSTRAINT fk_raids_template_same_guild
    FOREIGN KEY (template_id, guild_id)
    REFERENCES public.raid_templates (id, guild_id)
    ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_raids_guild_start
  ON public.raids (guild_id, start_at ASC);

DROP TRIGGER IF EXISTS trg_raids_updated_at ON public.raids;
CREATE TRIGGER trg_raids_updated_at
  BEFORE UPDATE ON public.raids
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. Raid Signups (One per Discord User per Raid)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.raid_signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raid_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  character_id uuid NOT NULL,
  status public.raid_signup_status NOT NULL,
  allow_offspec boolean NOT NULL DEFAULT false,
  note text CHECK (note IS NULL OR char_length(trim(note)) <= 200),
  signed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (raid_id, user_id),
  CONSTRAINT fk_raid_signups_raid_same_guild
    FOREIGN KEY (raid_id, guild_id)
    REFERENCES public.raids (id, guild_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_raid_signups_character_same_guild
    FOREIGN KEY (character_id, guild_id)
    REFERENCES public.characters (id, guild_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_raid_signups_member_same_guild
    FOREIGN KEY (guild_id, user_id)
    REFERENCES public.guild_members (guild_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_raid_signups_raid_status
  ON public.raid_signups (raid_id, status, signed_at ASC);

DROP TRIGGER IF EXISTS trg_raid_signups_updated_at ON public.raid_signups;
CREATE TRIGGER trg_raid_signups_updated_at
  BEFORE UPDATE ON public.raid_signups
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. Roster Versions (Draft vs Immutable Published) & Slots
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.raid_roster_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raid_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 1),
  state public.raid_roster_state NOT NULL,
  created_by uuid NOT NULL REFERENCES public.profiles(user_id),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, guild_id),
  UNIQUE (raid_id, revision, state),
  CONSTRAINT fk_roster_versions_raid_same_guild
    FOREIGN KEY (raid_id, guild_id)
    REFERENCES public.raids (id, guild_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_roster_versions_raid_rev
  ON public.raid_roster_versions (raid_id, state, revision DESC);

CREATE TABLE IF NOT EXISTS public.raid_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  slot_index integer NOT NULL CHECK (slot_index >= 0 AND slot_index < 40),
  character_id uuid,
  user_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  assigned_spec text,
  assigned_role text CHECK (assigned_role IS NULL OR assigned_role IN ('tank', 'healer', 'dps')),
  locked boolean NOT NULL DEFAULT false,
  snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (version_id, slot_index),
  CONSTRAINT fk_raid_slots_version_same_guild
    FOREIGN KEY (version_id, guild_id)
    REFERENCES public.raid_roster_versions (id, guild_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_raid_slots_character_same_guild
    FOREIGN KEY (character_id, guild_id)
    REFERENCES public.characters (id, guild_id)
    ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_raid_slots_unique_user_per_version
  ON public.raid_slots (version_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_raid_slots_unique_char_per_version
  ON public.raid_slots (version_id, character_id)
  WHERE character_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_raid_slots_version_order
  ON public.raid_slots (version_id, slot_index ASC);

-- ============================================================================
-- 5. Explicit Least-Privilege Grants & Row Level Security
-- ============================================================================

GRANT USAGE ON TYPE
  public.raid_status,
  public.raid_signup_status,
  public.raid_roster_state
TO authenticated, service_role;

REVOKE ALL ON TABLE
  public.raid_types,
  public.raid_templates,
  public.raids,
  public.raid_signups,
  public.raid_roster_versions,
  public.raid_slots
FROM PUBLIC, anon, authenticated;

-- Read-only SELECT privileges for authenticated (all writes strictly behind authorized RPCs)
GRANT SELECT ON TABLE public.raid_types TO authenticated;
GRANT SELECT ON TABLE public.raid_templates TO authenticated;
GRANT SELECT ON TABLE public.raids TO authenticated;
GRANT SELECT ON TABLE public.raid_signups TO authenticated;
GRANT SELECT ON TABLE public.raid_roster_versions TO authenticated;
GRANT SELECT ON TABLE public.raid_slots TO authenticated;

GRANT ALL ON TABLE
  public.raid_types,
  public.raid_templates,
  public.raids,
  public.raid_signups,
  public.raid_roster_versions,
  public.raid_slots
TO service_role;

ALTER TABLE public.raid_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_types FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raid_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_templates FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raids FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raid_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_signups FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raid_roster_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_roster_versions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raid_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_slots FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS raid_types_select_authenticated ON public.raid_types;
CREATE POLICY raid_types_select_authenticated
  ON public.raid_types
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS raid_templates_select_member ON public.raid_templates;
CREATE POLICY raid_templates_select_member
  ON public.raid_templates
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS raids_select_member ON public.raids;
CREATE POLICY raids_select_member
  ON public.raids
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS raid_signups_select_member ON public.raid_signups;
CREATE POLICY raid_signups_select_member
  ON public.raid_signups
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

-- Raiders can ONLY view published roster versions; staff can view draft and published
DROP POLICY IF EXISTS raid_roster_versions_select_member ON public.raid_roster_versions;
CREATE POLICY raid_roster_versions_select_member
  ON public.raid_roster_versions
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_guild_member(guild_id)
    AND (
      state = 'published'
      OR public.has_active_guild_role(
        guild_id,
        ARRAY['owner', 'admin', 'officer']::public.guild_role[]
      )
    )
  );

DROP POLICY IF EXISTS raid_slots_select_member ON public.raid_slots;
CREATE POLICY raid_slots_select_member
  ON public.raid_slots
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_guild_member(guild_id)
    AND EXISTS (
      SELECT 1
      FROM public.raid_roster_versions v
      WHERE v.id = version_id
        AND v.guild_id = raid_slots.guild_id
        AND (
          v.state = 'published'
          OR public.has_active_guild_role(
            v.guild_id,
            ARRAY['owner', 'admin', 'officer']::public.guild_role[]
          )
        )
    )
  );

-- ============================================================================
-- 6. Authorized Transactional RPCs
-- ============================================================================

-- 6.1 Create Raid Template (Owner/Admin/Officer; size strictly derived from raid_types)
CREATE OR REPLACE FUNCTION public.create_raid_template(
  p_guild_id uuid,
  p_raid_type_id text,
  p_name text,
  p_constraints_json jsonb DEFAULT '{}'::jsonb
)
RETURNS public.raid_templates
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_catalog public.raid_types;
  v_template public.raid_templates;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to create raid templates' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_catalog FROM public.raid_types WHERE id = p_raid_type_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid raid type' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.raid_templates (
    guild_id,
    raid_type_id,
    size,
    group_size,
    name,
    constraints_json,
    created_by
  )
  VALUES (
    p_guild_id,
    v_catalog.id,
    v_catalog.size,
    v_catalog.group_size,
    trim(p_name),
    coalesce(p_constraints_json, '{}'::jsonb),
    v_user_id
  )
  RETURNING * INTO v_template;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid_template.created',
    'raid_template',
    v_template.id::text,
    jsonb_build_object('raid_type_id', v_template.raid_type_id, 'size', v_template.size, 'name', v_template.name)
  );

  RETURN v_template;
END;
$$;

-- 6.2 Delete Raid Template (Owner/Admin/Officer)
CREATE OR REPLACE FUNCTION public.delete_raid_template(
  p_guild_id uuid,
  p_template_id uuid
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
    RAISE EXCEPTION 'Insufficient permissions to delete raid templates' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.raid_templates
  WHERE id = p_template_id
    AND guild_id = p_guild_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid template not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- 6.3 Create Raid (Owner/Admin/Officer; size strictly derived from raid_types)
CREATE OR REPLACE FUNCTION public.create_raid(
  p_guild_id uuid,
  p_raid_type_id text,
  p_template_id uuid,
  p_name text,
  p_description text,
  p_start_at timestamptz,
  p_signup_deadline timestamptz,
  p_constraints_json jsonb DEFAULT '{}'::jsonb
)
RETURNS public.raids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_catalog public.raid_types;
  v_raid public.raids;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to create raids' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_catalog FROM public.raid_types WHERE id = p_raid_type_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid raid type' USING ERRCODE = '22023';
  END IF;

  IF p_signup_deadline > p_start_at THEN
    RAISE EXCEPTION 'Signup deadline cannot be after raid start time' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.raids (
    guild_id,
    raid_type_id,
    template_id,
    name,
    description,
    start_at,
    signup_deadline,
    size,
    group_size,
    constraints_json,
    status,
    revision,
    created_by
  )
  VALUES (
    p_guild_id,
    v_catalog.id,
    p_template_id,
    trim(p_name),
    nullif(trim(coalesce(p_description, '')), ''),
    p_start_at,
    p_signup_deadline,
    v_catalog.size,
    v_catalog.group_size,
    coalesce(p_constraints_json, '{}'::jsonb),
    'open',
    1,
    v_user_id
  )
  RETURNING * INTO v_raid;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid.created',
    'raid',
    v_raid.id::text,
    jsonb_build_object('raid_type_id', v_raid.raid_type_id, 'size', v_raid.size, 'start_at', v_raid.start_at)
  );

  RETURN v_raid;
END;
$$;

-- 6.4 Update Raid Details (Owner/Admin/Officer with optimistic concurrency check)
CREATE OR REPLACE FUNCTION public.update_raid(
  p_guild_id uuid,
  p_raid_id uuid,
  p_name text,
  p_description text,
  p_start_at timestamptz,
  p_signup_deadline timestamptz,
  p_constraints_json jsonb,
  p_expected_revision integer
)
RETURNS public.raids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.raids;
  v_updated public.raids;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to edit raids' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.revision <> p_expected_revision THEN
    RAISE EXCEPTION 'REVISION_CONFLICT: Raid was modified by another officer. Reload before saving.' USING ERRCODE = '40001';
  END IF;

  IF p_signup_deadline > p_start_at THEN
    RAISE EXCEPTION 'Signup deadline cannot be after raid start time' USING ERRCODE = '22023';
  END IF;

  UPDATE public.raids
  SET
    name = trim(p_name),
    description = nullif(trim(coalesce(p_description, '')), ''),
    start_at = p_start_at,
    signup_deadline = p_signup_deadline,
    constraints_json = coalesce(p_constraints_json, '{}'::jsonb),
    revision = v_existing.revision + 1
  WHERE id = p_raid_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid.updated',
    'raid',
    v_updated.id::text,
    jsonb_build_object('revision', v_updated.revision, 'start_at', v_updated.start_at)
  );

  RETURN v_updated;
END;
$$;

-- 6.5 Cancel Raid (Owner/Admin/Officer with optimistic concurrency check)
CREATE OR REPLACE FUNCTION public.cancel_raid(
  p_guild_id uuid,
  p_raid_id uuid,
  p_expected_revision integer
)
RETURNS public.raids
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.raids;
  v_updated public.raids;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to cancel raids' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = p_guild_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.revision <> p_expected_revision THEN
    RAISE EXCEPTION 'REVISION_CONFLICT: Raid was modified by another officer. Reload before cancelling.' USING ERRCODE = '40001';
  END IF;

  UPDATE public.raids
  SET
    status = 'cancelled',
    revision = v_existing.revision + 1
  WHERE id = p_raid_id
    AND guild_id = p_guild_id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid.cancelled',
    'raid',
    v_updated.id::text,
    jsonb_build_object('revision', v_updated.revision)
  );

  RETURN v_updated;
END;
$$;

-- 6.6 Upsert Raid Signup (Any active guild member with their own character in same guild)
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
  v_raid public.raids;
  v_char public.characters;
  v_is_staff boolean;
  v_signup public.raid_signups;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = p_guild_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_raid.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot sign up for a cancelled raid' USING ERRCODE = '42501';
  END IF;

  v_is_staff := public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  );

  IF now() > v_raid.signup_deadline AND NOT v_is_staff THEN
    RAISE EXCEPTION 'Signup deadline has passed' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_char
  FROM public.characters
  WHERE id = p_character_id
    AND guild_id = p_guild_id
    AND user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected character does not belong to you in this guild' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.raid_signups (
    raid_id,
    guild_id,
    user_id,
    character_id,
    status,
    allow_offspec,
    note,
    signed_at
  )
  VALUES (
    p_raid_id,
    p_guild_id,
    v_user_id,
    p_character_id,
    p_status,
    coalesce(p_allow_offspec, false),
    nullif(trim(coalesce(p_note, '')), ''),
    now()
  )
  ON CONFLICT (raid_id, user_id)
  DO UPDATE SET
    character_id = EXCLUDED.character_id,
    status = EXCLUDED.status,
    allow_offspec = EXCLUDED.allow_offspec,
    note = EXCLUDED.note,
    signed_at = CASE
      WHEN public.raid_signups.status = 'declined' AND EXCLUDED.status <> 'declined' THEN now()
      ELSE public.raid_signups.signed_at
    END
  RETURNING * INTO v_signup;

  RETURN v_signup;
END;
$$;

-- 6.7 Save Draft Roster Revision (Owner/Admin/Officer with optimistic concurrency check)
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
  v_locked boolean;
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
    v_locked := coalesce((v_slot->>'locked')::boolean, false);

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
        v_locked,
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

-- 6.8 Publish Raid Roster (Owner/Admin/Officer; freezes immutable published snapshot)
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

  -- Copy immutable snapshot_json verbatim so subsequent Armory refreshes never mutate published roster
  INSERT INTO public.raid_slots (
    version_id,
    guild_id,
    slot_index,
    character_id,
    user_id,
    assigned_spec,
    assigned_role,
    locked,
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

-- Lock down all Phase 3 RPCs strictly to authenticated users (zero PUBLIC/anon access)
REVOKE ALL ON FUNCTION public.create_raid_template(uuid, text, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_raid_template(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_raid(uuid, text, uuid, text, text, timestamptz, timestamptz, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_raid(uuid, uuid, text, text, timestamptz, timestamptz, jsonb, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_raid(uuid, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_raid_signup(uuid, uuid, uuid, public.raid_signup_status, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_raid_draft_roster(uuid, uuid, integer, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_raid_roster(uuid, uuid, integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_raid_template(uuid, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_raid_template(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_raid(uuid, text, uuid, text, text, timestamptz, timestamptz, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_raid(uuid, uuid, text, text, timestamptz, timestamptz, jsonb, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_raid(uuid, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_raid_signup(uuid, uuid, uuid, public.raid_signup_status, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_raid_draft_roster(uuid, uuid, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_raid_roster(uuid, uuid, integer) TO authenticated;
