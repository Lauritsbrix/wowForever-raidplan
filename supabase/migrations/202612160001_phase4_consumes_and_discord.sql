-- Phase 4: Consumes, Checklists, Discord 1:1 Integration, Manual Reminder Templates,
-- Interaction Deduplication & Restricted discord_bot_runtime Role (NO service_role fallback).
-- Migrations 0001-0005 remain unmodified.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'reminder_template_type') THEN
    CREATE TYPE public.reminder_template_type AS ENUM ('signup_reminder', 'raid_reminder');
  END IF;
END $$;

-- Track posted Discord announcement & roster message IDs on raids (Decision 9B: update existing roster message)
ALTER TABLE public.raids
  ADD COLUMN IF NOT EXISTS discord_announcement_channel_id text,
  ADD COLUMN IF NOT EXISTS discord_announcement_message_id text,
  ADD COLUMN IF NOT EXISTS discord_roster_channel_id text,
  ADD COLUMN IF NOT EXISTS discord_roster_message_id text;

-- ============================================================================
-- 1. Consume Templates, Raid Consume Rules & Personal Checklists
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.consume_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  created_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, guild_id)
);

CREATE INDEX IF NOT EXISTS idx_consume_templates_guild
  ON public.consume_templates (guild_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_consume_templates_updated_at ON public.consume_templates;
CREATE TRIGGER trg_consume_templates_updated_at
  BEFORE UPDATE ON public.consume_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.consume_template_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  item_name text NOT NULL CHECK (char_length(trim(item_name)) BETWEEN 1 AND 80),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  target_class text CHECK (target_class IS NULL OR char_length(trim(target_class)) BETWEEN 2 AND 32),
  target_role text CHECK (target_role IS NULL OR target_role IN ('tank', 'healer', 'dps')),
  note text CHECK (note IS NULL OR char_length(trim(note)) <= 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_consume_template_items_same_guild
    FOREIGN KEY (template_id, guild_id)
    REFERENCES public.consume_templates (id, guild_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_consume_template_items_template
  ON public.consume_template_items (template_id);

CREATE TABLE IF NOT EXISTS public.raid_consume_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raid_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  item_name text NOT NULL CHECK (char_length(trim(item_name)) BETWEEN 1 AND 80),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  target_class text CHECK (target_class IS NULL OR char_length(trim(target_class)) BETWEEN 2 AND 32),
  target_role text CHECK (target_role IS NULL OR target_role IN ('tank', 'healer', 'dps')),
  note text CHECK (note IS NULL OR char_length(trim(note)) <= 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_raid_consume_rules_raid_same_guild
    FOREIGN KEY (raid_id, guild_id)
    REFERENCES public.raids (id, guild_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_raid_consume_rules_raid
  ON public.raid_consume_rules (raid_id);

DROP TRIGGER IF EXISTS trg_raid_consume_rules_updated_at ON public.raid_consume_rules;
CREATE TRIGGER trg_raid_consume_rules_updated_at
  BEFORE UPDATE ON public.raid_consume_rules
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Personal checklists keyed by normalized item_key (Decisions 6b-C & 6c-C: preserved across rule edits and roster republishing)
CREATE TABLE IF NOT EXISTS public.raid_consume_checks (
  raid_id uuid NOT NULL,
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  item_key text NOT NULL CHECK (char_length(trim(item_key)) BETWEEN 1 AND 80),
  checked boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (raid_id, user_id, item_key),
  CONSTRAINT fk_raid_consume_checks_raid_same_guild
    FOREIGN KEY (raid_id, guild_id)
    REFERENCES public.raids (id, guild_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_raid_consume_checks_member_same_guild
    FOREIGN KEY (guild_id, user_id)
    REFERENCES public.guild_members (guild_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_raid_consume_checks_raid_user
  ON public.raid_consume_checks (raid_id, user_id);

-- ============================================================================
-- 2. Discord 1:1 Server Integration, Manual Reminder Templates & Receipts
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.discord_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL UNIQUE REFERENCES public.guilds(id) ON DELETE CASCADE,
  discord_server_id text NOT NULL UNIQUE CHECK (discord_server_id ~ '^[0-9]{15,22}$'),
  discord_server_name text CHECK (discord_server_name IS NULL OR char_length(trim(discord_server_name)) <= 120),
  channel_id text NOT NULL CHECK (channel_id ~ '^[0-9]{15,22}$'),
  channel_name text CHECK (channel_name IS NULL OR char_length(trim(channel_name)) <= 120),
  mention_role_id text CHECK (mention_role_id IS NULL OR mention_role_id ~ '^[0-9]{15,22}$'),
  mention_role_name text CHECK (mention_role_name IS NULL OR char_length(trim(mention_role_name)) <= 120),
  linked_by uuid NOT NULL REFERENCES public.profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_discord_integrations_updated_at ON public.discord_integrations;
CREATE TRIGGER trg_discord_integrations_updated_at
  BEFORE UPDATE ON public.discord_integrations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Exactly two editable templates per guild: signup_reminder and raid_reminder
CREATE TABLE IF NOT EXISTS public.guild_reminder_templates (
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  template_type public.reminder_template_type NOT NULL,
  body_template text NOT NULL CHECK (char_length(trim(body_template)) BETWEEN 1 AND 1800),
  updated_by uuid NOT NULL REFERENCES public.profiles(user_id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, template_type)
);

-- Atomic interaction deduplication table (prevents duplicate execution of same Discord interaction)
CREATE TABLE IF NOT EXISTS public.discord_interaction_receipts (
  interaction_id text PRIMARY KEY CHECK (char_length(trim(interaction_id)) BETWEEN 8 AND 64),
  guild_id uuid REFERENCES public.guilds(id) ON DELETE CASCADE,
  actor_discord_id text NOT NULL,
  action_type text NOT NULL CHECK (char_length(trim(action_type)) BETWEEN 2 AND 60),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_discord_interaction_receipts_created
  ON public.discord_interaction_receipts (created_at DESC);

-- ============================================================================
-- 3. Explicit Least-Privilege Grants & Row Level Security
-- ============================================================================

GRANT USAGE ON TYPE public.reminder_template_type TO authenticated, service_role;

REVOKE ALL ON TABLE
  public.consume_templates,
  public.consume_template_items,
  public.raid_consume_rules,
  public.raid_consume_checks,
  public.discord_integrations,
  public.guild_reminder_templates,
  public.discord_interaction_receipts
FROM PUBLIC, anon, authenticated;

-- Authenticated web users get SELECT-only on exposed Phase 4 tables (gated by RLS)
GRANT SELECT ON TABLE public.consume_templates TO authenticated;
GRANT SELECT ON TABLE public.consume_template_items TO authenticated;
GRANT SELECT ON TABLE public.raid_consume_rules TO authenticated;
GRANT SELECT ON TABLE public.raid_consume_checks TO authenticated;
GRANT SELECT ON TABLE public.discord_integrations TO authenticated;
GRANT SELECT ON TABLE public.guild_reminder_templates TO authenticated;

GRANT ALL ON TABLE
  public.consume_templates,
  public.consume_template_items,
  public.raid_consume_rules,
  public.raid_consume_checks,
  public.discord_integrations,
  public.guild_reminder_templates,
  public.discord_interaction_receipts
TO service_role;

ALTER TABLE public.consume_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consume_templates FORCE ROW LEVEL SECURITY;

ALTER TABLE public.consume_template_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consume_template_items FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raid_consume_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_consume_rules FORCE ROW LEVEL SECURITY;

ALTER TABLE public.raid_consume_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raid_consume_checks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.discord_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_integrations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.guild_reminder_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_reminder_templates FORCE ROW LEVEL SECURITY;

ALTER TABLE public.discord_interaction_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_interaction_receipts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS consume_templates_select_member ON public.consume_templates;
CREATE POLICY consume_templates_select_member
  ON public.consume_templates
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS consume_template_items_select_member ON public.consume_template_items;
CREATE POLICY consume_template_items_select_member
  ON public.consume_template_items
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

DROP POLICY IF EXISTS raid_consume_rules_select_member ON public.raid_consume_rules;
CREATE POLICY raid_consume_rules_select_member
  ON public.raid_consume_rules
  FOR SELECT
  TO authenticated
  USING (public.is_active_guild_member(guild_id));

-- Personal checklists: raiders see ONLY their own rows; staff see guild rows for readiness indicators
DROP POLICY IF EXISTS raid_consume_checks_select_self_or_staff ON public.raid_consume_checks;
CREATE POLICY raid_consume_checks_select_self_or_staff
  ON public.raid_consume_checks
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_guild_member(guild_id)
    AND (
      user_id = auth.uid()
      OR public.has_active_guild_role(
        guild_id,
        ARRAY['owner', 'admin', 'officer']::public.guild_role[]
      )
    )
  );

DROP POLICY IF EXISTS discord_integrations_select_staff ON public.discord_integrations;
CREATE POLICY discord_integrations_select_staff
  ON public.discord_integrations
  FOR SELECT
  TO authenticated
  USING (
    public.has_active_guild_role(
      guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  );

DROP POLICY IF EXISTS guild_reminder_templates_select_staff ON public.guild_reminder_templates;
CREATE POLICY guild_reminder_templates_select_staff
  ON public.guild_reminder_templates
  FOR SELECT
  TO authenticated
  USING (
    public.has_active_guild_role(
      guild_id,
      ARRAY['owner', 'admin', 'officer']::public.guild_role[]
    )
  );

-- ============================================================================
-- 4. Website Authorized RPCs (authenticated role)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_consume_template(
  p_guild_id uuid,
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
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to create consume templates' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_items_json) <> 'array' OR jsonb_array_length(p_items_json) = 0 THEN
    RAISE EXCEPTION 'Consume template must contain at least one item' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.consume_templates (guild_id, name, created_by)
  VALUES (p_guild_id, trim(p_name), v_user_id)
  RETURNING * INTO v_tpl;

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
  END LOOP;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'consume_template.created',
    'consume_template',
    v_tpl.id::text,
    jsonb_build_object('name', v_tpl.name, 'item_count', jsonb_array_length(p_items_json))
  );

  RETURN v_tpl;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_consume_template(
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
    RAISE EXCEPTION 'Insufficient permissions to delete consume templates' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.consume_templates
  WHERE id = p_template_id
    AND guild_id = p_guild_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consume template not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Save raid consume rules WITHOUT resetting raid_consume_checks (Decision 6b-C)
CREATE OR REPLACE FUNCTION public.save_raid_consume_rules(
  p_guild_id uuid,
  p_raid_id uuid,
  p_rules_json jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rule jsonb;
  v_count integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to edit raid consume rules' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.raids WHERE id = p_raid_id AND guild_id = p_guild_id
  ) THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF jsonb_typeof(p_rules_json) <> 'array' THEN
    RAISE EXCEPTION 'Rules payload must be a JSON array' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.raid_consume_rules
  WHERE raid_id = p_raid_id
    AND guild_id = p_guild_id;

  FOR v_rule IN SELECT * FROM jsonb_array_elements(p_rules_json)
  LOOP
    INSERT INTO public.raid_consume_rules (
      raid_id,
      guild_id,
      item_name,
      quantity,
      target_class,
      target_role,
      note
    )
    VALUES (
      p_raid_id,
      p_guild_id,
      trim(v_rule->>'itemName'),
      (v_rule->>'quantity')::integer,
      NULLIF(trim(coalesce(v_rule->>'targetClass', '')), ''),
      NULLIF(lower(trim(coalesce(v_rule->>'targetRole', ''))), ''),
      NULLIF(trim(coalesce(v_rule->>'note', '')), '')
    );
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'raid.consumes_updated',
    'raid',
    p_raid_id::text,
    jsonb_build_object('rule_count', v_count)
  );

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_raid_consume_check(
  p_guild_id uuid,
  p_raid_id uuid,
  p_item_key text,
  p_checked boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_key text := lower(regexp_replace(trim(p_item_key), '\s+', ' ', 'g'));
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_active_guild_member(p_guild_id) THEN
    RAISE EXCEPTION 'Guild membership required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.raids WHERE id = p_raid_id AND guild_id = p_guild_id
  ) THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_checked THEN
    INSERT INTO public.raid_consume_checks (raid_id, guild_id, user_id, item_key, checked, updated_at)
    VALUES (p_raid_id, p_guild_id, v_user_id, v_key, true, now())
    ON CONFLICT (raid_id, user_id, item_key)
    DO UPDATE SET checked = true, updated_at = now();
    RETURN true;
  ELSE
    DELETE FROM public.raid_consume_checks
    WHERE raid_id = p_raid_id
      AND guild_id = p_guild_id
      AND user_id = v_user_id
      AND item_key = v_key;
    RETURN false;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_discord_integration(
  p_guild_id uuid,
  p_discord_server_id text,
  p_discord_server_name text,
  p_channel_id text,
  p_channel_name text,
  p_mention_role_id text,
  p_mention_role_name text
)
RETURNS public.discord_integrations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row public.discord_integrations;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to configure Discord integration' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.discord_integrations (
    guild_id,
    discord_server_id,
    discord_server_name,
    channel_id,
    channel_name,
    mention_role_id,
    mention_role_name,
    linked_by
  )
  VALUES (
    p_guild_id,
    trim(p_discord_server_id),
    NULLIF(trim(coalesce(p_discord_server_name, '')), ''),
    trim(p_channel_id),
    NULLIF(trim(coalesce(p_channel_name, '')), ''),
    NULLIF(trim(coalesce(p_mention_role_id, '')), ''),
    NULLIF(trim(coalesce(p_mention_role_name, '')), ''),
    v_user_id
  )
  ON CONFLICT (guild_id)
  DO UPDATE SET
    discord_server_id = EXCLUDED.discord_server_id,
    discord_server_name = EXCLUDED.discord_server_name,
    channel_id = EXCLUDED.channel_id,
    channel_name = EXCLUDED.channel_name,
    mention_role_id = EXCLUDED.mention_role_id,
    mention_role_name = EXCLUDED.mention_role_name,
    linked_by = EXCLUDED.linked_by
  RETURNING * INTO v_row;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'discord.integration_updated',
    'discord_integration',
    v_row.id::text,
    jsonb_build_object(
      'discord_server_id', v_row.discord_server_id,
      'channel_id', v_row.channel_id,
      'has_mention_role', v_row.mention_role_id IS NOT NULL
    )
  );

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.unlink_discord_integration(p_guild_id uuid)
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
    RAISE EXCEPTION 'Insufficient permissions to unlink Discord integration' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.discord_integrations WHERE guild_id = p_guild_id;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'discord.integration_unlinked',
    'guild',
    p_guild_id::text,
    '{}'::jsonb
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_guild_reminder_template(
  p_guild_id uuid,
  p_template_type public.reminder_template_type,
  p_body_template text
)
RETURNS public.guild_reminder_templates
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row public.guild_reminder_templates;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_active_guild_role(
    p_guild_id,
    ARRAY['owner', 'admin', 'officer']::public.guild_role[]
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to edit reminder templates' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.guild_reminder_templates (
    guild_id,
    template_type,
    body_template,
    updated_by,
    updated_at
  )
  VALUES (
    p_guild_id,
    p_template_type,
    trim(p_body_template),
    v_user_id,
    now()
  )
  ON CONFLICT (guild_id, template_type)
  DO UPDATE SET
    body_template = EXCLUDED.body_template,
    updated_by = EXCLUDED.updated_by,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'discord.reminder_template_updated',
    'guild_reminder_template',
    p_template_type::text,
    '{}'::jsonb
  );

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_raid_discord_message(
  p_guild_id uuid,
  p_raid_id uuid,
  p_kind text,
  p_channel_id text,
  p_message_id text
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

  IF p_kind = 'announcement' THEN
    UPDATE public.raids
    SET
      discord_announcement_channel_id = p_channel_id,
      discord_announcement_message_id = p_message_id
    WHERE id = p_raid_id
      AND guild_id = p_guild_id;
  ELSIF p_kind = 'roster' THEN
    UPDATE public.raids
    SET
      discord_roster_channel_id = p_channel_id,
      discord_roster_message_id = p_message_id
    WHERE id = p_raid_id
      AND guild_id = p_guild_id;
  ELSE
    RAISE EXCEPTION 'Invalid Discord message kind' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_guild_id,
    v_user_id,
    'discord.' || p_kind || '_posted',
    'raid',
    p_raid_id::text,
    jsonb_build_object('channel_id', p_channel_id, 'message_id', p_message_id)
  );
END;
$$;

-- Decision 7B: Active guild members with >= 1 approved character who have NOT signed up for p_raid_id
CREATE OR REPLACE FUNCTION public.get_non_responding_approved_members(
  p_guild_id uuid,
  p_raid_id uuid
)
RETURNS TABLE (
  user_id uuid,
  discord_user_id text,
  display_name text
)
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

  RETURN QUERY
  SELECT DISTINCT p.user_id, p.discord_user_id, p.display_name
  FROM public.guild_members gm
  INNER JOIN public.profiles p ON p.user_id = gm.user_id
  WHERE gm.guild_id = p_guild_id
    AND EXISTS (
      SELECT 1
      FROM public.characters c
      WHERE c.guild_id = p_guild_id
        AND c.user_id = gm.user_id
        AND c.claim_status = 'approved'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.raid_signups rs
      WHERE rs.guild_id = p_guild_id
        AND rs.raid_id = p_raid_id
        AND rs.user_id = gm.user_id
    )
  ORDER BY p.display_name ASC;
END;
$$;

-- ============================================================================
-- 5. Restricted Discord Bot Runtime Role & Approved discord_* RPCs (Decision 2B)
--    ZERO table grants, ZERO service_role usage.
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discord_bot_runtime') THEN
    CREATE ROLE discord_bot_runtime
      LOGIN
      NOINHERIT
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION;
  END IF;
END $$;

REVOKE ALL ON SCHEMA public FROM discord_bot_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM discord_bot_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM discord_bot_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM discord_bot_runtime;

GRANT USAGE ON SCHEMA public TO discord_bot_runtime;
GRANT USAGE ON TYPE public.raid_signup_status, public.reminder_template_type TO discord_bot_runtime;

-- 5.1 Atomic interaction deduplication claim (returns true if new, false if duplicate)
CREATE OR REPLACE FUNCTION public.discord_claim_interaction(
  p_interaction_id text,
  p_discord_server_id text,
  p_actor_discord_id text,
  p_action_type text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_guild_id uuid;
  v_inserted text;
BEGIN
  SELECT di.guild_id
  INTO v_guild_id
  FROM public.discord_integrations di
  INNER JOIN public.guilds g ON g.id = di.guild_id
  WHERE di.discord_server_id = p_discord_server_id
    AND g.deleted_at IS NULL;

  INSERT INTO public.discord_interaction_receipts (
    interaction_id,
    guild_id,
    actor_discord_id,
    action_type
  )
  VALUES (
    trim(p_interaction_id),
    v_guild_id,
    trim(p_actor_discord_id),
    trim(p_action_type)
  )
  ON CONFLICT (interaction_id) DO NOTHING
  RETURNING interaction_id INTO v_inserted;

  RETURN v_inserted IS NOT NULL;
END;
$$;

-- 5.2 Resolve linked 1:1 guild + verify actor profile & guild membership
CREATE OR REPLACE FUNCTION public.discord_get_guild_context(
  p_discord_server_id text,
  p_actor_discord_id text
)
RETURNS TABLE (
  guild_id uuid,
  guild_slug text,
  guild_name text,
  guild_timezone text,
  channel_id text,
  mention_role_id text,
  actor_user_id uuid,
  actor_role public.guild_role,
  actor_display_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    g.id AS guild_id,
    g.slug AS guild_slug,
    g.name AS guild_name,
    g.timezone AS guild_timezone,
    di.channel_id,
    di.mention_role_id,
    p.user_id AS actor_user_id,
    gm.role AS actor_role,
    p.display_name AS actor_display_name
  FROM public.discord_integrations di
  INNER JOIN public.guilds g ON g.id = di.guild_id AND g.deleted_at IS NULL
  LEFT JOIN public.profiles p ON p.discord_user_id = p_actor_discord_id
  LEFT JOIN public.guild_members gm ON gm.guild_id = g.id AND gm.user_id = p.user_id
  WHERE di.discord_server_id = p_discord_server_id
  LIMIT 1;
$$;

-- 5.3 List relevant active non-cancelled raids for linked guild
CREATE OR REPLACE FUNCTION public.discord_list_active_raids(
  p_discord_server_id text,
  p_actor_discord_id text
)
RETURNS TABLE (
  raid_id uuid,
  raid_name text,
  raid_type_id text,
  start_at timestamptz,
  signup_deadline timestamptz,
  status public.raid_status,
  guild_slug text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx record;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL OR v_ctx.actor_role IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.name,
    r.raid_type_id,
    r.start_at,
    r.signup_deadline,
    r.status,
    v_ctx.guild_slug
  FROM public.raids r
  WHERE r.guild_id = v_ctx.guild_id
    AND r.status <> 'cancelled'
    AND r.start_at >= now() - interval '6 hours'
  ORDER BY r.start_at ASC
  LIMIT 20;
END;
$$;

-- 5.4 Get Discord signup context (raid + actor's approved characters + current signup)
CREATE OR REPLACE FUNCTION public.discord_get_signup_context(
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
  v_chars jsonb;
  v_signup jsonb;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL THEN
    RETURN jsonb_build_object('error', 'server_not_linked');
  END IF;

  IF v_ctx.actor_user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'account_not_linked', 'guild_slug', v_ctx.guild_slug);
  END IF;

  IF v_ctx.actor_role IS NULL THEN
    RETURN jsonb_build_object('error', 'not_guild_member', 'guild_slug', v_ctx.guild_slug);
  END IF;

  SELECT * INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = v_ctx.guild_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'raid_not_found');
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'name', c.name || ' ' || c.surname,
      'class_name', c.class_name,
      'main_spec', c.main_spec,
      'off_spec', c.off_spec
    ) ORDER BY c.name ASC
  ), '[]'::jsonb)
  INTO v_chars
  FROM public.characters c
  WHERE c.guild_id = v_ctx.guild_id
    AND c.user_id = v_ctx.actor_user_id
    AND c.claim_status = 'approved';

  SELECT jsonb_build_object(
    'character_id', rs.character_id,
    'status', rs.status,
    'allow_offspec', rs.allow_offspec
  )
  INTO v_signup
  FROM public.raid_signups rs
  WHERE rs.guild_id = v_ctx.guild_id
    AND rs.raid_id = p_raid_id
    AND rs.user_id = v_ctx.actor_user_id;

  RETURN jsonb_build_object(
    'guild_id', v_ctx.guild_id,
    'guild_slug', v_ctx.guild_slug,
    'actor_role', v_ctx.actor_role,
    'raid_id', v_raid.id,
    'raid_name', v_raid.name,
    'raid_status', v_raid.status,
    'start_at', v_raid.start_at,
    'signup_deadline', v_raid.signup_deadline,
    'deadline_passed', now() > v_raid.signup_deadline,
    'approved_characters', v_chars,
    'current_signup', v_signup
  );
END;
$$;

-- 5.5 Upsert signup from Discord interaction (enforces approved char, membership & deadline)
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
    RETURN jsonb_build_object('ok', false, 'error', 'You must sign in on the website and join this guild first.');
  END IF;

  SELECT * INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = v_ctx.guild_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Raid not found in this guild.');
  END IF;

  IF v_raid.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This raid has been cancelled.');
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
    RETURN jsonb_build_object('ok', false, 'error', 'Selected character is not an approved character linked to your account.');
  END IF;

  INSERT INTO public.raid_signups (
    raid_id,
    guild_id,
    user_id,
    character_id,
    status,
    allow_offspec,
    signed_at
  )
  VALUES (
    p_raid_id,
    v_ctx.guild_id,
    v_ctx.actor_user_id,
    p_character_id,
    p_status,
    coalesce(p_allow_offspec, false),
    now()
  )
  ON CONFLICT (raid_id, user_id)
  DO UPDATE SET
    character_id = EXCLUDED.character_id,
    status = EXCLUDED.status,
    allow_offspec = EXCLUDED.allow_offspec,
    signed_at = CASE
      WHEN public.raid_signups.status = 'declined' AND EXCLUDED.status <> 'declined' THEN now()
      ELSE public.raid_signups.signed_at
    END;

  RETURN jsonb_build_object(
    'ok', true,
    'guild_slug', v_ctx.guild_slug,
    'raid_name', v_raid.name,
    'character_name', v_char.name || ' ' || v_char.surname,
    'main_spec', v_char.main_spec,
    'off_spec', v_char.off_spec,
    'status', p_status,
    'allow_offspec', coalesce(p_allow_offspec, false)
  );
END;
$$;

-- 5.6 Personal consume context for /consumes (ephemeral only)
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

  -- Check latest published roster slot first (matches assigned role including off-spec)
  SELECT id INTO v_pub_version_id
  FROM public.raid_roster_versions
  WHERE raid_id = p_raid_id
    AND guild_id = v_ctx.guild_id
    AND state = 'published'
  ORDER BY revision DESC
  LIMIT 1;

  IF v_pub_version_id IS NOT NULL THEN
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
  END IF;

  -- Preliminary checklist after signup if not in published slot yet (Decision 6a-B)
  IF v_slot.class_name IS NULL THEN
    SELECT
      c.class_name,
      c.main_spec AS assigned_spec,
      c.name || ' ' || c.surname AS character_name,
      rs.status AS signup_status
    INTO v_signup
    FROM public.raid_signups rs
    INNER JOIN public.characters c ON c.id = rs.character_id AND c.guild_id = rs.guild_id
    WHERE rs.raid_id = p_raid_id
      AND rs.guild_id = v_ctx.guild_id
      AND rs.user_id = v_ctx.actor_user_id
      AND rs.status <> 'declined'
    LIMIT 1;
  END IF;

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
    'assigned_role', v_slot.assigned_role,
    'rules', v_rules,
    'checked_keys', v_checks
  );
END;
$$;

-- 5.7 Toggle consume check from Discord /consumes button (synced with website)
CREATE OR REPLACE FUNCTION public.discord_toggle_consume_check(
  p_discord_server_id text,
  p_actor_discord_id text,
  p_raid_id uuid,
  p_item_key text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx record;
  v_key text := lower(regexp_replace(trim(p_item_key), '\s+', ' ', 'g'));
  v_exists boolean;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL OR v_ctx.actor_user_id IS NULL OR v_ctx.actor_role IS NULL THEN
    RAISE EXCEPTION 'Unauthorized guild member' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.raids WHERE id = p_raid_id AND guild_id = v_ctx.guild_id
  ) THEN
    RAISE EXCEPTION 'Raid not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.raid_consume_checks
    WHERE raid_id = p_raid_id
      AND guild_id = v_ctx.guild_id
      AND user_id = v_ctx.actor_user_id
      AND item_key = v_key
      AND checked = true
  )
  INTO v_exists;

  IF v_exists THEN
    DELETE FROM public.raid_consume_checks
    WHERE raid_id = p_raid_id
      AND guild_id = v_ctx.guild_id
      AND user_id = v_ctx.actor_user_id
      AND item_key = v_key;
    RETURN false;
  ELSE
    INSERT INTO public.raid_consume_checks (raid_id, guild_id, user_id, item_key, checked, updated_at)
    VALUES (p_raid_id, v_ctx.guild_id, v_ctx.actor_user_id, v_key, true, now())
    ON CONFLICT (raid_id, user_id, item_key)
    DO UPDATE SET checked = true, updated_at = now();
    RETURN true;
  END IF;
END;
$$;

-- 5.8 Reminder context for /remind (enforces Owner/Admin/Officer RBAC + 7B audience)
CREATE OR REPLACE FUNCTION public.discord_get_reminder_context(
  p_discord_server_id text,
  p_actor_discord_id text,
  p_raid_id uuid,
  p_template_type public.reminder_template_type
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
  v_template text;
  v_recipients jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL THEN
    RETURN jsonb_build_object('error', 'server_not_linked');
  END IF;

  IF v_ctx.actor_role IS NULL OR v_ctx.actor_role NOT IN ('owner', 'admin', 'officer') THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_raid
  FROM public.raids
  WHERE id = p_raid_id
    AND guild_id = v_ctx.guild_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'raid_not_found');
  END IF;

  SELECT body_template INTO v_template
  FROM public.guild_reminder_templates
  WHERE guild_id = v_ctx.guild_id
    AND template_type = p_template_type;

  IF p_template_type = 'signup_reminder' THEN
    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'user_id', sub.user_id,
        'discord_user_id', sub.discord_user_id,
        'display_name', sub.display_name
      ) ORDER BY sub.display_name ASC
    ), '[]'::jsonb)
    INTO v_recipients
    FROM (
      SELECT DISTINCT p.user_id, p.discord_user_id, p.display_name
      FROM public.guild_members gm
      INNER JOIN public.profiles p ON p.user_id = gm.user_id
      WHERE gm.guild_id = v_ctx.guild_id
        AND EXISTS (
          SELECT 1
          FROM public.characters c
          WHERE c.guild_id = v_ctx.guild_id
            AND c.user_id = gm.user_id
            AND c.claim_status = 'approved'
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.raid_signups rs
          WHERE rs.guild_id = v_ctx.guild_id
            AND rs.raid_id = p_raid_id
            AND rs.user_id = gm.user_id
        )
    ) sub;
  END IF;

  RETURN jsonb_build_object(
    'guild_id', v_ctx.guild_id,
    'guild_slug', v_ctx.guild_slug,
    'channel_id', v_ctx.channel_id,
    'mention_role_id', v_ctx.mention_role_id,
    'raid_id', v_raid.id,
    'raid_name', v_raid.name,
    'start_at', v_raid.start_at,
    'raid_status', v_raid.status,
    'template_body', v_template,
    'recipients', v_recipients
  );
END;
$$;

-- 5.9 Record Discord-triggered reminder audit log (staff RBAC verified)
CREATE OR REPLACE FUNCTION public.discord_record_reminder_audit(
  p_discord_server_id text,
  p_actor_discord_id text,
  p_raid_id uuid,
  p_action text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx record;
BEGIN
  SELECT * INTO v_ctx
  FROM public.discord_get_guild_context(p_discord_server_id, p_actor_discord_id);

  IF v_ctx.guild_id IS NULL OR v_ctx.actor_user_id IS NULL OR v_ctx.actor_role NOT IN ('owner', 'admin', 'officer') THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.audit_log (guild_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_ctx.guild_id,
    v_ctx.actor_user_id,
    trim(p_action),
    'raid',
    p_raid_id::text,
    coalesce(p_metadata, '{}'::jsonb)
  );
END;
$$;

-- ============================================================================
-- 6. Function Execution Privileges (Strict Separation: authenticated vs discord_bot_runtime)
-- ============================================================================

-- Website RPCs -> authenticated ONLY (NOT PUBLIC, NOT anon, NOT discord_bot_runtime)
REVOKE ALL ON FUNCTION public.create_consume_template(uuid, text, jsonb) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.delete_consume_template(uuid, uuid) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.save_raid_consume_rules(uuid, uuid, jsonb) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.toggle_raid_consume_check(uuid, uuid, text, boolean) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.upsert_discord_integration(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.unlink_discord_integration(uuid) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.upsert_guild_reminder_template(uuid, public.reminder_template_type, text) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.save_raid_discord_message(uuid, uuid, text, text, text) FROM PUBLIC, anon, discord_bot_runtime;
REVOKE ALL ON FUNCTION public.get_non_responding_approved_members(uuid, uuid) FROM PUBLIC, anon, discord_bot_runtime;

GRANT EXECUTE ON FUNCTION public.create_consume_template(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_consume_template(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_raid_consume_rules(uuid, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_raid_consume_check(uuid, uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_discord_integration(uuid, text, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unlink_discord_integration(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_guild_reminder_template(uuid, public.reminder_template_type, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_raid_discord_message(uuid, uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_non_responding_approved_members(uuid, uuid) TO authenticated;

-- Discord Runtime RPCs -> discord_bot_runtime ONLY (NOT PUBLIC, NOT anon, NOT authenticated)
REVOKE ALL ON FUNCTION public.discord_claim_interaction(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_get_guild_context(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_list_active_raids(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_get_signup_context(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_upsert_signup(text, text, uuid, uuid, public.raid_signup_status, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_get_personal_consumes_context(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_toggle_consume_check(text, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_get_reminder_context(text, text, uuid, public.reminder_template_type) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.discord_record_reminder_audit(text, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.discord_claim_interaction(text, text, text, text) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_get_guild_context(text, text) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_list_active_raids(text, text) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_get_signup_context(text, text, uuid) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_upsert_signup(text, text, uuid, uuid, public.raid_signup_status, boolean) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_get_personal_consumes_context(text, text, uuid) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_toggle_consume_check(text, text, uuid, text) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_get_reminder_context(text, text, uuid, public.reminder_template_type) TO discord_bot_runtime;
GRANT EXECUTE ON FUNCTION public.discord_record_reminder_audit(text, text, uuid, text, jsonb) TO discord_bot_runtime;
