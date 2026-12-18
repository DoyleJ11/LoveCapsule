-- Dedicated private boundary. No authenticated Storage policy, even for upload.
-- Only the authenticated Edge function writes a verified JPEG or signs an object.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('anniversary-media','anniversary-media',false,31457280,ARRAY['video/mp4','image/jpeg']);

-- Historical couple_id intentionally survives an unpair. Only account deletion
-- cascades. A revoked pairing can never be reactivated by recreating a couple.
CREATE TABLE public.adventure_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  couple_id uuid NOT NULL,
  participant_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organizer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organizer_enabled boolean NOT NULL DEFAULT true,
  published boolean NOT NULL DEFAULT false,
  disabled boolean NOT NULL DEFAULT false,
  detached_at timestamptz,
  CHECK (participant_id <> organizer_id)
);
CREATE UNIQUE INDEX adventure_current_pair ON public.adventure_events(couple_id) WHERE detached_at IS NULL;
CREATE INDEX adventure_by_participant ON public.adventure_events(participant_id);
CREATE INDEX adventure_by_organizer ON public.adventure_events(organizer_id);

-- A reservation precedes upload. Content is filled exactly once.
CREATE TABLE public.adventure_revisions (
  event_id uuid REFERENCES public.adventure_events ON DELETE CASCADE,
  revision integer CHECK(revision>0),
  preview_only boolean NOT NULL,
  digest text CHECK(digest ~ '^[0-9a-f]{64}$'),
  content jsonb,
  PRIMARY KEY(event_id,revision),
  CHECK(content IS NULL OR (digest IS NOT NULL AND jsonb_typeof(content)='object'))
);
CREATE TABLE public.adventure_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  revision integer NOT NULL,
  mode text NOT NULL CHECK(mode IN ('preview','live')),
  preview_at timestamptz,
  retired_at timestamptz,
  began_at timestamptz,
  date_bypass boolean NOT NULL DEFAULT false,
  gps_bypass boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 0,
  state jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(state)='object'),
  FOREIGN KEY(event_id,revision) REFERENCES public.adventure_revisions ON DELETE CASCADE,
  UNIQUE(id,event_id,revision),
  CHECK(mode='preview' OR (preview_at IS NULL AND retired_at IS NULL))
);
CREATE UNIQUE INDEX adventure_live ON public.adventure_runs(event_id) WHERE mode='live';
CREATE INDEX adventure_by_revision ON public.adventure_runs(event_id,revision);
CREATE TABLE public.adventure_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  revision integer NOT NULL,
  run_id uuid,
  chapter text NOT NULL,
  slot text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('video','original','photo')),
  mime text NOT NULL CHECK(mime IN ('video/mp4','image/jpeg')),
  bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 31457280),
  sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  object_key text UNIQUE NOT NULL DEFAULT 'a/'||gen_random_uuid()::text,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','current','retired')),
  request_id uuid,
  replaces uuid,
  base_version bigint,
  edit_version bigint NOT NULL DEFAULT 0,
  caption text NOT NULL DEFAULT '' CHECK(length(caption)<=500),
  expires_at timestamptz,
  committed_at timestamptz,
  FOREIGN KEY(event_id,revision) REFERENCES public.adventure_revisions ON DELETE CASCADE,
  FOREIGN KEY(run_id,event_id,revision) REFERENCES public.adventure_runs(id,event_id,revision) ON DELETE CASCADE,
  UNIQUE(run_id,request_id),
  CHECK(object_key ~ '^a/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
  CHECK((kind='video')=(mime='video/mp4') AND (mime='video/mp4' OR bytes<=10485760)),
  CHECK((kind='photo' AND run_id IS NOT NULL AND request_id IS NOT NULL AND expires_at IS NOT NULL)
     OR (kind<>'photo' AND run_id IS NULL AND request_id IS NULL AND expires_at IS NULL))
);
CREATE UNIQUE INDEX adventure_asset ON public.adventure_media(event_id,revision,slot) WHERE run_id IS NULL;
CREATE UNIQUE INDEX adventure_current_photo ON public.adventure_media(run_id,chapter,slot) WHERE status='current';
CREATE INDEX adventure_media_revision ON public.adventure_media(event_id,revision);
CREATE TABLE public.adventure_overrides (
  run_id uuid REFERENCES public.adventure_runs ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  request_id uuid,
  action text NOT NULL,
  chapter text,
  reason text NOT NULL CHECK(reason IN ('recovery','rehearsal','schedule','accessibility')),
  digest text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  old_version bigint NOT NULL,
  new_version bigint NOT NULL,
  changes jsonb NOT NULL,
  PRIMARY KEY(run_id,actor_id,request_id)
);

ALTER TABLE public.adventure_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adventure_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adventure_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adventure_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adventure_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.adventure_events,public.adventure_revisions,public.adventure_runs,
  public.adventure_media,public.adventure_overrides FROM PUBLIC,anon,authenticated;

-- Roles derive from the event, never from mutable app metadata. A run cannot
-- point live players at an unfinished preview even by operator mistake.
CREATE FUNCTION public.adventure_check_run() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.mode='live' AND EXISTS(SELECT 1 FROM public.adventure_revisions
    WHERE event_id=NEW.event_id AND revision=NEW.revision AND preview_only) THEN
    RAISE EXCEPTION 'Preview only';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_run BEFORE INSERT ON public.adventure_runs FOR EACH ROW EXECUTE FUNCTION public.adventure_check_run();

CREATE FUNCTION public.adventure_pin() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='adventure_events' THEN
    IF (OLD.id,OLD.couple_id,OLD.participant_id,OLD.organizer_id) IS DISTINCT FROM
       (NEW.id,NEW.couple_id,NEW.participant_id,NEW.organizer_id)
       OR (OLD.detached_at IS NOT NULL AND NEW.detached_at IS DISTINCT FROM OLD.detached_at)
    THEN RAISE EXCEPTION 'Immutable event identity'; END IF;
  ELSIF TG_TABLE_NAME='adventure_runs' THEN
    IF (OLD.id,OLD.event_id,OLD.revision,OLD.mode) IS DISTINCT FROM
       (NEW.id,NEW.event_id,NEW.revision,NEW.mode)
       OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at)
    THEN RAISE EXCEPTION 'Immutable run identity'; END IF;
  ELSIF (OLD.event_id,OLD.revision,OLD.preview_only) IS DISTINCT FROM
        (NEW.event_id,NEW.revision,NEW.preview_only)
        OR (OLD.digest IS NOT NULL AND NEW.digest IS DISTINCT FROM OLD.digest)
        OR (OLD.content IS NOT NULL AND NEW.content IS DISTINCT FROM OLD.content)
  THEN RAISE EXCEPTION 'Immutable revision'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pin_event BEFORE UPDATE ON public.adventure_events FOR EACH ROW EXECUTE FUNCTION public.adventure_pin();
CREATE TRIGGER pin_run BEFORE UPDATE ON public.adventure_runs FOR EACH ROW EXECUTE FUNCTION public.adventure_pin();
CREATE TRIGGER pin_content BEFORE UPDATE ON public.adventure_revisions FOR EACH ROW EXECUTE FUNCTION public.adventure_pin();

CREATE FUNCTION public.adventure_detach() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' OR (OLD.id,OLD.partner_1_id,OLD.partner_2_id) IS DISTINCT FROM (NEW.id,NEW.partner_1_id,NEW.partner_2_id) THEN
    UPDATE public.adventure_events SET detached_at=now() WHERE couple_id=OLD.id AND detached_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER adventure_detach AFTER DELETE OR UPDATE OF id,partner_1_id,partner_2_id ON public.couples
FOR EACH ROW EXECUTE FUNCTION public.adventure_detach();

-- Queue using a separate namespace. Never remove objects via SQL.
CREATE FUNCTION public.adventure_queue(p_path text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE job uuid;
BEGIN
  INSERT INTO public.maintenance_jobs(kind,dedupe_key,payload)
    VALUES('cleanup','anniversary-media:'||p_path,jsonb_build_object('bucket','anniversary-media','path',p_path))
    ON CONFLICT(dedupe_key) DO UPDATE SET
      state=CASE WHEN maintenance_jobs.state='done' THEN 'pending' ELSE maintenance_jobs.state END,
      attempts=CASE WHEN maintenance_jobs.state='done' THEN 0 ELSE maintenance_jobs.attempts END,
      next_at=now(),updated_at=now() RETURNING id INTO job;
  RETURN job;
END $$;
CREATE FUNCTION public.adventure_retire() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' OR (NEW.status='retired' AND OLD.status<>'retired') THEN
    PERFORM public.adventure_queue(OLD.object_key);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER adventure_retire AFTER DELETE OR UPDATE OF status ON public.adventure_media
FOR EACH ROW EXECUTE FUNCTION public.adventure_retire();

CREATE FUNCTION public.adventure_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ev uuid; path text;
BEGIN
  FOR ev IN SELECT id FROM public.adventure_events WHERE NEW.actor_id IN (organizer_id,participant_id) ORDER BY id FOR UPDATE LOOP
    FOR path IN SELECT object_key FROM public.adventure_media WHERE event_id=ev ORDER BY object_key FOR UPDATE LOOP
      INSERT INTO public.deletion_job_links VALUES(NEW.id,public.adventure_queue(path)) ON CONFLICT DO NOTHING;
    END LOOP;
    DELETE FROM public.adventure_events WHERE id=ev;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER adventure_account AFTER INSERT ON public.deletion_requests FOR EACH ROW
WHEN (NEW.kind='account') EXECUTE FUNCTION public.adventure_account();

CREATE FUNCTION public.adventure_referenced(p_path text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT 1 FROM public.adventure_media WHERE object_key=p_path AND status<>'retired')
$$;
CREATE FUNCTION public.adventure_sweep() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.adventure_media SET status='retired'
    WHERE kind='photo' AND status='pending' AND expires_at<=now();
  PERFORM public.adventure_queue(s.name) FROM storage.objects s
    WHERE s.bucket_id='anniversary-media' AND s.created_at<now()-interval '24 hours'
      AND NOT public.adventure_referenced(s.name)
      AND NOT EXISTS (SELECT 1 FROM public.maintenance_jobs j
        WHERE j.dedupe_key='anniversary-media:'||s.name AND j.state<>'done')
    LIMIT 50;
END $$;

-- A single trusted instant per transaction. Tests replace this body only in the
-- disposable cluster. A configured rehearsal clock can never be set on live.
CREATE FUNCTION public.adventure_now() RETURNS timestamptz LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT now() $$;
CREATE FUNCTION public.adventure_released(p_run public.adventure_runs) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT p_run.date_bypass OR coalesce(p_run.preview_at,public.adventure_now()) >= '2026-12-20 07:00:00+00'
$$;

CREATE FUNCTION public.adventure_lock(p_run uuid,p_mode text,p_access text)
RETURNS public.adventure_runs LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; e public.adventure_events; member uuid:=auth.uid(); pair uuid;
BEGIN
  SELECT ev.couple_id INTO pair FROM public.adventure_runs a JOIN public.adventure_events ev ON ev.id=a.event_id
    WHERE a.id=p_run AND a.mode=p_mode AND (a.retired_at IS NULL OR p_access='reset') AND ev.detached_at IS NULL
      AND (member=ev.participant_id OR (member=ev.organizer_id AND ev.organizer_enabled));
  IF pair IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.couples WHERE id=pair FOR UPDATE;
  PERFORM public.assert_couple_member(pair);
  SELECT ev.* INTO e FROM public.adventure_events ev JOIN public.couples c ON c.id=ev.couple_id
    JOIN public.adventure_runs a ON a.event_id=ev.id
    WHERE a.id=p_run AND c.id=pair AND ev.detached_at IS NULL AND NOT ev.disabled
      AND ev.participant_id IN (c.partner_1_id,c.partner_2_id) AND ev.organizer_id IN (c.partner_1_id,c.partner_2_id)
      AND (ev.published OR a.mode='preview') FOR UPDATE OF ev;
  IF NOT FOUND OR NOT ((member=e.organizer_id AND e.organizer_enabled
       AND (p_access<>'player' OR p_mode='preview'))
    OR (member=e.participant_id AND p_mode='live' AND p_access NOT IN ('organizer','reset'))) THEN
    RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';
  END IF;
  SELECT a.* INTO r FROM public.adventure_runs a JOIN public.adventure_revisions v USING(event_id,revision)
    WHERE a.id=p_run AND a.mode=p_mode AND a.event_id=e.id AND (a.retired_at IS NULL OR p_access='reset')
      AND v.content IS NOT NULL AND (NOT v.preview_only OR a.mode='preview') FOR UPDATE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  IF p_access IN ('player','media') AND NOT public.adventure_released(r) THEN
    RAISE EXCEPTION 'Locked' USING ERRCODE='42501';
  END IF;
  RETURN r;
END $$;

CREATE FUNCTION public.adventure_content(p_run public.adventure_runs) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT content FROM public.adventure_revisions WHERE event_id=p_run.event_id AND revision=p_run.revision
$$;
CREATE FUNCTION public.adventure_stamp(p_source text) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('source',p_source,'at',public.adventure_now())
$$;
CREATE FUNCTION public.adventure_done_allowed(p_chapter text,p_state jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_chapter='dinner' THEN p_state ? 'video'
    ELSE p_state ? 'location' AND coalesce(p_state->>'activity' IN ('completed','skipped'),false) END
$$;

-- Derive grants after legitimate transitions and on reads (including the timer).
-- Never rewrite previously granted sources, open a clip or mark a visit complete.
CREATE FUNCTION public.adventure_grants(p_run public.adventure_runs) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE s jsonb:=p_run.state; k text; ch jsonb; cause text;
BEGIN
  IF NOT public.adventure_released(p_run) THEN RETURN s; END IF;
  FOR k IN SELECT jsonb_object_keys(public.adventure_content(p_run)->'chapters') LOOP
    ch:=coalesce(s->k,'{}'); cause:=NULL;
    IF k='head-spa' OR ch ? 'video' THEN CONTINUE; END IF;
    IF k='dinner' THEN
      IF ch ? 'location' THEN cause:='arrival';
      ELSIF coalesce(p_run.preview_at,public.adventure_now())>='2026-12-21 03:15:00+00' THEN cause:='time'; END IF;
    ELSIF public.adventure_done_allowed(k,ch) THEN cause:='activity'; END IF;
    IF cause IS NOT NULL THEN
      s:=jsonb_set(s,ARRAY[k],ch||jsonb_build_object('video',public.adventure_stamp(cause)));
    END IF;
  END LOOP;
  RETURN s;
END $$;

CREATE FUNCTION public.adventure_save(p_run public.adventure_runs) RETURNS public.adventure_runs
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE saved public.adventure_runs;
BEGIN
  UPDATE public.adventure_runs SET state=p_run.state,began_at=p_run.began_at,date_bypass=p_run.date_bypass,
    gps_bypass=p_run.gps_bypass,version=version+1
    WHERE id=p_run.id AND version=p_run.version AND retired_at IS NULL RETURNING * INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale run' USING ERRCODE='40001'; END IF;
  RETURN saved;
END $$;

-- Discover by current identity. No event, sender or run identifiers for a
-- participant before release. Organizer can discover a published locked run.
CREATE FUNCTION public.adventure_list() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('run',r.id,'mode',r.mode,'organizer',auth.uid()=e.organizer_id)
    ORDER BY r.id),'[]')
  FROM public.adventure_runs r JOIN public.adventure_revisions v USING(event_id,revision)
    JOIN public.adventure_events e ON r.event_id=e.id JOIN public.couples c ON c.id=e.couple_id
  WHERE e.detached_at IS NULL AND NOT e.disabled AND r.retired_at IS NULL AND v.content IS NOT NULL
    AND e.participant_id IN (c.partner_1_id,c.partner_2_id) AND e.organizer_id IN (c.partner_1_id,c.partner_2_id)
    AND (r.mode='preview' OR (e.published AND NOT v.preview_only))
    AND ((auth.uid()=e.organizer_id AND e.organizer_enabled)
      OR (auth.uid()=e.participant_id AND r.mode='live' AND public.adventure_released(r)))
$$;

CREATE FUNCTION public.adventure_status(p_run uuid,p_mode text,p_chapter text DEFAULT NULL)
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
        ELSIF k='robson' AND ch ? 'location' THEN item:=item||jsonb_build_object('original',cfg->'original'); END IF;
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

-- One selected chapter, never a nearest-pin search. No coordinates are stored.
CREATE FUNCTION public.adventure_arrived(p_pin jsonb,p_sample jsonb) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE lat float8:=(p_sample->>'lat')::float8; lng float8:=(p_sample->>'lng')::float8;
  accuracy float8:=(p_sample->>'accuracy')::float8; radius float8:=(p_pin->>'radiusM')::float8;
  dest float8:=(p_pin->>'lat')::float8; delta float8:=(p_pin->>'lng')::float8-lng;
  age interval:=public.adventure_now()-(p_sample->>'capturedAt')::timestamptz;
BEGIN
  RETURN lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180 AND accuracy BETWEEN 0 AND least(100,radius)
    AND age BETWEEN interval '0' AND interval '120 seconds'
    AND 12742000*asin(sqrt(sin(radians(dest-lat)/2)^2+
      cos(radians(lat))*cos(radians(dest))*sin(radians(delta)/2)^2))<=radius;
END $$;

CREATE FUNCTION public.adventure_visit(p_run uuid,p_mode text,p_action text,p_chapter text DEFAULT NULL,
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
        IF responses ? p_key AND responses->>p_key<>p_value THEN RAISE EXCEPTION 'Answer conflict' USING ERRCODE='40001'; END IF;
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

-- The receipt contains only changes to these axes. Never copy answers, GPS,
-- private content, caption text or free-form reasons to diagnostics.
CREATE FUNCTION public.adventure_override(p_run uuid,p_mode text,p_request uuid,p_action text,p_reason text,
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
    IF receipt.digest<>input_hash THEN RAISE EXCEPTION 'Conflicting retry' USING ERRCODE='40001'; END IF;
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

-- Only the participant (or the organizer playing a rehearsal) may stage a photo.
-- Never reuse a retired key. Compare the prior slot AND its caption version.
CREATE FUNCTION public.adventure_prepare_photo(p_run uuid,p_mode text,p_request uuid,p_chapter text,p_slot text,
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
    THEN RAISE EXCEPTION 'Conflicting retry' USING ERRCODE='40001'; END IF;
  ELSE
    SELECT * INTO prior FROM public.adventure_media WHERE run_id=p_run AND chapter=p_chapter AND slot=p_slot AND status='current';
    IF (prior.id,prior.edit_version) IS DISTINCT FROM (p_replaces,p_base_version)
    THEN RAISE EXCEPTION 'Stale photo' USING ERRCODE='40001'; END IF;
    INSERT INTO public.adventure_media(event_id,revision,run_id,chapter,slot,kind,mime,bytes,sha256,
      request_id,replaces,base_version,expires_at)
      VALUES(r.event_id,r.revision,r.id,p_chapter,p_slot,'photo','image/jpeg',p_bytes,p_sha256,
        p_request,p_replaces,p_base_version,now()+interval '24 hours') RETURNING * INTO m;
    r:=public.adventure_save(r);
  END IF;
  RETURN jsonb_build_object('id',m.id,'status',CASE WHEN m.status='pending' AND m.expires_at<=now() THEN 'expired'
    ELSE m.status END,'version',r.version,'expiresAt',m.expires_at);
END $$;

-- Returns a random key, never a bearer URL. Storage denies direct client I/O.
CREATE FUNCTION public.adventure_asset(p_run uuid,p_mode text,p_id uuid,p_upload boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.adventure_runs; m public.adventure_media; cfg jsonb; ch jsonb;
BEGIN
  r:=public.adventure_lock(p_run,p_mode,'player');
  SELECT * INTO m FROM public.adventure_media WHERE id=p_id AND event_id=r.event_id AND revision=r.revision
    AND (run_id=r.id OR run_id IS NULL);
  cfg:=public.adventure_content(r)->'chapters'->m.chapter;
  ch:=r.state->m.chapter;
  IF r.began_at IS NULL OR NOT coalesce(CASE WHEN p_upload THEN
      m.run_id=r.id AND m.kind='photo' AND m.status='pending' AND m.expires_at>now()
    ELSE m.status='current' AND CASE m.kind
      WHEN 'photo' THEN m.run_id=r.id
      WHEN 'video' THEN ch ? 'openedAt' AND ch ? 'video' AND cfg#>>'{video,id}'=m.id::text
      WHEN 'original' THEN ch ? 'location' AND cfg->>'original'=m.id::text END END,false)
  THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('path',m.object_key,'mime',m.mime,'bytes',m.bytes,'sha256',m.sha256);
END $$;

CREATE FUNCTION public.adventure_object_exists(p_media public.adventure_media) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='anniversary-media' AND name=p_media.object_key
    AND metadata->>'mimetype'=p_media.mime AND metadata->>'size'=p_media.bytes::text)
$$;

CREATE FUNCTION public.adventure_commit_photo(p_run uuid,p_mode text,p_id uuid)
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
    THEN RAISE EXCEPTION 'Stale photo' USING ERRCODE='40001'; END IF;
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

CREATE FUNCTION public.adventure_edit_photo(p_run uuid,p_mode text,p_id uuid,p_version bigint,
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
    THEN RAISE EXCEPTION 'Stale edit' USING ERRCODE='40001'; END IF;
  UPDATE public.adventure_media SET caption=coalesce(p_caption,''),edit_version=edit_version+1,
    status=CASE WHEN p_remove THEN 'retired' ELSE status END WHERE id=m.id;
  r:=public.adventure_save(r);
  RETURN jsonb_build_object('version',r.version);
END $$;

-- Fail closed even if someone later adds a permissive diary policy.
CREATE POLICY adventure_bucket_private ON storage.buckets AS RESTRICTIVE FOR ALL TO anon,authenticated
  USING(id<>'anniversary-media') WITH CHECK(id<>'anniversary-media');
CREATE POLICY adventure_private ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
  USING(bucket_id<>'anniversary-media') WITH CHECK(bucket_id<>'anniversary-media');

-- Keep even operator mistakes from creating a partial live run, duplicate IDs,
-- unanswerable quizzes, invalid locations or pointers into another revision.
CREATE FUNCTION public.adventure_validate() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE chapters jsonb:=NEW.content->'chapters'; cfg jsonb; k text; pin jsonb; q jsonb; idx int:=0; m record;
  slugs text[]:=ARRAY['white-rock','head-spa','granville','art-gallery','robson','dinner'];
BEGIN
  IF NEW.content IS NULL THEN RETURN NEW; END IF;
  IF NEW.preview_only AND chapters-'white-rock'='{}'::jsonb THEN slugs:=ARRAY['white-rock']; END IF;
  IF coalesce(length(btrim(NEW.content->>'intro')),0)=0 OR chapters IS NULL OR chapters-slugs<>'{}'::jsonb
    THEN RAISE EXCEPTION 'Invalid content'; END IF;
  FOREACH k IN ARRAY slugs LOOP
    idx:=idx+1; cfg:=chapters->k; pin:=cfg->'location';
    IF NOT coalesce(length(btrim(cfg->>'message'))>0 AND cfg->'order'=to_jsonb(idx)
      AND cfg->'bonus'=to_jsonb(k='head-spa') AND jsonb_typeof(pin->'lat')='number'
      AND jsonb_typeof(pin->'lng')='number' AND jsonb_typeof(pin->'radiusM')='number'
      AND (pin->>'lat')::numeric BETWEEN -90 AND 90 AND (pin->>'lng')::numeric BETWEEN -180 AND 180
      AND (pin->>'radiusM')::numeric BETWEEN 1 AND 2000 AND pin-ARRAY['lat','lng','radiusM']='{}'::jsonb,false)
    THEN RAISE EXCEPTION 'Invalid chapter'; END IF;
    IF k='white-rock' THEN
      IF NOT coalesce(jsonb_array_length(cfg->'questions') BETWEEN 3 AND 5 AND
        (SELECT count(DISTINCT x->>'id')=count(*) FROM jsonb_array_elements(cfg->'questions') x),false)
      THEN RAISE EXCEPTION 'Invalid quiz'; END IF;
      FOR q IN SELECT * FROM jsonb_array_elements(cfg->'questions') LOOP
        IF NOT coalesce(q->>'id' ~ '^[a-z0-9_-]{1,40}$' AND length(btrim(q->>'text'))>0 AND
          length(btrim(q->>'explanation'))>0 AND jsonb_array_length(q->'options') BETWEEN 2 AND 10
          AND (SELECT count(DISTINCT x->>'id')=count(*) AND bool_and(coalesce(x->>'id' ~ '^[a-z0-9_-]{1,40}$'
            AND length(btrim(x->>'text'))>0,false)) AND (q->>'correct' IS NULL OR bool_or(x->>'id'=q->>'correct'))
            FROM jsonb_array_elements(q->'options') x),false)
        THEN RAISE EXCEPTION 'Invalid quiz question'; END IF;
      END LOOP;
    ELSIF k='granville' THEN
      IF (SELECT array_agg(x->>'id' ORDER BY x->>'id') FROM jsonb_array_elements(cfg->'prompts') x
        WHERE length(btrim(x->>'text'))>0) IS DISTINCT FROM ARRAY['future-home','reminder','silos','treat']
        OR jsonb_array_length(cfg->'prompts')<>4 THEN RAISE EXCEPTION 'Invalid hunt'; END IF;
    END IF;
    IF k='head-spa' AND cfg->>'video' IS NOT NULL THEN RAISE EXCEPTION 'Bonus has no video'; END IF;
    FOR m IN SELECT 'video' AS kind,cfg#>>'{video,id}' AS id WHERE k<>'head-spa'
      UNION ALL SELECT 'original',cfg->>'original' WHERE k='robson' LOOP
      IF NOT EXISTS(SELECT 1 FROM public.adventure_media a WHERE a.id::text=m.id AND a.event_id=NEW.event_id
        AND a.revision=NEW.revision AND a.chapter=k AND a.kind=m.kind AND a.status='current')
      THEN RAISE EXCEPTION 'Invalid asset'; END IF;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_content BEFORE INSERT OR UPDATE OF content ON public.adventure_revisions
FOR EACH ROW EXECUTE FUNCTION public.adventure_validate();

-- Pre-provisioned synthetic draft only. plan never writes or takes a write lock.
CREATE FUNCTION public.adventure_seed(p_step text,p_target jsonb,p_revision integer,p_digest text,
  p_asset text,p_sha256 text,p_bytes integer,p_content jsonb DEFAULT NULL,p_mode text DEFAULT 'preview',p_full boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ev uuid:=(p_target->>'eventId')::uuid; rid uuid:=(p_target->>'runId')::uuid; v public.adventure_revisions;
  m public.adventure_media;
BEGIN
  IF p_full IS NULL OR p_mode IS NULL OR p_mode NOT IN ('live','preview') OR ((p_full OR p_mode='live') AND p_step<>'plan')
    OR p_step IS NULL OR p_step NOT IN ('plan','reserve','commit') OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
    OR p_asset IS NULL OR p_asset !~ '^[a-z0-9_-]{1,40}$' OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$'
    OR p_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 31457280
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
    PERFORM 1 FROM public.couples WHERE id=(p_target->>'coupleId')::uuid FOR UPDATE;
    PERFORM 1 FROM public.adventure_events WHERE id=ev FOR UPDATE;
    PERFORM 1 FROM public.adventure_runs WHERE id=rid FOR UPDATE;
  END IF;
  SELECT rev.* INTO v FROM public.adventure_revisions rev JOIN public.adventure_runs r USING(event_id,revision)
    JOIN public.adventure_events e ON e.id=rev.event_id JOIN public.couples c ON e.couple_id=c.id
    WHERE e.id=ev AND r.id=rid AND r.revision=p_revision AND r.mode=p_mode AND r.retired_at IS NULL
      AND (CASE WHEN p_full THEN NOT rev.preview_only ELSE rev.preview_only AND r.mode='preview' END)
      AND NOT e.disabled AND e.detached_at IS NULL AND e.organizer_enabled
      AND c.id=(p_target->>'coupleId')::uuid AND e.participant_id=(p_target->>'participantId')::uuid
      AND e.organizer_id=(p_target->>'organizerId')::uuid AND e.participant_id IN (c.partner_1_id,c.partner_2_id)
      AND e.organizer_id IN (c.partner_1_id,c.partner_2_id);
  IF NOT FOUND OR (v.digest IS NOT NULL AND v.digest<>p_digest) THEN RAISE EXCEPTION 'Target or revision mismatch'; END IF;
  IF p_full THEN RETURN jsonb_build_object('ready',v.content IS NOT NULL,'path',NULL); END IF;
  SELECT * INTO m FROM public.adventure_media WHERE event_id=ev AND revision=p_revision AND run_id IS NULL;
  IF FOUND THEN
    IF (m.slot,m.sha256,m.bytes,m.kind,m.chapter) IS DISTINCT FROM (p_asset,p_sha256,p_bytes,'video'::text,'white-rock'::text)
      OR m.status='retired' THEN RAISE EXCEPTION 'Immutable asset'; END IF;
  ELSIF p_step='reserve' THEN
    UPDATE public.adventure_revisions SET digest=p_digest WHERE event_id=ev AND revision=p_revision;
    INSERT INTO public.adventure_media(event_id,revision,chapter,slot,kind,mime,bytes,sha256)
      VALUES(ev,p_revision,'white-rock',p_asset,'video','video/mp4',p_bytes,p_sha256) RETURNING * INTO m;
  ELSIF p_step='commit' THEN RAISE EXCEPTION 'Reserve first'; END IF;
  IF p_step='commit' THEN
    IF p_content IS NULL OR (p_content->'chapters')-'white-rock' IS DISTINCT FROM '{}'::jsonb
      OR NOT public.adventure_object_exists(m) THEN RAISE EXCEPTION 'Incomplete draft'; END IF;
    p_content:=jsonb_set(p_content,'{chapters,white-rock,video,id}',to_jsonb(m.id));
    IF v.content IS NOT NULL AND v.content IS DISTINCT FROM p_content THEN RAISE EXCEPTION 'Immutable content'; END IF;
    IF v.content IS NULL THEN
      UPDATE public.adventure_media SET status='current',committed_at=now() WHERE id=m.id;
      UPDATE public.adventure_revisions SET content=p_content WHERE event_id=ev AND revision=p_revision;
      v.content:=p_content;
    END IF;
  END IF;
  RETURN jsonb_build_object('ready',v.content IS NOT NULL,'path',m.object_key,'id',m.id,
    'uploaded',coalesce(public.adventure_object_exists(m),false));
END $$;

-- Helpers default to private, including in projects with Supabase default grants.
DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND starts_with(p.proname,'adventure_') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',fn);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.adventure_list,public.adventure_status,public.adventure_visit,
  public.adventure_override,public.adventure_prepare_photo,public.adventure_asset,
  public.adventure_commit_photo,public.adventure_edit_photo TO authenticated;
GRANT EXECUTE ON FUNCTION public.adventure_seed,public.adventure_sweep,public.adventure_referenced TO service_role;
