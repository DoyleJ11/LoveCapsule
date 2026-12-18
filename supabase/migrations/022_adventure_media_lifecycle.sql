-- Revocation is immediate. Let a bounded in-flight PUT and a five-minute
-- playback grant drain before removing the immutable object via Storage.
CREATE OR REPLACE FUNCTION public.adventure_queue(p_path text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE job uuid;
BEGIN
  IF p_path IS NULL OR p_path !~ '^a/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  THEN RAISE EXCEPTION 'Invalid private object'; END IF;
  INSERT INTO public.maintenance_jobs(kind,dedupe_key,payload,next_at)
    VALUES('cleanup','anniversary-media:'||p_path,
      jsonb_build_object('bucket','anniversary-media','path',p_path),now()+interval '10 minutes')
    ON CONFLICT(dedupe_key) DO UPDATE SET
      state=CASE WHEN maintenance_jobs.state='done' THEN 'pending' ELSE maintenance_jobs.state END,
      attempts=CASE WHEN maintenance_jobs.state='done' THEN 0 ELSE maintenance_jobs.attempts END,
      next_at=CASE WHEN maintenance_jobs.state='done' THEN excluded.next_at ELSE maintenance_jobs.next_at END,
      updated_at=now() RETURNING id INTO job;
  RETURN job;
END $$;

-- Reservations remain resumable. Never collect authored drafts, objects
-- outside the managed namespace or memories retained after unpairing.
CREATE OR REPLACE FUNCTION public.adventure_sweep() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.adventure_media SET status='retired'
    WHERE kind='photo' AND status='pending' AND expires_at<=now();
  PERFORM public.adventure_queue(s.name) FROM storage.objects s
    WHERE s.bucket_id='anniversary-media' AND s.created_at<now()-interval '24 hours'
      AND s.name ~ '^a/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      AND NOT public.adventure_referenced(s.name)
      AND NOT EXISTS (SELECT 1 FROM public.maintenance_jobs j
        WHERE j.dedupe_key='anniversary-media:'||s.name AND j.state<>'done')
    ORDER BY s.created_at,s.name LIMIT 50;
END $$;

-- The Storage API can return an empty removal receipt on a retry. Require
-- independent catalog confirmation as well as an ordinary private read miss.
CREATE FUNCTION public.adventure_object_absent(p_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p_path ~ '^a/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND NOT public.adventure_referenced(p_path)
    AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='anniversary-media' AND name=p_path)
$$;
REVOKE ALL ON FUNCTION public.adventure_object_absent(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.adventure_object_absent(text) TO service_role;
