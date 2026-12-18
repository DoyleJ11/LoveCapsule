-- Keep the original's description behind the same gate as the private photograph.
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

-- Full revisions are pinned BEFORE provisioning. Only reserve and commit write,
-- and neither can create a run, publish an event or touch participant progress.
CREATE FUNCTION public.adventure_import(
  p_step text, p_target jsonb, p_mode text, p_revision integer, p_digest text,
  p_assets jsonb, p_content jsonb, p_allow_live boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  ev uuid:=(p_target->>'eventId')::uuid;
  rid uuid:=(p_target->>'runId')::uuid;
  pair uuid:=(p_target->>'coupleId')::uuid;
  v public.adventure_revisions;
  m public.adventure_media;
  asset record;
  spec jsonb;
  draft jsonb:=p_content;
  paths jsonb:='{}';
  present boolean;
  ready boolean;
BEGIN
  IF p_step IS NULL OR p_step NOT IN ('plan','reserve','commit')
    OR p_mode IS NULL OR p_mode NOT IN ('preview','live')
    OR (p_step<>'plan' AND p_mode='live' AND p_allow_live IS NOT TRUE)
    OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
    OR jsonb_typeof(p_assets) IS DISTINCT FROM 'object'
    OR jsonb_typeof(draft->'chapters') IS DISTINCT FROM 'object'
    OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='anniversary-media' AND public=false
      AND file_size_limit=31457280 AND allowed_mime_types=ARRAY['video/mp4','image/jpeg'])
    OR 2<>(SELECT count(*) FROM pg_policy WHERE
      ((polrelid='storage.objects'::regclass AND polname='adventure_private'
         AND pg_get_expr(polqual,polrelid)='(bucket_id <> ''anniversary-media''::text)')
       OR (polrelid='storage.buckets'::regclass AND polname='adventure_bucket_private'
         AND pg_get_expr(polqual,polrelid)='(id <> ''anniversary-media''::text)'))
      AND NOT polpermissive AND polcmd='*'
      AND pg_get_expr(polwithcheck,polrelid)=pg_get_expr(polqual,polrelid)
      AND polroles @> ARRAY['authenticated'::regrole::oid,'anon'::regrole::oid])
    OR NOT (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('storage.objects'::regclass,'storage.buckets'::regclass))
  THEN RAISE EXCEPTION 'Invalid private import'; END IF;

  IF p_step<>'plan' THEN
    PERFORM 1 FROM public.couples WHERE id=pair FOR UPDATE;
    PERFORM 1 FROM public.adventure_events WHERE id=ev FOR UPDATE;
    PERFORM 1 FROM public.adventure_runs WHERE id=rid FOR UPDATE;
  END IF;
  SELECT rev.* INTO v FROM public.adventure_revisions rev JOIN public.adventure_runs r USING(event_id,revision)
    JOIN public.adventure_events e ON e.id=r.event_id JOIN public.couples c ON c.id=e.couple_id
    WHERE e.id=ev AND r.id=rid AND r.revision=p_revision AND r.mode=p_mode AND r.retired_at IS NULL
      AND NOT e.disabled AND e.detached_at IS NULL AND e.organizer_enabled
      AND c.id=pair AND e.participant_id=(p_target->>'participantId')::uuid
      AND e.organizer_id=(p_target->>'organizerId')::uuid
      AND e.participant_id IN (c.partner_1_id,c.partner_2_id)
      AND e.organizer_id IN (c.partner_1_id,c.partner_2_id)
      AND (NOT rev.preview_only OR r.mode='preview')
      -- Filling an already published live run would itself release the draft.
      -- A preview may never populate a revision already pinned to live.
      AND (rev.content IS NOT NULL OR NOT EXISTS(
        SELECT 1 FROM public.adventure_runs l WHERE l.event_id=ev AND l.revision=p_revision
          AND l.mode='live' AND (p_mode='preview' OR e.published)));
  IF NOT FOUND OR (v.digest IS NOT NULL AND v.digest<>p_digest)
  THEN RAISE EXCEPTION 'Target or revision mismatch'; END IF;
  ready:=v.content IS NOT NULL;
  IF (SELECT count(*) FROM jsonb_object_keys(p_assets))<>6
    OR (SELECT count(*) FROM jsonb_object_keys(draft->'chapters'))<>6
    OR draft#>'{chapters,head-spa}' IS NULL
    OR draft#>>'{chapters,head-spa,video}' IS NOT NULL
  THEN RAISE EXCEPTION 'Incomplete revision'; END IF;

  IF p_step='reserve' AND v.digest IS NULL THEN
    UPDATE public.adventure_revisions SET digest=p_digest WHERE event_id=ev AND revision=p_revision;
  END IF;
  FOR asset IN
    SELECT slug, 'video' AS kind, 'video/mp4' AS mime, p_content#>>ARRAY['chapters',slug,'video','id'] AS slot
      FROM unnest(ARRAY['white-rock','granville','art-gallery','robson','dinner']) AS pins(slug)
    UNION ALL SELECT 'robson','original','image/jpeg',p_content#>>'{chapters,robson,original}'
  LOOP
    spec:=p_assets->asset.slot;
    IF asset.slot IS NULL OR asset.slot !~ '^[a-z0-9_-]{1,40}$' OR paths ? asset.slot
      OR (spec->>'mime') IS DISTINCT FROM asset.mime
      OR coalesce(spec->>'sha256','') !~ '^[a-f0-9]{64}$'
      OR NOT coalesce((spec->>'bytes')::integer BETWEEN 1 AND
        CASE WHEN asset.kind='original' THEN 10485760 ELSE 31457280 END,false)
    THEN RAISE EXCEPTION 'Invalid asset mapping'; END IF;

    SELECT * INTO m FROM public.adventure_media WHERE event_id=ev AND revision=p_revision
      AND run_id IS NULL AND slot=asset.slot;
    IF FOUND THEN
      IF (m.chapter,m.kind,m.mime,m.bytes,m.sha256,m.status) IS DISTINCT FROM
        (asset.slug,asset.kind,asset.mime,(spec->>'bytes')::integer,spec->>'sha256',
         CASE WHEN ready THEN 'current' ELSE 'pending' END)
      THEN RAISE EXCEPTION 'Immutable asset'; END IF;
    ELSIF p_step='reserve' AND NOT ready THEN
      INSERT INTO public.adventure_media(event_id,revision,chapter,slot,kind,mime,bytes,sha256)
        VALUES(ev,p_revision,asset.slug,asset.slot,asset.kind,asset.mime,(spec->>'bytes')::integer,spec->>'sha256')
        RETURNING * INTO m;
    ELSIF p_step='commit' OR ready OR v.digest IS NOT NULL THEN
      RAISE EXCEPTION 'Incomplete reservation';
    END IF;
    present:=m.id IS NOT NULL AND public.adventure_object_exists(m);
    IF NOT present AND (ready OR p_step='commit' OR EXISTS(
      SELECT 1 FROM storage.objects WHERE bucket_id='anniversary-media' AND name=m.object_key))
    THEN RAISE EXCEPTION 'Missing or inconsistent private object'; END IF;
    paths:=paths||jsonb_build_object(asset.slot,jsonb_build_object(
      'id',m.id,'path',m.object_key,'uploaded',present));
    IF m.id IS NOT NULL THEN
      draft:=jsonb_set(draft, CASE WHEN asset.kind='original'
        THEN ARRAY['chapters',asset.slug,'original']
        ELSE ARRAY['chapters',asset.slug,'video','id'] END, to_jsonb(m.id));
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM public.adventure_media WHERE event_id=ev AND revision=p_revision
      AND run_id IS NULL AND NOT paths ? slot)
    OR (ready AND v.content IS DISTINCT FROM draft)
  THEN RAISE EXCEPTION 'Immutable content'; END IF;
  IF p_step='commit' AND NOT ready THEN
    UPDATE public.adventure_media SET status='current',committed_at=now()
      WHERE event_id=ev AND revision=p_revision AND run_id IS NULL;
    -- The existing validation trigger checks all chapter references, questions,
    -- prompts and coordinates. Failure rolls back all six status changes.
    UPDATE public.adventure_revisions SET content=draft WHERE event_id=ev AND revision=p_revision;
    ready:=true;
  END IF;
  RETURN jsonb_build_object('ready',ready,'assets',paths);
END $$;
REVOKE ALL ON FUNCTION public.adventure_import FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.adventure_import TO service_role;
