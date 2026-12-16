-- Correct only the audit INSERT targets. Notifications use actor_user_id.
-- Preserve the installed signatures, security settings and grants.
DO $repair$
DECLARE
  target regprocedure;
  definition text;
  previous constant text := 'INSERT INTO public.audit_log (guild_id, actor_user_id,';
  corrected constant text := 'INSERT INTO public.audit_log (guild_id, actor_id,';
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.upsert_blizzard_guild_integration'::regproc::regprocedure,
    'public.save_blizzard_guild_ranks'::regproc::regprocedure,
    'public.record_blizzard_guild_sync_failure'::regproc::regprocedure,
    'public.commit_blizzard_guild_sync'::regproc::regprocedure,
    'public.submit_character_claim'::regproc::regprocedure,
    'public.review_character_claim'::regproc::regprocedure,
    'public.update_character_specs_and_roles'::regproc::regprocedure,
    'public.officer_release_or_reassign_character'::regproc::regprocedure
  ] LOOP
    definition := pg_get_functiondef(target);
    IF strpos(definition, previous) > 0 THEN
      EXECUTE replace(definition, previous, corrected);
    ELSIF strpos(definition, corrected) = 0 THEN
      RAISE EXCEPTION 'Unexpected audit statement in %', target;
    END IF;
  END LOOP;
END;
$repair$;
