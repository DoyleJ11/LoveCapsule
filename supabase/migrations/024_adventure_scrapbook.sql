-- A separate read surface for the live organizer. Keep dashboard diagnostics,
-- participant writes, preview play and the existing player-only RPCs unchanged.
CREATE FUNCTION public.adventure_scrapbook(p_run uuid,p_mode text,p_chapter text DEFAULT NULL)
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

-- Authorize exactly the objects visible in the shared page. No upload mode.
CREATE FUNCTION public.adventure_scrapbook_asset(p_run uuid,p_mode text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; m public.adventure_media; cfg jsonb; ch jsonb;
BEGIN
  IF p_mode IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  r:=public.adventure_lock(p_run,p_mode,'organizer');
  IF r.began_at IS NULL OR NOT public.adventure_released(r) THEN
    RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';
  END IF;
  SELECT * INTO m FROM public.adventure_media WHERE id=p_id AND event_id=r.event_id
    AND revision=r.revision AND (run_id=r.id OR run_id IS NULL) AND status='current';
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;

  cfg:=public.adventure_content(r)->'chapters'->m.chapter;
  ch:=r.state->m.chapter;
  IF cfg IS NULL OR NOT coalesce(CASE m.kind
      WHEN 'photo' THEN m.run_id=r.id AND ch ?| ARRAY['location','completion','video']
      WHEN 'video' THEN ch ? 'video' AND ch ? 'openedAt' AND cfg#>>'{video,id}'=m.id::text
      WHEN 'original' THEN m.chapter='robson' AND ch ? 'location' AND cfg->>'original'=m.id::text
      ELSE false END,false)
  THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('path',m.object_key,'mime',m.mime,'bytes',m.bytes,'sha256',m.sha256);
END $$;

REVOKE ALL ON FUNCTION public.adventure_scrapbook, public.adventure_scrapbook_asset
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.adventure_scrapbook, public.adventure_scrapbook_asset TO authenticated;
