"""Phase 1. Real roles and concurrent sessions on the disposable PostgreSQL fixture only."""
import concurrent.futures
import json
import unittest
import uuid

import reveal_guardrails as fixture
from reveal_guardrails import A, B, C, COUPLE, sql

EVENT, LIVE, PREVIEW, SECOND = [str(uuid.uuid4()) for _ in range(4)]
PINS = ['white-rock', 'head-spa', 'granville', 'art-gallery', 'robson', 'dinner']
W, SPA, HUNT, GALLERY, ROBSON, DINNER = PINS
RELEASE = '2026-12-20T07:00:00Z'
EARLY = '2026-12-20T06:59:59Z'
DUE = '2026-12-21T03:15:00Z'
TARGET = dict(eventId=EVENT, runId=PREVIEW, coupleId=COUPLE, participantId=A, organizerId=B)
SHA = '1' * 64


def clock(instant):
    sql(f"""CREATE OR REPLACE FUNCTION public.adventure_now() RETURNS timestamptz
      LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT '{instant}'::timestamptz $$""")


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, dict):
        value = json.dumps(value)
    if isinstance(value, list):
        value = '{' + ','.join(value) + '}'
    return "'" + str(value).replace("'", "''") + "'"


def rpc(name, *args, user=A, ok=True):
    query = 'SELECT adventure_' + name + '(' + ','.join(map(literal, args)) + ')'
    result = sql(query, user, ok)
    return json.loads(result) if ok else result


def expect_conflict(action, *args, user=A):
    # The existing client recognizes a JSON code of 40001. Raising it as
    # the SQLSTATE instead makes a stale request look safe to retry.
    call = 'public.adventure_' + action + '(' + ','.join(map(literal, args)) + ')'
    sql(f"""DO $$ DECLARE body text; meta text;
        BEGIN
          PERFORM {call};
          RAISE EXCEPTION 'Expected a conflict';
        EXCEPTION WHEN SQLSTATE 'PGRST' THEN
          GET STACKED DIAGNOSTICS body=MESSAGE_TEXT, meta=PG_EXCEPTION_DETAIL;
          IF body::jsonb->'code' IS DISTINCT FROM '"40001"'::jsonb
             OR meta::jsonb->'status' IS DISTINCT FROM '409'::jsonb
             OR meta::jsonb->'headers' IS DISTINCT FROM '{{}}'::jsonb
          THEN RAISE EXCEPTION 'Wrong conflict response'; END IF;
        END $$""", user)


def mode(run):
    return 'live' if run == LIVE else 'preview'


def status(chapter=None, run=LIVE, **opts):
    return rpc('status', run, mode(run), chapter, **opts)


def state(chapter=W, run=LIVE, **opts):
    return status(chapter, run, **opts)['chapters'][chapter]


def visit(action, chapter=None, key=None, value=None, sample=None, run=LIVE, **opts):
    return rpc('visit', run, mode(run), action, chapter, key, value, sample, **opts)


def override(action, chapter=None, confirm=False, repair=None, run=LIVE, request=None, user=B, **opts):
    return rpc('override', run, mode(run), request or uuid.uuid4(), action, 'recovery',
               chapter, confirm, repair, user=user, **opts)


def sample(at=RELEASE, **kwargs):
    return dict(dict(lat=1, lng=2, accuracy=4, capturedAt=at), **kwargs)


def database_state(run=LIVE):
    return sql(f"SELECT to_jsonb(r) FROM adventure_runs r WHERE id='{run}'")


def object_for(asset, size=123):
    sql(f"""INSERT INTO storage.objects(bucket_id,name,metadata)
      SELECT 'anniversary-media',object_key,jsonb_build_object('size',{size},'mimetype',mime)
      FROM adventure_media WHERE id='{asset}'""")


def prepare(request=None, previous=None, version=None, run=LIVE, size=123, **opts):
    return rpc('prepare_photo', run, mode(run), request or uuid.uuid4(), W, 'memory',
               size, SHA, previous, version, **opts)


def seed(step, target=TARGET, digest=SHA, content=None, ok=True):
    args = ','.join(map(literal, [step, target, 2, digest, 'v01', SHA, 123, content]))
    out = sql(f"SET ROLE service_role; SELECT adventure_seed({args})", ok=ok)
    return json.loads(out) if ok else out


class Adventure(unittest.TestCase):
    @classmethod
    def tearDownClass(cls):
        sql("""CREATE OR REPLACE FUNCTION public.adventure_now() RETURNS timestamptz
          LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT now() $$""")

    def setUp(self):
        fixture.RevealGuardrails().setUp()
        clock(RELEASE)
        chapters = {}
        assets = []
        for i, k in enumerate(PINS, 1):
            ch = dict(order=i, bonus=k == SPA, location=dict(lat=1, lng=2, radiusM=110), message='private')
            for kind in (['original', 'video'] if k == ROBSON else [] if k == SPA else ['video']):
                asset = str(uuid.uuid4())
                mime = 'video/mp4' if kind == 'video' else 'image/jpeg'
                ch[kind] = dict(id=asset, sender='concealed') if kind == 'video' else asset
                assets.append(f"('{asset}','{EVENT}',1,'{k}','{k}-{kind}','{kind}','{mime}',123,'{SHA}','current')")
            chapters[k] = ch
        chapters[W]['questions'] = [dict(id=str(i), text='Pick', correct='x', explanation='reason',
                                    options=[dict(id=x, text=x) for x in ('x', 'y')]) for i in range(3)]
        chapters[HUNT]['prompts'] = [dict(id=k, text='prompt') for k in ['silos','reminder','future-home','treat']]
        chapters[HUNT].update(mapHint='Test map', pageTitle='Test keepsakes')
        self.chapters = chapters
        self.video = chapters[W]['video']['id']
        content = dict(intro='start', chapters=chapters)
        sql(f"""INSERT INTO adventure_events(id,couple_id,participant_id,organizer_id,published)
          VALUES('{EVENT}','{COUPLE}','{A}','{B}',true);
          INSERT INTO adventure_revisions VALUES('{EVENT}',1,false,'{SHA}',NULL),('{EVENT}',2,true,NULL,NULL);
          INSERT INTO adventure_media(id,event_id,revision,chapter,slot,kind,mime,bytes,sha256,status)
            VALUES {','.join(assets)};
          UPDATE adventure_revisions SET content={literal(content)} WHERE revision=1;
          INSERT INTO adventure_runs(id,event_id,revision,mode) VALUES
            ('{LIVE}','{EVENT}',1,'live'),('{PREVIEW}','{EVENT}',2,'preview'),('{SECOND}','{EVENT}',1,'preview')""")

    def test_navigation_copy_is_scoped_and_does_not_reveal_details(self):
        self.assertNotIn('chapters', status())
        visit('begin')
        listing = status()['chapters']
        self.assertNotIn('mapHint', listing[W])
        self.assertEqual(listing[HUNT]['mapHint'], 'Test map')
        self.assertEqual(listing[HUNT]['pageTitle'], 'Test keepsakes')
        self.assertNotIn('message', listing[HUNT])
        self.assertNotIn('reveal', listing[HUNT])
        shared = rpc('scrapbook', LIVE, 'live', HUNT, user=B)['chapters'][HUNT]
        self.assertEqual(shared['pageTitle'], 'Test keepsakes')
        self.assertNotIn('mapHint', shared)
        self.assertNotIn('message', shared)

    def test_roles_catalog_and_private_storage(self):
        self.assertEqual(rpc('list', user=C), [])
        for table in ['events','runs','overrides','media','revisions']:
            for query in ['SELECT * FROM', 'DELETE FROM', 'INSERT INTO']:
                suffix = ' DEFAULT VALUES' if query == 'INSERT INTO' else ''
                sql(f"{query} adventure_{table}{suffix}", A, ok=False)
            self.assertEqual(sql(f"SELECT relrowsecurity FROM pg_class WHERE oid='adventure_{table}'::regclass"), 't')
            for role in ('anon', 'authenticated'):
                self.assertEqual(sql(f"""SELECT has_table_privilege('{role}', 'public.adventure_{table}',
                    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')"""), 'f')
        self.assertEqual(sql("""SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
          AND starts_with(proname,'adventure_') AND (has_function_privilege('anon',oid,'execute')
          OR NOT coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false)
          OR (has_function_privilege('authenticated',oid,'execute') AND proname NOT IN
            ('adventure_scrapbook','adventure_scrapbook_asset','adventure_dashboard','adventure_list','adventure_visit','adventure_status','adventure_override','adventure_prepare_photo',
             'adventure_asset','adventure_commit_photo','adventure_edit_photo')))"""), '0')
        sql('SET ROLE anon; SELECT adventure_list()', ok=False)
        sql('UPDATE adventure_events SET published=false', A, ok=False)
        sql("UPDATE adventure_runs SET state='{}'", B, ok=False)
        sql("SELECT adventure_sweep()", B, ok=False)
        status(user=C, ok=False)
        visit('begin', user=B, ok=False)
        override('enable_now', confirm=True, user=A, ok=False)
        override('disable_gps', user=C, ok=False)
        sql("UPDATE adventure_events SET organizer_enabled=false")
        override('disable_gps', ok=False)
        status(run=SECOND, user=B, ok=False)
        visit('begin')
        object_for(self.video)
        sql("INSERT INTO storage.objects(bucket_id,name) VALUES('anniversary-media','fake')", A, ok=False)
        self.assertEqual(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='anniversary-media'", A), '0')
        sql("DELETE FROM storage.objects WHERE bucket_id='anniversary-media'", A)
        self.assertEqual(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='anniversary-media'"), '1')

    def test_pinned_and_disabled(self):
        for query in [f"UPDATE adventure_runs SET mode='preview' WHERE id='{LIVE}'",
                      "UPDATE adventure_events SET participant_id=gen_random_uuid()",
                      "UPDATE adventure_revisions SET content='{}' WHERE revision=1",
                      "UPDATE adventure_revisions SET preview_only=false WHERE revision=2"]:
            sql(query, ok=False)
        for update in ['published=false', 'published=true,disabled=true']:
            sql('UPDATE adventure_events SET ' + update)
            self.assertEqual(rpc('list'), [])
            status(ok=False)
            override('enable_now', confirm=True, ok=False)
            rpc('asset', LIVE, 'live', self.video, ok=False)

    def test_release_boundaries_and_no_hidden_overrides(self):
        clock(EARLY)
        self.assertEqual(rpc('list'), [])
        self.assertEqual(status(), {'available': False})
        before = database_state()
        for action, pin in [('reveal', W), ('reveal', DINNER), ('finale', DINNER), ('unlock_all', None),
                            ('disable_gps', None), ('location', DINNER), ('skip', W), ('complete_activity', W),
                            ('complete', W), ('repair', DINNER)]:
            override(action, pin, True, ['location'] if action=='repair' else None, ok=False)
        override('enable_now', ok=False)
        visit('begin', ok=False)
        rpc('asset', LIVE, 'live', self.video, ok=False)
        self.assertEqual(database_state(), before)
        self.assertEqual(sql('SELECT count(*) FROM adventure_overrides'), '0')
        clock(RELEASE)
        self.assertTrue(status()['available'])
        self.assertNotIn('chapters', status())
        clock('2026-12-20T07:00:01Z')
        self.assertEqual(len(rpc('list')), 1)

    def test_explicit_date_bypass_does_not_grant_finale(self):
        clock(EARLY)
        override('enable_now', confirm=True)
        visit('begin')
        override('disable_gps')
        visit('arrive', W)
        self.assertEqual(state()['location']['source'], 'bypass')
        visit('arrive', DINNER, ok=False)
        override('complete', DINNER)
        override('repair', DINNER, repair=['skip','complete'])
        override('location', DINNER, ok=False)
        override('repair', DINNER, repair=['location'], ok=False)
        override('reveal', DINNER, ok=False)
        override('finale', DINNER, ok=False)
        self.assertIsNone(state(DINNER)['location'])
        self.assertIsNone(state(DINNER)['video'])
        override('finale', DINNER, True)
        self.assertEqual(state(DINNER)['video']['source'], 'finale_override')
        self.assertFalse(status()['scrapbook'])
        visit('open', DINNER)
        self.assertTrue(status()['scrapbook'])

    def test_dinner_time_alone_once_reopen_later(self):
        visit('begin')
        clock('2026-12-21T03:14:59Z')
        self.assertFalse(state(DINNER)['canDone'])
        visit('open', DINNER, ok=False)
        clock(DUE)
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            versions = list(pool.map(lambda _: status()['version'], range(4)))
        self.assertEqual(len(set(versions)),1)
        self.assertEqual(state(DINNER)['video']['source'],'time')
        visit('done', DINNER)
        self.assertFalse(status()['scrapbook'])
        self.assertIsNone(state()['completion'])
        clock('2027-02-01T01:00:00Z')
        visit('open', DINNER)
        self.assertTrue(status()['scrapbook'])
        clock(RELEASE)
        self.assertEqual(state(DINNER)['video']['at'], '2026-12-21T03:15:00+00:00')

    def test_gps_and_arrival_survives_time(self):
        visit('begin')
        for bad in [None, {}, sample(lat=91), sample(lng=123), sample(accuracy=-1), sample(accuracy=120),
                    sample('2026-12-20T06:57:59Z'), sample('2026-12-20T07:00:01Z'), sample(lat='NaN')]:
            visit('arrive', DINNER, sample=bad, ok=False)
        visit('arrive', DINNER, sample=sample('2026-12-20T06:58:00Z'))
        self.assertEqual(state(DINNER)['video']['source'],'arrival')
        self.assertNotIn('capturedAt', database_state())
        clock(DUE)
        self.assertEqual(state(DINNER)['video']['source'],'arrival')
        self.assertIsNone(state(DINNER)['completion'])
        self.assertIsNone(state()['location'])

    def test_quiz_feedback_completion_and_concurrent_saves(self):
        visit('begin')
        self.assertNotIn('concealed', str(status(W)))
        visit('answer', W, '0','y',ok=False)
        visit('arrive', W, sample=sample())
        self.assertNotIn('explanation', str(state()))
        visit('answer', W, '0','bad',ok=False)
        visit('answer', W, 'missing','y',ok=False)
        visit('answer', W, '0','y')
        self.assertEqual(state()['questions'][0]['explanation'], 'reason')
        self.assertNotIn('correct',state()['questions'][1])
        expect_conflict('visit', LIVE, 'live', 'answer', W, '0', 'x')
        visit('done', W, ok=False)
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            jobs = [pool.submit(visit,'answer',W,k,'y') for k in ['1','2']]
            jobs.append(pool.submit(override,'disable_gps'))
            for f in jobs:
                f.result()
        self.assertTrue(state()['canDone'])
        self.assertEqual(state()['responses'], {'0':'y','1':'y','2':'y'})
        self.assertNotIn('concealed',str(status(W)))
        rpc('asset', LIVE, 'live', self.video, ok=False)
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            jobs = [pool.submit(visit,'done',W),pool.submit(override,'complete',W),pool.submit(override,'skip',W)]
            for f in jobs:
                f.result()
        self.assertEqual(state()['activity'],'completed')
        self.assertEqual(len(state()['responses']),3)
        self.assertIsNotNone(state()['completion'])
        self.assertEqual(visit('open', W), visit('open', W))
        self.assertIn('concealed',str(state()))
        self.assertNotIn('concealed',str(status()))
        self.assertNotIn('responses',str(status(W,user=B)))
        self.assertTrue(rpc('asset',LIVE,'live',self.video)['path'].startswith('a/'))
        sql('UPDATE adventure_events SET disabled=true')
        rpc('asset', LIVE, 'live', self.video, ok=False)

    def test_all_activity_rules_and_original(self):
        visit('begin')
        override('disable_gps')
        asset = self.chapters[ROBSON]['original']
        rpc('asset',LIVE,'live',asset,ok=False)
        for k in [HUNT, SPA, GALLERY, ROBSON]:
            visit('arrive', k)
            visit('done', k, ok=False)
            if k == HUNT:
                visit('answer', k, 'unknown','manual',ok=False)
                for entry in self.chapters[k]['prompts']:
                    self.assertFalse(state(k)['canDone'])
                    visit('answer',k,entry['id'],'manual')
            else:
                visit('answer', k, 'visit','finish' if k==SPA else 'manual')
            self.assertTrue(state(k)['canDone'])
            self.assertEqual(state(k)['canOpen'],k!=SPA)
            visit('done', k)
            self.assertEqual(state(k)['completion']['source'],'participant')
        rpc('asset',LIVE,'live',asset)
        self.assertIsNone(state()['completion'])

    def test_manual_completion_and_reveal_preserve_an_unfinished_quiz(self):
        visit('begin')
        visit('arrive', W, sample=sample())
        visit('answer', W, '0', 'y')
        override('complete', W)
        self.assertFalse(state()['canOpen'])
        override('reveal', W)
        visit('open', W)
        before = state()
        self.assertEqual(before['completion']['source'], 'manual')
        self.assertFalse(before['canDone'])
        self.assertEqual(before['activity'], 'in_progress')
        self.assertEqual(before['responses'], {'0': 'y'})
        clock('2027-01-10T18:15:00Z')
        for key in ('1', '2'):
            visit('answer', W, key, 'y')
        after = state()
        self.assertEqual(after['activity'], 'completed')
        self.assertEqual(after['responses'], {'0': 'y', '1': 'y', '2': 'y'})
        for field in ('completion', 'location', 'openedAt', 'video'):
            self.assertEqual(after[field], before[field])

    def test_no_stops_no_gps_and_no_implicit_dinner_arrival(self):
        visit('begin')
        override('disable_gps')
        clock('2026-12-21T03:14:59Z')
        before = database_state()
        for invalid in (None, {'bypass': True}, {'source': 'manual'}, sample(RELEASE)):
            visit('arrive', DINNER, sample=invalid, ok=False)
        override('finale', DINNER, True, user=A, ok=False)
        visit('open', DINNER, ok=False)
        self.assertEqual(database_state(), before)
        clock(DUE)
        visit('open', DINNER)
        dinner = state(DINNER)
        self.assertIsNone(dinner['location'])
        self.assertEqual(dinner['video']['source'], 'time')
        self.assertTrue(status()['scrapbook'])
        self.assertEqual(list(json.loads(database_state())['state']), [DINNER])

    def test_recovery_axes_and_retry_receipts(self):
        visit('begin')
        override('reveal', SPA, ok=False)
        override('finale', W, True, ok=False)
        override('complete', 'bogus', ok=False)
        override('unlock_all', ok=False)
        for patch in [[],['video'],['skip','complete_activity'],['location','location'],['delete']]:
            override('repair', W, repair=patch, ok=False)
        override('complete', ROBSON)
        self.assertIsNone(state(ROBSON)['video'])
        self.assertIsNone(state(ROBSON)['location'])
        override('skip', GALLERY)
        self.assertIsNone(state(GALLERY)['video'])
        self.assertEqual(override('location', GALLERY)['changes'], {GALLERY:dict(location=True)})
        self.assertEqual(state(GALLERY)['video']['source'],'activity')
        override('reveal', HUNT)
        visit('open', HUNT)
        self.assertIsNone(state(HUNT)['location'])
        self.assertEqual(state(HUNT)['activity'],'not_started')
        self.assertIsNone(state(HUNT)['completion'])
        override('repair', DINNER, True, ['location'])
        self.assertEqual(state(DINNER)['video']['source'],'arrival')
        override('location', W)
        visit('answer', W,'0','y')
        pending = prepare()
        override('complete_activity', W)
        req = uuid.uuid4()
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            results = list(pool.map(lambda _: override('unlock_all',confirm=True,request=req), range(3)))
        self.assertEqual(results[0],results[2])
        expect_conflict('override', LIVE, 'live', req, 'disable_gps', 'recovery', user=B)
        self.assertEqual(sql(f"SELECT count(*) FROM adventure_overrides WHERE request_id='{req}'"), '1')
        self.assertEqual(state()['responses'],{'0':'y'})
        self.assertEqual(state()['photos'][0]['id'],pending['id'])
        self.assertEqual(state()['activityStamp']['source'],'manual')
        self.assertNotIn('responses',sql('SELECT json_agg(a) FROM adventure_overrides a'))

    def test_unlock_all_only_entitles(self):
        visit('begin')
        override('unlock_all',confirm=True)
        for k,ch in status()['chapters'].items():
            self.assertEqual(ch['canOpen'],k!=SPA)
            self.assertIsNone(ch['location'])
            self.assertIsNone(ch['openedAt'])
            self.assertIsNone(ch['completion'])
            self.assertEqual(ch['activity'],'not_started')
        self.assertEqual(sql('SELECT count(*) FROM checkpoint_reveals'),'0')

    def test_every_clip_and_original_requires_this_players_own_grant(self):
        visit('begin')
        visit('begin', run=SECOND, user=B)
        override('unlock_all', confirm=True)
        for k in (W, HUNT, GALLERY, ROBSON, DINNER):
            clip = self.chapters[k]['video']['id']
            object_for(clip)
            before = json.dumps(state(k))
            for secret in [clip, 'concealed', 'sha256', 'object_key']:
                self.assertNotIn(secret, before)
            rpc('asset', LIVE, 'live', clip, ok=False)
            visit('open', k)
            self.assertEqual(rpc('asset', LIVE, 'live', clip)['mime'], 'video/mp4')
            for actor in (B, C, fixture.D):
                rpc('asset', LIVE, 'live', clip, user=actor, ok=False)
            rpc('asset', SECOND, 'preview', clip, user=B, ok=False)
            rpc('asset', LIVE, 'preview', clip, user=B, ok=False)
            rpc('asset', LIVE, 'live', clip, True, ok=False)
        original = self.chapters[ROBSON]['original']
        rpc('asset', LIVE, 'live', original, ok=False)
        override('location', ROBSON)
        self.assertEqual(rpc('asset', LIVE, 'live', original)['mime'], 'image/jpeg')
        for actor in (A, B, C):
            self.assertEqual(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='anniversary-media'", actor), '0')
            self.assertEqual(sql("SELECT count(*) FROM storage.buckets WHERE id='anniversary-media'", actor), '0')
            sql("UPDATE storage.objects SET metadata='{}' WHERE bucket_id='anniversary-media'", actor)
        denied = sql("SET ROLE anon; SELECT count(*) FROM storage.objects WHERE bucket_id='anniversary-media'", ok=False)
        self.assertIn('permission denied', denied)
        self.assertEqual(sql("SELECT count(*) FROM storage.objects WHERE bucket_id='anniversary-media' AND metadata ? 'size'"), '5')

    def test_all_photo_slots_preserve_receipts_and_refuse_other_players(self):
        visit('begin')
        for k in PINS:
            override('location', k, confirm=k == DINNER)
            slots = [p['id'] for p in self.chapters[HUNT]['prompts']] if k == HUNT else ['memory']
            for slot in slots:
                args = (LIVE, 'live', uuid.uuid4(), k, slot, 123, SHA)
                photo = rpc('prepare_photo', *args)['id']
                object_for(photo)
                rpc('commit_photo', LIVE, 'live', photo)
                self.assertEqual(rpc('prepare_photo', *args)['status'], 'current')
                self.assertEqual(rpc('asset', LIVE, 'live', photo)['mime'], 'image/jpeg')
                rpc('asset', SECOND, 'preview', photo, user=B, ok=False)
                rpc('asset', LIVE, 'live', photo, user=C, ok=False)
            self.assertEqual(sorted(p['slot'] for p in state(k)['photos']), sorted(slots))
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE kind='photo'"), '9')

    def test_revocation_between_upload_and_commit_and_overlapping_previews(self):
        other = str(uuid.uuid4())
        sql(f"INSERT INTO adventure_runs(id,event_id,revision,mode) VALUES('{other}','{EVENT}',1,'preview')")
        for run in (SECOND, other):
            visit('begin', run=run, user=B)
            override('location', W, run=run)
        asset = prepare(run=SECOND, user=B)['id']
        object_for(asset)
        rpc('commit_photo', SECOND, 'preview', asset, user=B)
        rpc('asset', SECOND, 'preview', asset, user=B)
        rpc('asset', other, 'preview', asset, user=B, ok=False)
        rpc('edit_photo', other, 'preview', asset, 0, 'wrong', user=B, ok=False)
        pending = prepare(run=other, user=B)['id']
        rpc('asset', other, 'preview', pending, True, user=B)
        object_for(pending)
        sql('UPDATE adventure_events SET organizer_enabled=false')
        rpc('commit_photo', other, 'preview', pending, user=B, ok=False)
        rpc('asset', other, 'preview', pending, True, user=B, ok=False)
        rpc('asset', SECOND, 'preview', asset, user=B, ok=False)
        rpc('edit_photo', SECOND, 'preview', asset, 0, None, True, user=B, ok=False)

    def test_concurrent_replacement_and_edit_have_only_one_winner(self):
        visit('begin')
        override('location', W)
        first = prepare()['id']
        object_for(first)
        rpc('commit_photo', LIVE, 'live', first)
        replacement = prepare(previous=first, version=0)['id']
        object_for(replacement)
        def attempt(args):
            try:
                rpc(*args)
                return True
            except AssertionError as e:
                self.assertIn('Stale', str(e))
                return False
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            outcomes = list(pool.map(attempt, [
                ('edit_photo', LIVE, 'live', first, 0, 'new caption'),
                ('commit_photo', LIVE, 'live', replacement)]))
        self.assertEqual(sum(outcomes), 1)
        rpc('edit_photo', LIVE, 'live', first, 0, None, True, ok=not outcomes[0])
        saved = [p for p in state()['photos'] if p['status']=='current']
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved[0]['id'], first if outcomes[0] else replacement)
        self.assertEqual(saved[0]['caption'], 'new caption' if outcomes[0] else '')

    def test_preview_reset_isolation_and_replay(self):
        visit('begin')
        live = database_state()
        override('reset_preview', confirm=True, ok=False)
        rpc('override',LIVE,'preview',uuid.uuid4(),'reset_preview','rehearsal',None,True,user=B,ok=False)
        status(run=SECOND,ok=False)
        override('reset_preview',confirm=True,run=SECOND,user=A,ok=False)
        visit('begin', run=SECOND,user=B)
        override('location',W,run=SECOND)
        photo = prepare(run=SECOND,user=B)['id']
        rpc('asset',LIVE,'live',photo,True,ok=False)
        req = uuid.uuid4()
        result = override('reset_preview',confirm=True,run=SECOND,request=req)
        self.assertEqual(result,override('reset_preview',confirm=True,run=SECOND,request=req))
        status(run=SECOND,user=B,ok=False)
        rpc('asset',SECOND,'preview',photo,True,user=B,ok=False)
        self.assertIsNone(status(run=result['changes']['newPreview'],user=B)['beganAt'])
        self.assertEqual(sql(f"SELECT status FROM adventure_media WHERE id='{photo}'"),'retired')
        self.assertEqual(live,database_state())
        self.assertEqual(sql("SELECT count(*) FROM maintenance_jobs WHERE kind='push'"),'0')

    def test_photo_receipt_replacement_stale_edits_and_reconciliation(self):
        visit('begin')
        prepare(ok=False)
        override('location',W)
        req = uuid.uuid4()
        first = prepare(req)
        asset = first['id']
        self.assertEqual(first,prepare(req))
        prepare(req,size=124,ok=False)
        prepare(size=10485761,ok=False)
        rpc('asset',LIVE,'live',asset,True)
        rpc('asset',LIVE,'live',asset,ok=False)
        rpc('commit_photo',LIVE,'live',asset,ok=False)
        object_for(asset,size=124)
        rpc('commit_photo',LIVE,'live',asset,ok=False)
        sql("""UPDATE storage.objects SET metadata=jsonb_set(metadata,'{size}','123')
          WHERE bucket_id='anniversary-media'""")
        self.assertEqual(rpc('commit_photo',LIVE,'live',asset),rpc('commit_photo',LIVE,'live',asset))
        self.assertEqual(prepare(req)['status'],'current')
        rpc('asset',LIVE,'live',asset)
        rpc('asset',LIVE,'live',asset,True,ok=False)
        stale = prepare(previous=asset,version=0)['id']
        object_for(stale)
        rpc('edit_photo',LIVE,'live',asset,0,'caption')
        rpc('edit_photo',LIVE,'live',asset,0,'caption')
        rpc('edit_photo',LIVE,'live',asset,0,'old',ok=False)
        rpc('commit_photo',LIVE,'live',stale,ok=False)
        replacement = prepare(previous=asset,version=1)['id']
        rpc('commit_photo',LIVE,'live',replacement,ok=False)
        rpc('asset',LIVE,'live',asset)
        object_for(replacement)
        rpc('commit_photo',LIVE,'live',replacement)
        self.assertEqual(len(state()['photos']),1)
        self.assertEqual(state()['photos'][0]['caption'],'caption')
        rpc('asset',LIVE,'live',asset,ok=False)
        rpc('edit_photo',LIVE,'live',replacement,0,None,True)
        self.assertEqual(state()['photos'],[])
        self.assertEqual(sql("SELECT count(*) FROM maintenance_jobs WHERE payload->>'bucket'='anniversary-media'"),'3')

    def test_unpair_then_account_deletion_and_bucket_qualified_jobs(self):
        visit('begin')
        override('location',W)
        rpc('asset',LIVE,'live',self.video,ok=False)
        asset = prepare()['id']
        object_for(asset)
        rpc('commit_photo',LIVE,'live',asset)
        path = rpc('asset', LIVE,'live',asset)['path']
        sql(f"SELECT queue_cleanup('{path}')")
        sql(f"SELECT request_deletion('{uuid.uuid4()}','unpair','{COUPLE}')",A)
        self.assertEqual(rpc('list'),[])
        self.assertEqual(sql('SELECT count(*) FROM adventure_events'),'1')
        self.assertEqual(sql(f"SELECT adventure_referenced('{path}')"),'t')
        self.assertEqual(sql("SELECT count(*) FROM maintenance_jobs WHERE payload->>'bucket'='anniversary-media'"),'0')
        sql(f"INSERT INTO couples(id,partner_1_id,partner_2_id,anniversary_date) VALUES('{COUPLE}','{A}','{B}',CURRENT_DATE)")
        rpc('asset', LIVE,'live',asset,ok=False)
        override('disable_gps',ok=False)
        sql(f"DELETE FROM couples WHERE id='{COUPLE}'",A)
        req = uuid.uuid4()
        for _ in range(2):
            sql(f"SELECT request_deletion('{req}','account','{B}')",B)
        for t in ('events','runs','media','overrides','revisions'):
            self.assertEqual(sql(f"SELECT count(*) FROM adventure_{t}"),'0')
        self.assertEqual(sql(f"""SELECT count(*) FROM deletion_job_links l JOIN maintenance_jobs j ON l.job_id=j.id
          WHERE l.request_id='{req}' AND payload->>'bucket'='anniversary-media'"""),'7')
        self.assertEqual(sql(f"SELECT count(*) FROM maintenance_jobs WHERE payload->>'path'='{path}'"),'2')
        self.assertEqual(sql(f"SELECT adventure_referenced('{path}')"),'f')

    def test_cleanup_waits_for_uploads_and_ignores_foreign_keys(self):
        visit('begin')
        override('location', W)
        pending = prepare()['id']
        object_for(pending)
        path = rpc('asset', LIVE, 'live', pending, True)['path']
        rpc('edit_photo', LIVE, 'live', pending, 0, None, True)
        self.assertEqual(sql("""SET ROLE service_role;
          SELECT count(*) FROM claim_maintenance() WHERE payload->>'bucket'='anniversary-media'"""), '0')
        self.assertEqual(sql(f"""SELECT next_at>now()+interval '5 minutes' FROM maintenance_jobs
          WHERE dedupe_key='anniversary-media:{path}'"""), 't')
        old, fresh = ['a/' + str(uuid.uuid4()) for _ in range(2)]
        sql(f"""INSERT INTO storage.objects(bucket_id,name,created_at) VALUES
          ('anniversary-media','{old}',now()-interval '25 hours'),
          ('anniversary-media','{fresh}',now()),('entry-media','{old}',now()-interval '25 hours'),
          ('anniversary-media','foreign',now()-interval '25 hours');
          SET ROLE service_role; SELECT adventure_sweep(); SELECT adventure_sweep()""")
        self.assertEqual(sql("SELECT count(*) FROM maintenance_jobs"), '2')
        self.assertEqual(sql(f"SELECT count(*) FROM maintenance_jobs WHERE dedupe_key='anniversary-media:{old}'"), '1')
        sql(f"SELECT adventure_object_absent('{old}')", B, ok=False)
        self.assertEqual(sql(f"SET ROLE service_role; SELECT adventure_object_absent('{old}')"), 'f')
        # Simulate Storage deleting the row, then an interrupted, late upload.
        sql(f"""DELETE FROM storage.objects WHERE bucket_id='anniversary-media' AND name='{old}';
          UPDATE maintenance_jobs SET state='done' WHERE dedupe_key='anniversary-media:{old}'""")
        self.assertEqual(sql(f"SET ROLE service_role; SELECT adventure_object_absent('{old}')"), 't')
        sql(f"""INSERT INTO storage.objects(bucket_id,name,created_at)
          VALUES('anniversary-media','{old}',now()-interval '25 hours');
          SET ROLE service_role; SELECT adventure_sweep()""")
        self.assertEqual(sql(f"SELECT state FROM maintenance_jobs WHERE dedupe_key='anniversary-media:{old}'"), 'pending')

    def test_direct_delete_and_expired_intent(self):
        visit('begin')
        override('location',W)
        asset = prepare()['id']
        object_for(asset)
        sql("UPDATE adventure_media SET expires_at=now()-interval '1 day' WHERE kind='photo'")
        rpc('commit_photo',LIVE,'live',asset,ok=False)
        sql("SET ROLE service_role; SELECT adventure_sweep()")
        self.assertEqual(sql("SELECT status FROM adventure_media WHERE kind='photo'"),'retired')
        sql(f"DELETE FROM couples WHERE id='{COUPLE}'",B)
        self.assertEqual(sql("SELECT detached_at IS NOT NULL FROM adventure_events"),'t')
        sql(f"DELETE FROM auth.users WHERE id='{A}'")
        self.assertEqual(sql("SELECT count(*) FROM adventure_media"),'0')
        self.assertEqual(sql("SELECT count(*) FROM maintenance_jobs WHERE payload->>'bucket'='anniversary-media'"),'7')

    def test_service_slice_reserve_resume_noop_no_live_changes(self):
        live = database_state()
        for field in ['eventId','runId','organizerId','participantId','coupleId']:
            seed('reserve',dict(TARGET,**{field:LIVE}),ok=False)
        self.assertFalse(seed('plan')['ready'])
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE revision=2"),'0')
        first = seed('reserve')
        self.assertEqual(first,seed('reserve'))
        seed('reserve',digest='2'*64,ok=False)
        draft = dict(intro='intro',chapters={W:self.chapters[W]})
        seed('commit',content=draft,ok=False)
        object_for(first['id'])
        self.assertTrue(seed('plan')['uploaded'])
        seed('commit',content=dict(intro='intro',chapters={W:dict(self.chapters[W],questions=[])}),ok=False)
        self.assertTrue(seed('commit',content=draft)['ready'])
        self.assertTrue(seed('commit',content=draft)['ready'])
        seed('commit',content=dict(draft,intro='changed'),ok=False)
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE revision=2"),'1')
        visit('begin',run=PREVIEW,user=B)
        self.assertEqual(list(status(run=PREVIEW,user=B)['chapters']),[W])
        self.assertEqual(live,database_state())
        sql("ALTER TABLE storage.objects DISABLE ROW LEVEL SECURITY")
        try:
            seed('plan',ok=False)
        finally:
            sql("ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY")

    def test_direct_dinner_confirmation_and_wrong_scope(self):
        visit('begin')
        override('location', DINNER, confirm=True)
        dinner = state(DINNER)
        self.assertEqual(dinner['location']['source'], 'manual')
        self.assertEqual(dinner['video']['source'], 'arrival')
        self.assertIsNone(dinner['completion'])
        self.assertIsNone(status()['nextBoundary'])
        sql(f"INSERT INTO adventure_runs(event_id,revision,mode) VALUES('{EVENT}',2,'live')",ok=False)
        sql(f"UPDATE adventure_runs SET revision=2 WHERE id='{LIVE}'",ok=False)
        sql("UPDATE storage.buckets SET public=true WHERE id='anniversary-media'",A)
        self.assertEqual(sql("SELECT public FROM storage.buckets WHERE id='anniversary-media'"),'f')
        rpc('visit', LIVE, 'preview','begin', user=B, ok=False)
        rpc('override', SECOND, 'live', uuid.uuid4(),'enable_now','recovery',None,True,user=B,ok=False)
        rpc('override', SECOND, 'preview', uuid.uuid4(),'reset_preview','recovery',None,True,user=A,ok=False)
        rpc('override', LIVE, 'live', uuid.uuid4(),'enable_now','private note',None,True,user=B,ok=False)
        self.assertEqual(sql("SELECT count(*) FROM adventure_overrides"),'1')

    def test_normal_progress_no_regression_after_skip_or_lost_response(self):
        visit('begin')
        override('location', W)
        visit('answer', W, '0', 'y')
        override('skip', W)
        self.assertEqual(state()['activity'],'skipped')
        self.assertEqual(state()['responses'],{'0':'y'})
        self.assertTrue(state()['canOpen'])
        self.assertEqual(visit('done', W),visit('done', W))
        self.assertEqual(visit('answer', W,'0','y'),visit('begin'))
        self.assertEqual(state()['completion']['source'],'participant')
        self.assertIsNone(state()['openedAt'])
        self.assertEqual(sql("SELECT count(*) FROM public.maintenance_jobs WHERE kind='push'"),'0')

    def test_no_seeding_another_mode_or_weakened_bucket_policy(self):
        for mode_name, full in [('live',True), ('preview',True), ('live',False)]:
            args = ','.join(map(literal,['reserve', TARGET, 2, SHA, 'v01', SHA, 123, None, mode_name, full]))
            sql(f"SET ROLE service_role; SELECT adventure_seed({args})",ok=False)
        self.assertIn('Invalid private import',sql(f"""BEGIN;
          DROP POLICY adventure_bucket_private ON storage.buckets;
          SET ROLE service_role; SELECT adventure_seed('plan',{literal(TARGET)},2,'{SHA}','v01','{SHA}',123)""",ok=False))
        self.assertFalse(seed('plan')['ready'])
        self.assertEqual(sql('SELECT count(*) FROM adventure_media WHERE revision=2'),'0')

    def test_mismatched_couple_and_unrelated_organizer(self):
        other = fixture.OTHER
        # A grant in a different current couple never confers access here.
        sql(f"INSERT INTO adventure_events(couple_id,participant_id,organizer_id) VALUES('{other}','{fixture.D}','{C}')")
        override('enable_now',confirm=True,user=C,ok=False)
        sql(f"UPDATE adventure_events SET organizer_enabled=false WHERE id='{EVENT}'")
        self.assertEqual(rpc('list',user=B),[])
        override('unlock_all',confirm=True,ok=False)
        visit('begin')
        self.assertTrue(status()['available'])

    def test_dashboard_requires_current_organizer_even_before_release(self):
        clock(EARLY)
        for user in (A, C):
            rpc('dashboard', LIVE, 'live', user=user, ok=False)
        rpc('dashboard', LIVE, 'preview', user=B, ok=False)
        rpc('dashboard', PREVIEW, 'preview', user=B, ok=False)
        before = database_state()
        locked = rpc('dashboard', LIVE, 'live', user=B)
        self.assertFalse(locked['available'])
        self.assertEqual(locked['nextBoundary'], RELEASE.replace('Z','+00:00'))
        self.assertEqual(locked['event'], EVENT)
        self.assertEqual(len(locked['chapters']), 6)
        self.assertEqual(database_state(), before)
        self.assertEqual(status(), {'available': False})
        self.assertEqual(rpc('list'), [])
        sql(f"UPDATE adventure_events SET organizer_enabled=false WHERE id='{EVENT}'")
        rpc('dashboard', LIVE, 'live', user=B, ok=False)
        rpc('dashboard', SECOND, 'preview', user=B, ok=False)

    def test_dashboard_readiness_receipts_and_preview_isolation(self):
        def dashboard(run=LIVE):
            return rpc('dashboard', run, mode(run), user=B)

        self.assertFalse(dashboard()['chapters'][W]['mediaReady'])
        object_for(self.video)
        visit('begin')
        override('location', W)
        visit('answer', W, '0', 'x')
        photo = prepare()
        for action in ('skip','complete','reveal','skip','complete'):
            receipt = override(action, W)
        live = dashboard()
        row = live['chapters'][W]
        self.assertTrue(row['location'] and row['video'] and row['completion'] and row['mediaReady'])
        self.assertFalse(row['opened'])
        self.assertEqual(row['pending'], 1)
        self.assertEqual(row['activity'], 'skipped')
        self.assertIsNone(live['chapters'][SPA]['mediaReady'])
        self.assertEqual(len(live['recent']), 5)
        self.assertEqual(live['recent'][0]['version'], receipt['version'])
        self.assertEqual(live['recent'][0]['changes'], {})
        self.assertEqual(live['recent'][0]['action'], 'complete')
        self.assertEqual(live['version'], status()['version'])
        self.assertEqual(state()['responses'], {'0':'x'})
        for secret in ('concealed','private',photo['id'],self.video,'caption','responses','questions','pin','object_key'):
            self.assertNotIn(secret, json.dumps(live))
        preview = dashboard(SECOND)
        self.assertEqual(preview['recent'], [])
        self.assertFalse(preview['chapters'][W]['location'])
        self.assertEqual(preview['chapters'][W]['pending'], 0)
        self.assertNotIn('recent', status())
        clock(DUE)
        self.assertTrue(dashboard()['chapters'][DINNER]['video'])
        self.assertIsNone(dashboard()['nextBoundary'])

    def test_only_deliberately_selected_overlapping_pin_unlocks(self):
        visit('begin')
        # All six test pins coincide. Only the requested slug can receive this fix.
        import math
        outside = sample(lat=1 + math.degrees(110.01 / 6371000))
        visit('arrive', GALLERY, sample=outside, ok=False)
        inside = sample(lat=1 + math.degrees(109.99 / 6371000))
        visit('arrive', ROBSON, sample=inside)
        for slug, ch in status()['chapters'].items():
            self.assertEqual(bool(ch['location']), slug == ROBSON)
        self.assertIsNone(state(DINNER)['video'])
        self.assertNotIn('capturedAt', database_state())

    def test_concurrent_completion_and_recovery_keep_answer_and_photo(self):
        visit('begin')
        override('location', W)
        visit('answer', W, '0', 'x')
        photo = prepare()
        object_for(photo['id'])
        rpc('commit_photo', LIVE, 'live', photo['id'])
        override('skip', W)
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            done = pool.submit(visit, 'done', W)
            recovery = pool.submit(override, 'unlock_all', confirm=True)
            done.result()
            recovery.result()
        saved = state()
        self.assertTrue(saved['completion'] and saved['video'])
        self.assertEqual(saved['activity'], 'skipped')
        self.assertEqual(saved['responses'], {'0': 'x'})
        self.assertEqual(saved['photos'][0]['id'], photo['id'])
        self.assertEqual(saved['photos'][0]['status'], 'current')
        self.assertIsNone(saved['openedAt'])
        self.assertEqual(sql(f"SELECT count(*) FROM adventure_overrides WHERE run_id='{LIVE}' AND actor_id='{B}'"), '3')

    def draft(self):
        chapters = json.loads(json.dumps(self.chapters))
        assets = {}
        for idx, slug in enumerate(PINS,1):
            if slug != SPA:
                slot = 'v' + str(idx)
                chapters[slug]['video']['id'] = slot
                assets[slot] = dict(bytes=123,sha256=SHA,mime='video/mp4')
        chapters[ROBSON].update(original='p01', originalDescription='Original fixture')
        chapters[DINNER]['video']['letter'] = 'Private closing fixture'
        assets['p01'] = dict(bytes=123,sha256=SHA,mime='image/jpeg')
        return assets, dict(intro='start',chapters=chapters)

    def ingest(self, step, *, target=TARGET, run_mode='preview', digest=SHA,
               files=None, body=None, allow=False, role='service_role', ok=True):
        assets, content = self.draft()
        args = [step,target,run_mode,2,digest,files or assets,body or content,allow]
        call = "SELECT adventure_import(" + ','.join(map(literal,args)) + ")"
        out = sql(f'SET ROLE {role}; {call}', ok=ok)
        return json.loads(out) if ok else out

    def test_full_import_checks_before_upload(self):
        for role in ['anon','authenticated']:
            self.assertIn('permission denied',self.ingest('reserve',role=role,ok=False))
        for field in TARGET:
            self.ingest('reserve',target=dict(TARGET,**{field:str(uuid.uuid4())}),ok=False)
        self.ingest('reserve',run_mode='live',allow=True,ok=False)
        self.ingest('publish',ok=False)
        files, body = self.draft()
        files.pop('p01')
        self.ingest('reserve',files=files,ok=False)
        body['chapters'][ROBSON]['original']='v1'
        self.ingest('reserve',body=body,ok=False)
        sql("UPDATE storage.buckets SET public=true WHERE id='anniversary-media'")
        try:
            self.ingest('plan',ok=False)
            self.ingest('reserve',ok=False)
        finally:
            sql("UPDATE storage.buckets SET public=false WHERE id='anniversary-media'")
        self.assertEqual(sql('SELECT count(*) FROM adventure_media WHERE revision=2'),'0')
        self.assertEqual(sql('SELECT digest IS NULL FROM adventure_revisions WHERE revision=2'),'t')

    def test_full_preview_resume_atomicity_privacy_and_unchanged_live(self):
        visit('begin')
        override('location',W)
        visit('answer',W,'0','x')
        live=database_state()
        self.assertFalse(self.ingest('plan')['ready'])
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE revision=2"),'0')
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            first,repeat = list(pool.map(self.ingest,['reserve','reserve']))
        self.assertEqual(first,repeat)
        assets=list(first['assets'].values())
        self.assertEqual(len(set(a['path'] for a in assets)),6)
        for a in assets[:3]:
            object_for(a['id'])
        self.ingest('commit',ok=False)
        self.ingest('reserve',digest='2'*64,ok=False)
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE revision=2 AND status='current'"),'0')
        self.assertEqual(sql('SELECT content IS NULL FROM adventure_revisions WHERE revision=2'),'t')
        self.assertEqual(sum(m['uploaded'] for m in self.ingest('plan')['assets'].values()),3)
        for a in assets[3:]:
            object_for(a['id'])
        bad=self.draft()[1]
        bad['chapters'][HUNT]['prompts'].pop()
        self.ingest('commit',body=bad,ok=False)
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE revision=2 AND status='pending'"),'6')
        committed=self.ingest('commit')
        self.assertTrue(committed['ready'])
        self.assertEqual(committed,self.ingest('plan'))
        self.assertEqual(committed,self.ingest('commit'))
        self.ingest('commit',body=dict(self.draft()[1],intro='changed'),ok=False)
        self.assertEqual(sql("SELECT count(*) FROM adventure_media WHERE revision=2"),'6')
        visit('begin',run=PREVIEW,user=B)
        def preview(k):
            return state(k,run=PREVIEW,user=B)
        self.assertNotIn('originalDescription', preview(ROBSON))
        override('location',ROBSON,run=PREVIEW)
        original=preview(ROBSON)
        self.assertEqual(original['originalDescription'],'Original fixture')
        self.assertEqual(original['original'],committed['assets']['p01']['id'])
        rpc('asset',LIVE,'live',original['original'],ok=False)
        override('finale',DINNER,confirm=True,run=PREVIEW)
        self.assertNotIn('Private closing fixture',str(preview(DINNER)))
        visit('open',DINNER,run=PREVIEW,user=B)
        self.assertEqual(preview(DINNER)['reveal']['letter'],'Private closing fixture')
        self.assertNotIn('Private closing fixture',str(status(run=PREVIEW,user=B)))
        self.assertEqual(database_state(),live)

    def test_full_live_is_an_unpublished_draft_and_never_mutates_runs(self):
        # Replace only the empty live test run with a pin on revision two.
        sql(f"""DELETE FROM adventure_runs WHERE id='{LIVE}';
          DELETE FROM adventure_revisions WHERE revision=2;
          INSERT INTO adventure_revisions(event_id,revision,preview_only) VALUES('{EVENT}',2,false);
          INSERT INTO adventure_runs(id,event_id,revision,mode) VALUES
          ('{LIVE}','{EVENT}',2,'live'),('{PREVIEW}','{EVENT}',2,'preview')""")
        def live(step, **kwargs):
            return self.ingest(step,target=dict(TARGET,runId=LIVE),run_mode='live',**kwargs)
        # A pre-published live pin cannot be made visible by committing content.
        live('reserve',allow=True,ok=False)
        sql("UPDATE adventure_events SET published=false")
        self.ingest('reserve',ok=False)
        live('reserve',ok=False)
        before = [database_state(r) for r in (LIVE,PREVIEW)]
        self.assertFalse(live('plan')['ready'])
        reserved=live('reserve',allow=True)
        for a in reserved['assets'].values():
            object_for(a['id'])
        live('commit',ok=False)
        self.assertTrue(live('commit',allow=True)['ready'])
        self.assertEqual(sql("SELECT published FROM adventure_events"),'f')
        self.assertEqual(rpc('list'),[])
        self.assertEqual(before,[database_state(r) for r in (LIVE,PREVIEW)])
        # The distinct operator release action still honors the server gate.
        clock(EARLY)
        sql("UPDATE adventure_events SET published=true")
        self.assertEqual(rpc('list'),[])
        clock(RELEASE)
        visit('begin')
        override('location',W)
        visit('answer',W,'0','y')
        started=database_state()
        self.assertTrue(live('commit',allow=True)['ready'])
        live('commit',allow=True,digest='2'*64,ok=False)
        self.assertEqual(database_state(),started)

    def test_mixed_hunt_and_late_photos_stay_in_their_own_slot(self):
        visit('begin')
        override('location',HUNT)
        def photo(k,slot,ok=True):
            return rpc('prepare_photo',LIVE,'live',str(uuid.uuid4()),k,slot,123,SHA,ok=ok)
        photo(HUNT,'memory',ok=False)
        first=photo(HUNT,'silos')
        other=photo(HUNT,'reminder')
        for idx,key in enumerate(['silos','reminder','treat','future-home']):
            self.assertFalse(state(HUNT)['canOpen'])
            visit('answer',HUNT,key,'photo' if idx==0 else 'manual')
        self.assertTrue(state(HUNT)['canOpen'])
        visit('done',HUNT)
        object_for(first['id'])
        rpc('commit_photo',LIVE,'live',first['id'])
        rpc('edit_photo',LIVE,'live',first['id'],0,'Test caption')
        ch=state(HUNT)
        photos={p['slot']:p for p in ch['photos']}
        self.assertEqual(photos['silos']['caption'],'Test caption')
        self.assertEqual(photos['reminder']['id'],other['id'])
        self.assertEqual(photos['reminder']['status'],'pending')
        self.assertEqual(ch['responses']['reminder'],'manual')
        self.assertEqual(len(ch['responses']),4)
        self.assertTrue(ch['completion'])
        self.assertFalse(state(DINNER)['canOpen'])

    def test_simultaneous_dinner_time_and_arrival_keep_one_finale(self):
        visit('begin')
        clock(DUE)
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            results=[pool.submit(status),pool.submit(visit,'arrive',DINNER,sample=sample(DUE)),
                     pool.submit(status,DINNER)]
            for f in results: f.result()
        dinner=state(DINNER)
        self.assertTrue(dinner['location'])
        self.assertEqual(dinner['video']['source'],'time')
        self.assertFalse(dinner['openedAt'])
        self.assertNotIn('reveal',dinner)
        self.assertEqual(visit('open',DINNER),visit('open',DINNER))
        self.assertEqual(state(DINNER)['video'],dinner['video'])
        self.assertTrue(status()['scrapbook'])
        for k in PINS[:-1]:
            self.assertFalse(state(k)['completion'])
        clock('2027-03-04 00:00:00+00')
        visit('arrive',GALLERY,sample=sample('2027-03-04T00:00:00Z'))
        visit('answer',GALLERY,'visit','manual')
        self.assertTrue(state(GALLERY)['canOpen'])
        self.assertTrue(state(DINNER)['canOpen'])

    def test_photo_conflicts_emit_non_retryable_postgrest_errors(self):
        visit('begin')
        override('location', W)
        request = uuid.uuid4()
        first = prepare(request)['id']
        object_for(first)
        rpc('commit_photo', LIVE, 'live', first)
        pending = prepare(previous=first, version=0)['id']
        object_for(pending)
        saved = rpc('edit_photo', LIVE, 'live', first, 0, 'kept')

        expect_conflict('edit_photo', LIVE, 'live', first, 0, 'stale')
        expect_conflict('edit_photo', LIVE, 'live', first, 0, None, True)
        expect_conflict('commit_photo', LIVE, 'live', pending)
        expect_conflict('prepare_photo', LIVE, 'live', request, W, 'memory', 124, SHA, None, None)
        expect_conflict('prepare_photo', LIVE, 'live', uuid.uuid4(), W, 'memory', 123, SHA, first, 0)
        current = sql(f"SELECT caption FROM adventure_media WHERE id='{first}' AND status='current'")
        self.assertEqual(current, 'kept')
        self.assertEqual(rpc('edit_photo', LIVE, 'live', first, 0, 'kept'), saved)
        self.assertEqual(prepare(request)['status'], 'current')
        rpc('edit_photo', LIVE, 'live', first, 1, 'refreshed')
        photos = {p['id']: p for p in state()['photos']}
        self.assertEqual(photos[first]['caption'], 'refreshed')

    def test_scrapbook_pinned_answers_late_edits_and_independent_finale(self):
        def page(chapter):
            return rpc('scrapbook', LIVE, 'live', chapter, user=B)['chapters'][chapter]

        visit('begin')
        override('location', W)
        visit('answer', W, '0', 'y')
        override('skip', W)
        visit('done', W)
        completion = state()['completion']
        visit('arrive', DINNER, sample=sample())
        self.assertEqual(page(DINNER)['video']['source'], 'arrival')
        self.assertFalse(status()['scrapbook'])
        self.assertNotIn('reveal', page(DINNER))
        rpc('scrapbook_asset', LIVE, 'live', self.chapters[DINNER]['video']['id'], user=B, ok=False)
        visit('open', DINNER)
        early = status()
        self.assertTrue(early['scrapbook'])
        self.assertEqual([k for k, ch in early['chapters'].items() if ch['completion']], [W])
        self.assertIsNone(early['chapters']['head-spa']['location'])
        clock('2028-05-22T14:00:00Z')
        # Each call opens a new database connection with a fresh authenticated role.
        later = status(W)
        self.assertTrue(later['scrapbook'])
        self.assertEqual(later['revision'], 1)
        self.assertIsNone(later['chapters'][HUNT]['completion'])
        before = database_state()
        shared = rpc('scrapbook', LIVE, 'live', W, user=B)
        self.assertTrue(shared['scrapbook'])
        self.assertEqual(shared['revision'], 1)
        self.assertEqual(shared['chapters'][HUNT]['activity'], 'not_started')
        self.assertNotIn('message', page(HUNT))
        self.assertNotIn('reveal', shared['chapters'][DINNER])
        self.assertEqual(page(DINNER)['reveal']['id'], self.chapters[DINNER]['video']['id'])
        self.assertEqual(database_state(), before)
        pier = shared['chapters'][W]
        self.assertEqual(pier['activity'], 'skipped')
        self.assertEqual(pier['completion'], completion)
        self.assertEqual(pier['responses'], {'0':'y'})
        self.assertEqual(len(pier['questions']), 1)
        self.assertNotIn('correct', pier['questions'][0])
        self.assertEqual(pier['questions'][0]['explanation'], 'reason')
        self.assertEqual(pier['message'], self.chapters[W]['message'])
        self.assertNotIn('reveal', pier)
        rpc('scrapbook_asset', LIVE, 'live', self.video, user=B, ok=False)
        visit('open', W)
        self.assertEqual(rpc('scrapbook_asset', LIVE, 'live', self.video, user=B)['mime'], 'video/mp4')
        one = prepare()['id']
        object_for(one)
        self.assertEqual(page(W)['photos'], [])
        rpc('scrapbook_asset', LIVE, 'live', one, user=B, ok=False)
        rpc('commit_photo', LIVE, 'live', one)
        rpc('edit_photo', LIVE, 'live', one, 0, 'late caption')
        newer = prepare(previous=one, version=1)['id']
        self.assertEqual([p['id'] for p in page(W)['photos']], [one])
        self.assertNotIn('request', page(W)['photos'][0])
        self.assertEqual(rpc('scrapbook_asset', LIVE, 'live', one, user=B)['mime'], 'image/jpeg')
        object_for(newer)
        receipt = rpc('commit_photo', LIVE, 'live', newer)
        rpc('scrapbook_asset', LIVE, 'live', one, user=B, ok=False)
        expect_conflict('edit_photo', LIVE, 'live', one, 1, 'stale')
        photo = page(W)['photos'][0]
        self.assertEqual((photo['id'], photo['caption']), (newer, 'late caption'))
        self.assertTrue(later['now'].startswith('2028-05-22'))
        self.assertEqual(photo['committedAt'], receipt['committedAt'])
        rpc('edit_photo', LIVE, 'live', newer, 0, None, True)
        self.assertEqual(page(W)['photos'], [])
        self.assertEqual(page(W)['completion'], completion)
        rpc('scrapbook_asset', LIVE, 'live', newer, user=B, ok=False)

    def test_shared_pages_reject_wrong_role_scope_and_revoke_on_unpair(self):
        def denied(user, run=LIVE):
            rpc('scrapbook', run, mode(run), ROBSON, user=user, ok=False)
            rpc('scrapbook_asset', run, mode(run), original, user=user, ok=False)
        original = self.chapters[ROBSON]['original']
        clock(EARLY)
        self.assertEqual(rpc('scrapbook', LIVE, 'live', ROBSON, user=B), {'available':False})
        rpc('scrapbook_asset', LIVE, 'live', original, user=B, ok=False)
        clock(RELEASE)
        self.assertEqual(rpc('scrapbook', LIVE, 'live', ROBSON, user=B)['chapters'], {})
        visit('begin')
        rpc('scrapbook_asset', LIVE, 'live', original, user=B, ok=False)
        override('location', ROBSON)
        self.assertEqual(rpc('scrapbook_asset', LIVE, 'live', original, user=B)['mime'], 'image/jpeg')
        for actor in (A, C, fixture.D):
            denied(actor)
        denied(B, SECOND)
        visit('begin', run=SECOND, user=B)
        override('location', W, run=SECOND)
        preview = prepare(run=SECOND, user=B)['id']
        object_for(preview)
        rpc('commit_photo', SECOND, 'preview', preview, user=B)
        rpc('scrapbook_asset', LIVE, 'live', preview, user=B, ok=False)
        prepare(user=B, ok=False)
        visit('open', ROBSON, user=B, ok=False)
        sql('UPDATE adventure_events SET organizer_enabled=false')
        denied(B)
        sql('UPDATE adventure_events SET organizer_enabled=true, published=false')
        denied(B)
        sql('UPDATE adventure_events SET published=true')
        sql(f"SELECT request_deletion('{uuid.uuid4()}','unpair','{COUPLE}')", A)
        denied(B)
        self.assertEqual(sql(f"SELECT count(*) FROM adventure_media WHERE id='{original}'"),'1')
        sql(f"SELECT request_deletion('{uuid.uuid4()}','account','{A}')", A)
        self.assertEqual(sql(f"SELECT count(*) FROM adventure_media WHERE id='{original}'"),'0')
