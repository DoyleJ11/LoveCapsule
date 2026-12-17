-- Deterministic conflicts must not use PostgreSQL's transient serialization error.
-- Keep the existing clients' JSON code and return HTTP 409 via PostgREST 14.
-- https://docs.postgrest.org/en/v14/references/errors.html
CREATE OR REPLACE FUNCTION public.adventure_save(p_run public.adventure_runs) RETURNS public.adventure_runs
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE saved public.adventure_runs;
BEGIN
  UPDATE public.adventure_runs SET state=p_run.state,began_at=p_run.began_at,date_bypass=p_run.date_bypass,
    gps_bypass=p_run.gps_bypass,version=version+1
    WHERE id=p_run.id AND version=p_run.version AND retired_at IS NULL RETURNING * INTO saved;
  IF NOT FOUND THEN
    RAISE SQLSTATE 'PGRST' USING
      MESSAGE='{"code":"40001","message":"Stale run","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
      DETAIL='{"status":409,"headers":{}}';
  END IF;
  RETURN saved;
END $$;

CREATE OR REPLACE FUNCTION public.adventure_visit(p_run uuid,p_mode text,p_action text,p_chapter text DEFAULT NULL,
  p_key text DEFAULT NULL,p_value text DEFAULT NULL,p_sample jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; before_state jsonb; cfg jsonb; ch jsonb; responses jsonb;
  complete boolean:=false; source text;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'player');
  before_state:=r.state;
  r.state:=public.adventure_grants(r);
  IF p_action='begin' THEN
    IF r.began_at IS NULL THEN r.began_at:=public.adventure_now(); before_state:=NULL; END IF;
  ELSE
    cfg:=public.adventure_content(r)->'chapters'->p_chapter;
    IF cfg IS NULL OR r.began_at IS NULL THEN RAISE EXCEPTION 'Begin or choose a valid chapter'; END IF;
    ch:=coalesce(r.state->p_chapter,'{}');
    CASE p_action
      WHEN 'arrive' THEN
        IF NOT ch ? 'location' THEN
          IF r.gps_bypass AND p_chapter<>'dinner' THEN source:='bypass';
          ELSIF public.adventure_arrived(cfg->'location',p_sample) THEN source:='gps';
          ELSE RAISE EXCEPTION 'Check location again'; END IF;
          ch:=ch||jsonb_build_object('location',public.adventure_stamp(source));
        END IF;
      WHEN 'answer' THEN
        IF NOT ch ? 'location' THEN RAISE EXCEPTION 'Location required'; END IF;
        responses:=coalesce(ch->'responses','{}');
        IF p_chapter='white-rock' THEN
          IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(cfg->'questions') q,
            LATERAL jsonb_array_elements(q->'options') o WHERE q->>'id'=p_key AND o->>'id'=p_value)
          THEN RAISE EXCEPTION 'Invalid option'; END IF;
          complete:=(SELECT count(*)=jsonb_array_length(cfg->'questions')
            FROM jsonb_object_keys(responses||jsonb_build_object(p_key,p_value)));
        ELSIF p_chapter='granville' THEN
          IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(cfg->'prompts') t WHERE t->>'id'=p_key)
            OR p_value IS NULL OR p_value NOT IN ('photo','manual') THEN RAISE EXCEPTION 'Invalid prompt'; END IF;
          complete:=(SELECT count(*)=4 FROM jsonb_object_keys(responses||jsonb_build_object(p_key,p_value)));
        ELSE
          IF p_key IS DISTINCT FROM 'visit' OR p_value IS NULL OR NOT
             ((p_chapter='head-spa' AND p_value='finish') OR
              (p_chapter IN ('art-gallery','robson') AND p_value IN ('photo','manual')))
          THEN RAISE EXCEPTION 'Invalid activity'; END IF;
          complete:=true;
        END IF;
        IF responses ? p_key AND responses->>p_key<>p_value THEN
          RAISE SQLSTATE 'PGRST' USING
            MESSAGE='{"code":"40001","message":"Answer conflict","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
            DETAIL='{"status":409,"headers":{}}';
        END IF;
        ch:=ch||jsonb_build_object('responses',responses||jsonb_build_object(p_key,p_value));
        IF coalesce(ch->>'activity','') NOT IN ('completed','skipped') THEN
          ch:=ch||jsonb_build_object('activity',CASE WHEN complete THEN 'completed' ELSE 'in_progress' END,
            'activityStamp',CASE WHEN complete OR NOT ch ? 'activityStamp' THEN public.adventure_stamp('participant') ELSE ch->'activityStamp' END);
        END IF;
      WHEN 'done' THEN
        IF NOT ch ? 'completion' THEN
          IF NOT public.adventure_done_allowed(p_chapter,ch) THEN RAISE EXCEPTION 'Not ready'; END IF;
          ch:=ch||jsonb_build_object('completion',public.adventure_stamp('participant'));
        END IF;
      WHEN 'open' THEN
        IF NOT ch ? 'video' THEN RAISE EXCEPTION 'Locked'; END IF;
        IF NOT ch ? 'openedAt' THEN ch:=ch||jsonb_build_object('openedAt',public.adventure_now()); END IF;
      ELSE RAISE EXCEPTION 'Invalid action';
    END CASE;
    r.state:=jsonb_set(r.state,ARRAY[p_chapter],ch);
    r.state:=public.adventure_grants(r);
  END IF;
  IF before_state IS DISTINCT FROM r.state THEN r:=public.adventure_save(r); END IF;
  RETURN jsonb_build_object('version',r.version);
END $$;

CREATE OR REPLACE FUNCTION public.adventure_override(p_run uuid,p_mode text,p_request uuid,p_action text,p_reason text,
  p_chapter text DEFAULT NULL,p_confirm boolean DEFAULT false,p_repair text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; original public.adventure_runs; receipt public.adventure_overrides;
  chapters jsonb; k text; ch jsonb; prev jsonb; axis text; axes text[]; diff jsonb:='{}'; input_hash text;
  change jsonb; act text; resulting uuid;
BEGIN
  IF p_request IS NULL OR p_action IS NULL OR p_reason IS NULL OR p_reason NOT IN
    ('recovery','schedule','rehearsal','accessibility') THEN RAISE EXCEPTION 'Invalid request'; END IF;
  input_hash:=encode(sha256(convert_to(jsonb_build_array(p_action,p_reason,p_chapter,p_confirm,p_repair)::text,'UTF8')),'hex');
  r:=public.adventure_lock(p_run,p_mode,CASE WHEN p_action='reset_preview' THEN 'reset' ELSE 'organizer' END);
  original:=r;
  IF NOT public.adventure_released(r) AND p_action<>'enable_now' THEN RAISE EXCEPTION 'Locked'; END IF;
  SELECT * INTO receipt FROM public.adventure_overrides WHERE run_id=p_run AND actor_id=auth.uid() AND request_id=p_request;
  IF FOUND THEN
    IF receipt.digest<>input_hash THEN
      RAISE SQLSTATE 'PGRST' USING
        MESSAGE='{"code":"40001","message":"Conflicting retry","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
        DETAIL='{"status":409,"headers":{}}';
    END IF;
    RETURN jsonb_build_object('version',receipt.new_version,'changes',receipt.changes);
  END IF;
  IF r.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Retired preview'; END IF;
  chapters:=public.adventure_content(r)->'chapters';
  IF p_action IN ('enable_now','disable_gps','unlock_all','reset_preview') THEN
    IF p_chapter IS NOT NULL THEN RAISE EXCEPTION 'Unexpected chapter'; END IF;
  ELSIF p_chapter IS NULL OR NOT chapters ? p_chapter THEN RAISE EXCEPTION 'Invalid chapter'; END IF;
  IF p_action<>'repair' AND p_repair IS NOT NULL THEN RAISE EXCEPTION 'Unexpected repair'; END IF;
  IF p_action IN ('enable_now','unlock_all','reset_preview','finale') AND p_confirm IS NOT TRUE
    THEN RAISE EXCEPTION 'Confirmation required'; END IF;

  CASE p_action
    WHEN 'enable_now' THEN
      IF NOT r.date_bypass THEN r.date_bypass:=true; diff:='{"dateBypass":true}'; END IF;
    WHEN 'disable_gps' THEN
      IF NOT r.gps_bypass THEN r.gps_bypass:=true; diff:='{"gpsBypass":true}'; END IF;
    WHEN 'reset_preview' THEN
      IF r.mode<>'preview' THEN RAISE EXCEPTION 'Preview only'; END IF;
      UPDATE public.adventure_runs SET retired_at=now(),version=version+1,state='{}',began_at=NULL
        WHERE id=p_run RETURNING version INTO r.version;
      UPDATE public.adventure_media SET status='retired',caption='' WHERE run_id=p_run;
      INSERT INTO public.adventure_runs(event_id,revision,mode,preview_at)
        VALUES(r.event_id,r.revision,'preview',r.preview_at) RETURNING id INTO resulting;
      diff:=jsonb_build_object('newPreview',resulting);
    WHEN 'unlock_all' THEN
      FOR k IN SELECT jsonb_object_keys(chapters) LOOP
        ch:=coalesce(r.state->k,'{}');
        IF k<>'head-spa' AND NOT ch ? 'video' THEN
          r.state:=jsonb_set(r.state,ARRAY[k],ch||jsonb_build_object('video',public.adventure_stamp(
            CASE WHEN k='dinner' THEN 'finale_override' ELSE 'recovery' END)));
          diff:=jsonb_set(diff,ARRAY[k],'{"video":true}');
        END IF;
      END LOOP;
    ELSE
      k:=p_chapter;
      prev:=coalesce(r.state->k,'{}'); ch:=prev;
      IF p_action='repair' THEN
        axes:=p_repair;
        IF coalesce(cardinality(axes),0) NOT BETWEEN 1 AND 3 OR array_ndims(axes)<>1
          OR NOT axes <@ ARRAY['location','complete_activity','skip','complete']
          OR (axes @> ARRAY['complete_activity','skip']) OR cardinality(axes)<>(SELECT count(DISTINCT x) FROM unnest(axes) x)
        THEN RAISE EXCEPTION 'Invalid repair'; END IF;
      ELSIF p_action IN ('location','skip','complete_activity','complete','reveal','finale') THEN axes:=ARRAY[p_action];
      ELSE RAISE EXCEPTION 'Invalid action'; END IF;
      IF 'location'=ANY(axes) THEN
        IF k='dinner' AND p_confirm IS NOT TRUE THEN RAISE EXCEPTION 'Confirm dinner arrival'; END IF;
        IF NOT ch ? 'location' THEN ch:=ch||jsonb_build_object('location',public.adventure_stamp('manual')); END IF;
      END IF;
      IF axes && ARRAY['complete_activity','skip'] THEN
        act:=CASE WHEN 'skip'=ANY(axes) THEN 'skipped' ELSE 'completed' END;
        IF coalesce(ch->>'activity','') NOT IN ('completed','skipped') THEN
          ch:=ch||jsonb_build_object('activity',act,'activityStamp',public.adventure_stamp('manual'));
        END IF;
      END IF;
      IF 'complete'=ANY(axes) AND NOT ch ? 'completion' THEN
        ch:=ch||jsonb_build_object('completion',public.adventure_stamp('manual'));
      END IF;
      IF p_action IN ('reveal','finale') THEN
        IF k='head-spa' OR (p_action='finale' AND k<>'dinner') THEN RAISE EXCEPTION 'Invalid reveal'; END IF;
        IF k='dinner' AND p_confirm IS NOT TRUE THEN RAISE EXCEPTION 'Confirm finale'; END IF;
        IF NOT ch ? 'video' THEN ch:=ch||jsonb_build_object('video',
          public.adventure_stamp(CASE WHEN k='dinner' THEN 'finale_override' ELSE 'recovery' END)); END IF;
      ELSIF k='dinner' AND ch ? 'location' AND NOT ch ? 'video' THEN
        ch:=ch||jsonb_build_object('video',public.adventure_stamp('arrival'));
      ELSIF k NOT IN ('dinner','head-spa') AND axes && ARRAY['complete_activity','skip']
        AND public.adventure_done_allowed(k,ch) AND NOT ch ? 'video' THEN
        ch:=ch||jsonb_build_object('video',public.adventure_stamp('activity'));
      END IF;
      change:='{}';
      FOREACH axis IN ARRAY ARRAY['location','activity','video','completion'] LOOP
        IF prev->axis IS DISTINCT FROM ch->axis THEN
          change:=change||jsonb_build_object(axis,CASE WHEN axis='activity' THEN ch->axis ELSE 'true'::jsonb END);
        END IF;
      END LOOP;
      IF change<>'{}' THEN
        diff:=jsonb_build_object(k,change);
        r.state:=jsonb_set(r.state,ARRAY[k],ch);
      END IF;
  END CASE;
  IF diff<>'{}' AND resulting IS NULL THEN r:=public.adventure_save(r); END IF;
  INSERT INTO public.adventure_overrides(run_id,actor_id,request_id,action,chapter,reason,digest,old_version,new_version,changes)
    VALUES(r.id,auth.uid(),p_request,p_action,p_chapter,p_reason,input_hash,original.version,r.version,diff);
  RETURN jsonb_build_object('version',r.version,'changes',diff);
END $$;

CREATE OR REPLACE FUNCTION public.adventure_prepare_photo(p_run uuid,p_mode text,p_request uuid,p_chapter text,p_slot text,
  p_bytes integer,p_sha256 text,p_replaces uuid DEFAULT NULL,p_base_version bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; cfg jsonb; m public.adventure_media; prior public.adventure_media;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'player');
  cfg:=public.adventure_content(r)->'chapters'->p_chapter;
  IF r.began_at IS NULL OR cfg IS NULL OR NOT coalesce(r.state->p_chapter ?| ARRAY['location','completion','video'],false)
     OR p_slot IS NULL OR (p_chapter<>'granville' AND p_slot<>'memory')
     OR (p_chapter='granville' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(cfg->'prompts') p WHERE p->>'id'=p_slot))
  THEN RAISE EXCEPTION 'Invalid slot'; END IF;
  SELECT * INTO m FROM public.adventure_media WHERE run_id=p_run AND request_id=p_request;
  IF FOUND THEN
    IF (m.chapter,m.slot,m.bytes,m.sha256,m.replaces,m.base_version) IS DISTINCT FROM
        (p_chapter,p_slot,p_bytes,p_sha256,p_replaces,p_base_version)
    THEN
      RAISE SQLSTATE 'PGRST' USING
        MESSAGE='{"code":"40001","message":"Conflicting retry","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
        DETAIL='{"status":409,"headers":{}}';
    END IF;
  ELSE
    SELECT * INTO prior FROM public.adventure_media WHERE run_id=p_run AND chapter=p_chapter AND slot=p_slot AND status='current';
    IF (prior.id,prior.edit_version) IS DISTINCT FROM (p_replaces,p_base_version)
    THEN
      RAISE SQLSTATE 'PGRST' USING
        MESSAGE='{"code":"40001","message":"Stale photo","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
        DETAIL='{"status":409,"headers":{}}';
    END IF;
    INSERT INTO public.adventure_media(event_id,revision,run_id,chapter,slot,kind,mime,bytes,sha256,
      request_id,replaces,base_version,expires_at)
      VALUES(r.event_id,r.revision,r.id,p_chapter,p_slot,'photo','image/jpeg',p_bytes,p_sha256,
        p_request,p_replaces,p_base_version,now()+interval '24 hours') RETURNING * INTO m;
    r:=public.adventure_save(r);
  END IF;
  RETURN jsonb_build_object('id',m.id,'status',CASE WHEN m.status='pending' AND m.expires_at<=now() THEN 'expired'
    ELSE m.status END,'version',r.version,'expiresAt',m.expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.adventure_commit_photo(p_run uuid,p_mode text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; m public.adventure_media; prior public.adventure_media;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'player');
  SELECT * INTO m FROM public.adventure_media WHERE run_id=r.id AND id=p_id FOR UPDATE;
  IF NOT FOUND OR m.status='retired' THEN RAISE EXCEPTION 'Unavailable'; END IF;
  IF m.status='pending' THEN
    IF m.expires_at<=now() OR NOT public.adventure_object_exists(m) THEN RAISE EXCEPTION 'Upload required'; END IF;
    SELECT * INTO prior FROM public.adventure_media WHERE run_id=r.id AND chapter=m.chapter AND slot=m.slot AND status='current';
    IF (prior.id,prior.edit_version) IS DISTINCT FROM (m.replaces,m.base_version)
    THEN
      RAISE SQLSTATE 'PGRST' USING
        MESSAGE='{"code":"40001","message":"Stale photo","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
        DETAIL='{"status":409,"headers":{}}';
    END IF;
    UPDATE public.adventure_media SET status='retired' WHERE id=prior.id;
    UPDATE public.adventure_media SET status='current',committed_at=now(),caption=coalesce(prior.caption,'')
      WHERE id=m.id RETURNING * INTO m;
    -- Retire competing intents, even if the new photo is later removed.
    UPDATE public.adventure_media SET status='retired' WHERE run_id=r.id AND chapter=m.chapter
      AND slot=m.slot AND status='pending';
    r:=public.adventure_save(r);
  END IF;
  RETURN jsonb_build_object('id',m.id,'version',r.version,'committedAt',m.committed_at);
END $$;

CREATE OR REPLACE FUNCTION public.adventure_edit_photo(p_run uuid,p_mode text,p_id uuid,p_version bigint,
  p_caption text DEFAULT NULL,p_remove boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; m public.adventure_media;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'player');
  SELECT * INTO m FROM public.adventure_media WHERE run_id=r.id AND id=p_id FOR UPDATE;
  IF NOT FOUND OR p_remove IS NULL OR p_remove<>(p_caption IS NULL) THEN RAISE EXCEPTION 'Invalid edit'; END IF;
  IF (p_remove AND m.status='retired') OR (NOT p_remove AND m.status='current' AND m.caption=p_caption) THEN
    RETURN jsonb_build_object('version',r.version);
  END IF;
  IF p_version IS DISTINCT FROM m.edit_version OR m.status='retired' OR (m.status='pending' AND NOT p_remove)
    THEN
      RAISE SQLSTATE 'PGRST' USING
        MESSAGE='{"code":"40001","message":"Stale edit","details":"Refresh the current adventure before retrying.","hint":"Review the latest version."}',
        DETAIL='{"status":409,"headers":{}}';
    END IF;
  UPDATE public.adventure_media SET caption=coalesce(p_caption,''),edit_version=edit_version+1,
    status=CASE WHEN p_remove THEN 'retired' ELSE status END WHERE id=m.id;
  r:=public.adventure_save(r);
  RETURN jsonb_build_object('version',r.version);
END $$;
