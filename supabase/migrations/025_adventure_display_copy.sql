-- Return optional navigation copy only through the existing authorized chapter projections.
-- Keep old revisions and all progress, disclosure checks and grants unchanged.

CREATE OR REPLACE FUNCTION public.adventure_status(p_run uuid,p_mode text,p_chapter text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; content jsonb; chapters jsonb:='{}'; k text; cfg jsonb; ch jsonb; item jsonb;
  organizer boolean; player boolean; detail boolean; result jsonb; derived jsonb; questions jsonb;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'read');
  SELECT auth.uid()=organizer_id INTO organizer FROM public.adventure_events WHERE id=r.event_id;
  player:=NOT organizer OR r.mode='preview';
  IF NOT public.adventure_released(r) THEN RETURN jsonb_build_object('available',false); END IF;
  derived:=public.adventure_grants(r);
  IF derived<>r.state THEN r.state:=derived; r:=public.adventure_save(r); END IF;
  content:=public.adventure_content(r);
  result:=jsonb_build_object('available',true,'run',r.id,'event',r.event_id,'mode',r.mode,'revision',r.revision,
    'version',r.version,'now',coalesce(r.preview_at,public.adventure_now()),'organizer',organizer,
    'nextBoundary',CASE WHEN content->'chapters' ? 'dinner' AND r.state#>'{dinner,video}' IS NULL
      THEN '2026-12-21 03:15:00+00'::timestamptz END,
    'beganAt',r.began_at,'gpsBypass',r.gps_bypass,'dateBypass',r.date_bypass,
    'scrapbook',r.state#>'{dinner,openedAt}' IS NOT NULL);
  IF player THEN result:=result||jsonb_build_object('intro',content->>'intro'); END IF;
  IF r.began_at IS NULL AND player THEN RETURN result; END IF;
  IF p_chapter IS NOT NULL AND NOT (content->'chapters' ? p_chapter) THEN RAISE EXCEPTION 'Unknown chapter'; END IF;
  FOR k,cfg IN SELECT * FROM jsonb_each(content->'chapters') LOOP
    ch:=coalesce(r.state->k,'{}');
    detail:=player AND r.began_at IS NOT NULL AND k=p_chapter;
    item:=jsonb_build_object('order',cfg->'order','bonus',cfg->'bonus','pin',cfg->'location',
      'location',ch->'location','activity',coalesce(ch->>'activity','not_started'),'activityStamp',ch->'activityStamp',
      'video',ch->'video','openedAt',ch->'openedAt','completion',ch->'completion',
      'canDone',player AND public.adventure_done_allowed(k,ch) AND NOT ch ? 'completion',
      'canOpen',player AND ch ? 'video');
    IF jsonb_typeof(cfg->'pageTitle')='string' THEN
      item:=item||jsonb_build_object('pageTitle',cfg->>'pageTitle');
    END IF;
    IF player AND jsonb_typeof(cfg->'mapHint')='string' THEN
      item:=item||jsonb_build_object('mapHint',cfg->>'mapHint');
    END IF;
    IF detail THEN
      IF ch ? 'location' OR ch ? 'completion' OR ch ? 'video' THEN
        item:=item||jsonb_build_object('message',cfg->>'message','responses',coalesce(ch->'responses','{}'));
        IF k='white-rock' AND ch ? 'location' THEN
          SELECT jsonb_agg(CASE WHEN ch->'responses' ? (q->>'id') THEN q
            ELSE q-'correct'-'explanation' END ORDER BY n) INTO questions
            FROM jsonb_array_elements(cfg->'questions') WITH ORDINALITY AS t(q,n);
          item:=item||jsonb_build_object('questions',questions);
        ELSIF k='granville' THEN item:=item||jsonb_build_object('prompts',cfg->'prompts');
        ELSIF k='robson' AND ch ? 'location' THEN
          item:=item||jsonb_build_object('original',cfg->'original','originalDescription',cfg->'originalDescription');
        END IF;
        item:=item||jsonb_build_object('photos',coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id',m.id,'slot',m.slot,'status',m.status,'version',m.edit_version,'caption',m.caption,
          'request',m.request_id,'committedAt',m.committed_at) ORDER BY m.id)
          FROM public.adventure_media m WHERE m.run_id=r.id AND m.chapter=k
            AND (m.status='current' OR (m.status='pending' AND m.expires_at>now()))),'[]'));
      END IF;
      IF ch ? 'openedAt' THEN item:=item||jsonb_build_object('reveal',cfg->'video'); END IF;
    END IF;
    chapters:=jsonb_set(chapters,ARRAY[k],item);
  END LOOP;
  RETURN result||jsonb_build_object('chapters',chapters);
END $$;

CREATE OR REPLACE FUNCTION public.adventure_scrapbook(p_run uuid,p_mode text,p_chapter text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; cfg jsonb; k text; ch jsonb; item jsonb; chapters jsonb:='{}';
BEGIN
  IF p_mode IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  r:=public.adventure_lock(p_run,p_mode,'organizer');
  IF NOT public.adventure_released(r) THEN RETURN jsonb_build_object('available',false); END IF;

  -- Read persisted grants only. Viewing a page cannot open a reveal, grant
  -- progress, expose a pending upload or change the participant's version.
  IF r.began_at IS NOT NULL THEN
    FOR k,cfg IN SELECT * FROM jsonb_each(public.adventure_content(r)->'chapters') LOOP
      ch:=coalesce(r.state->k,'{}');
      item:=jsonb_build_object('order',cfg->'order','bonus',cfg->'bonus','pin',cfg->'location',
        'location',ch->'location','activity',coalesce(ch->>'activity','not_started'),
        'activityStamp',ch->'activityStamp','completion',ch->'completion',
        'video',ch->'video','openedAt',ch->'openedAt','canDone',false,
        'canOpen',ch ? 'video' AND ch ? 'openedAt');
      IF jsonb_typeof(cfg->'pageTitle')='string' THEN
        item:=item||jsonb_build_object('pageTitle',cfg->>'pageTitle');
      END IF;
      IF k=p_chapter AND ch ?| ARRAY['location','completion','video'] THEN
        item:=item||jsonb_build_object('message',cfg->>'message','responses',coalesce(ch->'responses','{}'),
          'photos',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'slot',m.slot,
             'status',m.status,'version',m.edit_version,'caption',m.caption,'committedAt',m.committed_at)
             ORDER BY m.slot) FROM public.adventure_media m WHERE m.run_id=r.id AND m.kind='photo'
               AND m.chapter=k AND m.status='current'),'[]'));
        IF k='white-rock' AND ch ? 'location' THEN
          item:=item||jsonb_build_object('questions',coalesce((
            SELECT jsonb_agg(q-'correct' ORDER BY n)
            FROM jsonb_array_elements(cfg->'questions') WITH ORDINALITY AS t(q,n)
            WHERE ch->'responses' ? (q->>'id')),'[]'));
        ELSIF k='granville' THEN
          item:=item||jsonb_build_object('prompts',cfg->'prompts');
        ELSIF k='robson' AND ch ? 'location' THEN
          item:=item||jsonb_build_object('original',cfg->'original','originalDescription',cfg->'originalDescription');
        END IF;
        IF ch ? 'video' AND ch ? 'openedAt' THEN
          item:=item||jsonb_build_object('reveal',cfg->'video');
        END IF;
      END IF;
      chapters:=jsonb_set(chapters,ARRAY[k],item);
    END LOOP;
  END IF;
  RETURN jsonb_build_object('available',true,'event',r.event_id,'run',r.id,'mode',r.mode,
    'revision',r.revision,'version',r.version,'organizer',true,'beganAt',r.began_at,
    'now',public.adventure_now(),'nextBoundary',NULL,'gpsBypass',r.gps_bypass,'dateBypass',r.date_bypass,
    'scrapbook',r.state#>'{dinner,openedAt}' IS NOT NULL,'chapters',chapters);
END $$;
