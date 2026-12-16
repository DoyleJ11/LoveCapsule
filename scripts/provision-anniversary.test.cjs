/* global structuredClone */
const { Blob } = require('node:buffer');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { run } = require('./provision-anniversary.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adventure-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  const write = (name, v) =>
    fs.writeFileSync(file(name), typeof v === 'string' ? v : JSON.stringify(v));
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=black:s=1280x720:d=1',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-c:a',
    'aac',
    file('v.mp4'),
  ]);
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const bytes = fs.readFileSync(file('v.mp4'));
  const ref = 'a'.repeat(20);
  const target = {
    environment: 'approved-test',
    projectRef: ref,
    eventId: randomUUID(),
    runId: randomUUID(),
    coupleId: randomUUID(),
    participantId: randomUUID(),
    organizerId: randomUUID(),
  };
  const m = {
    schemaVersion: 1,
    eventKey: 'anniversary-2026',
    contentRevision: 1,
    mode: 'preview',
    synthetic: true,
    target,
    schedule: {
      timezone: 'America/Vancouver',
      releaseAt: '2026-12-20T07:00:00Z',
      dinnerAt: '2026-12-21T03:15:00Z',
    },
    introFile: 'copy.txt',
    chapters: [
      {
        order: 1,
        slug: 'white-rock',
        activity: 'quiz',
        bonus: false,
        location: { lat: 1, lng: 2, radiusM: 100 },
        messageFile: 'copy.txt',
        videoAsset: 'v01',
        questionsFile: 'quiz.json',
      },
    ],
    assets: [
      {
        id: 'v01',
        file: 'v.mp4',
        mime: 'video/mp4',
        bytes: bytes.length,
        sha256: sha(bytes),
        durationMs: 1000,
      },
    ],
  };
  write('copy.txt', 'synthetic copy');
  write(
    'quiz.json',
    [1, 2, 3].map((i) => ({
      id: 'q' + i,
      text: 'Pick',
      options: [
        { id: 'x', text: 'A' },
        { id: 'y', text: 'B' },
      ],
      explanation: 'Test',
    }))
  );
  const allow = { mode: 'preview', synthetic: true, revision: 1, target };
  const env = {
    ANNIVERSARY_TARGET: JSON.stringify(allow),
    SUPABASE_URL: 'https://' + ref + '.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture',
  };
  const calls = [];
  let object,
    digest,
    ready = false;
  const db = {
    rpc: async (name, args) => {
      calls.push(args.p_step);
      assert.equal(name, 'adventure_seed');
      assert.equal(args.p_mode, 'preview');
      if (digest && digest !== args.p_digest) return { error: true };
      if (args.p_step === 'reserve') digest = args.p_digest;
      if (args.p_step === 'commit') {
        assert.ok(object);
        ready = true;
      }
      return {
        data: {
          ready,
          uploaded: !!object,
          path: digest ? 'a/' + target.runId : null,
          id: target.eventId,
        },
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'anniversary-media');
        return {
          upload: async (_, b, options) => {
            assert.equal(options.upsert, false);
            assert.ok(!object);
            calls.push('upload');
            object = new Blob([b]);
            return { error: true }; // the object landed but the response was lost
          },
          download: async () => ({ data: object }),
        };
      },
    },
  };
  const execute = (command, full = false) => {
    write('manifest.json', m);
    return run(
      [command, ...(full ? [] : ['--slice', 'white-rock']), '--project-ref', ref],
      root,
      env,
      () => db
    );
  };
  return { m, env, execute, calls, write, file, sha, allow };
}

test('offline validation, read-only plan, interrupted upload, resume and changed revision', async (t) => {
  const { calls, execute, write } = fixture(t);
  await execute('validate');
  assert.deepEqual(calls, []);
  assert.equal((await execute('plan')).action, 'new draft');
  assert.deepEqual(calls, ['plan']);
  await assert.rejects(execute('apply'), /interrupted/);
  assert.equal((await execute('plan')).action, 'resume');
  assert.equal((await execute('apply')).action, 'draft committed');
  const result = await execute('apply');
  assert.equal(result.action, 'unchanged');
  assert.doesNotMatch(JSON.stringify(result), /copy|private|fixture/);
  write('copy.txt', 'changed');
  await assert.rejects(execute('apply'), /revision/);
  assert.equal(calls.filter((c) => c === 'upload').length, 1);
});

test('reject mismatched targets, credentials, partial live, placeholders, traversal and symlinks before I/O', async (t) => {
  const { calls, execute, m, env, file } = fixture(t);
  const url = env.SUPABASE_URL;
  env.SUPABASE_URL = 'https://wrong.invalid';
  await assert.rejects(execute('apply'));
  env.SUPABASE_URL = url;
  const orig = structuredClone(m);
  fs.symlinkSync(file('copy.txt'), file('link'));
  for (const change of [
    (x) => (x.target.organizerId = randomUUID()),
    (x) => (x.mode = 'live'),
    (x) => (x.synthetic = false),
    (x) => (x.chapters[0].location.lat = null),
    (x) => (x.schedule.dinnerAt = 'later'),
    (x) => (x.assets[0].sha256 = '0'.repeat(64)),
    (x) => (x.assets[0].bytes = 0),
    (x) => (x.assets[0].sender = 'https://not-allowed.invalid'),
    (x) => (x.introFile = '../copy.txt'),
    (x) => (x.introFile = 'link'),
  ]) {
    Object.assign(m, structuredClone(orig));
    change(m);
    await assert.rejects(execute('apply'));
  }
  assert.deepEqual(calls, []);
});

test('full validation checks the hunt, bonus and original, with no full apply', async (t) => {
  const { execute, m, env, allow, file, sha, write, calls } = fixture(t);
  m.mode = allow.mode = 'live';
  m.synthetic = allow.synthetic = false;
  env.ANNIVERSARY_TARGET = JSON.stringify(allow);
  await assert.rejects(execute('validate', true));
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    file('v.mp4'),
    '-frames:v',
    '1',
    '-threads',
    '1',
    file('p.jpg'),
  ]);
  const bytes = fs.readFileSync(file('p.jpg'));
  m.assets.push({
    id: 'p01',
    mime: 'image/jpeg',
    file: 'p.jpg',
    bytes: bytes.length,
    sha256: sha(bytes),
  });
  const slots = ['silos', 'treat', 'reminder', 'future-home'].map((id) => ({ id, text: 'Prompt' }));
  write('hunt.json', slots);
  for (const [i, slug] of ['head-spa', 'granville', 'art-gallery', 'robson', 'dinner'].entries()) {
    const videoAsset = i ? 'v0' + (i + 1) : null;
    if (i) m.assets.push({ ...m.assets[0], id: videoAsset });
    m.chapters.push({
      order: i + 2,
      slug,
      activity: ['memory', 'photo_hunt', 'memory', 'photo_recreation', 'memory'][i],
      bonus: !i,
      location: m.chapters[0].location,
      messageFile: 'copy.txt',
      videoAsset,
      ...(i === 1 ? { promptsFile: 'hunt.json' } : i === 3 ? { originalAsset: 'p01' } : {}),
    });
  }
  assert.equal((await execute('validate', true)).assets, 6);
  await assert.rejects(execute('apply', true), /synthetic/);
  write('hunt.json', slots.slice(1));
  await assert.rejects(execute('validate', true));
  assert.deepEqual(calls, []);
});
