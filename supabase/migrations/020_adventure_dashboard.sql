-- The player projection deliberately omits organizer diagnostics. Recheck
-- membership and mode under the same locks before exposing even a summary.
CREATE FUNCTION public.adventure_dashboard(p_run uuid, p_mode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  r public.adventure_runs;
  released boolean;
  chapters jsonb;
  recent jsonb;
  participant text;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'organizer');
  released:=public.adventure_released(r);
  IF released THEN
    -- Apply the same deadline and activity grants as a participant refresh.
    PERFORM public.adventure_status(p_run,p_mode);
    SELECT * INTO r FROM public.adventure_runs WHERE id=p_run;
  END IF;
  SELECT p.display_name INTO participant FROM public.adventure_events e
    JOIN public.profiles p ON p.id=e.participant_id WHERE e.id=r.event_id;

  SELECT jsonb_object_agg(k, jsonb_build_object(
    'order',cfg->'order',
    'location',ch ? 'location','activity',coalesce(ch->>'activity','not_started'),
    'video',ch ? 'video','completion',ch ? 'completion',
    'opened',ch ? 'openedAt',
    'mediaReady',CASE WHEN k<>'head-spa' THEN EXISTS (
        SELECT FROM public.adventure_media m
        WHERE m.event_id=r.event_id AND m.revision=r.revision AND m.run_id IS NULL
          AND m.id::text=cfg#>>'{video,id}' AND m.chapter=k AND m.kind='video'
          AND m.status='current' AND public.adventure_object_exists(m)) END,
    'pending',(SELECT count(*) FROM public.adventure_media m WHERE m.run_id=r.id
      AND m.chapter=k AND m.kind='photo' AND m.status='pending' AND m.expires_at>now())
  )) INTO chapters
  FROM jsonb_each(public.adventure_content(r)->'chapters') AS content(k,cfg)
  CROSS JOIN LATERAL (SELECT coalesce(r.state->k,'{}'::jsonb) AS ch) AS progress;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'action',a.action,'chapter',a.chapter,'at',a.applied_at,'version',a.new_version,
    'changes',a.changes) ORDER BY a.applied_at DESC,a.new_version DESC),'[]') INTO recent
  FROM (SELECT action,chapter,applied_at,new_version,changes
    FROM public.adventure_overrides WHERE run_id=r.id
    ORDER BY applied_at DESC,new_version DESC LIMIT 5) a;

  RETURN jsonb_build_object('run',r.id,'mode',r.mode,'event',r.event_id,'organizer',true,
    'participant',participant,'version',r.version,'revision',r.revision,
    'available',released,'beganAt',r.began_at,'gpsBypass',r.gps_bypass,'dateBypass',r.date_bypass,
    'now',coalesce(r.preview_at,public.adventure_now()),
    'nextBoundary',CASE WHEN r.preview_at IS NOT NULL THEN NULL
      WHEN NOT released THEN '2026-12-20 07:00:00+00'::timestamptz
      WHEN chapters#>>'{dinner,video}'='false' THEN '2026-12-21 03:15:00+00'::timestamptz END,
    'chapters',chapters,'recent',recent);
END $$;
REVOKE ALL ON FUNCTION public.adventure_dashboard(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.adventure_dashboard(uuid,text) TO authenticated;
