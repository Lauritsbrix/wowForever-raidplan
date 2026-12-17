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
    entity_id,
    metadata
  )
  VALUES (
    p_guild_id,
    CASE WHEN v_request_kind = 'main_change' THEN 'main_change_requested' ELSE 'claim_requested' END,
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
