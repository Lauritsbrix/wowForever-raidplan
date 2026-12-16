-- Always run both SELECT INTO statements so empty results still define the record fields.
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

  -- Preliminary checklist after signup if not in published slot yet (Decision 6a-B)
  SELECT
    c.class_name,
    c.main_spec AS assigned_spec,
    c.name || ' ' || c.surname AS character_name,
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
    'assigned_role', v_slot.assigned_role,
    'rules', v_rules,
    'checked_keys', v_checks
  );
END;
$$;
