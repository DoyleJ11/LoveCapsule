/* global structuredClone */
const { Blob, Buffer } = require('node:buffer');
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
  return { m, env, execute, calls, write, file, sha, allow, root };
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

test('restricts nested manifests to private files and refuses partial live or foreign credentials', async (t) => {
  const { m, root, file, write, env, execute } = fixture(t);
  m.mode = 'live';
  await assert.rejects(execute('validate', true));
  m.mode = 'preview';
  write('manifest.json', m);
  const args = ['plan', '--slice', 'white-rock', '--project-ref', m.target.projectRef];
  const claims = Buffer.from(JSON.stringify({ role: 'service_role', ref: 'wrong' })).toString(
    'base64url'
  );
  await assert.rejects(
    run(args, root, { ...env, SUPABASE_SERVICE_ROLE_KEY: 'test.' + claims + '.test' }),
    /Credential target/
  );
  fs.mkdirSync(file('draft'));
  const pathToManifest = file('draft/manifest.json');
  fs.renameSync(file('manifest.json'), pathToManifest);
  const nested = () =>
    run(['validate', '--slice', 'white-rock', '--manifest', pathToManifest], root, env);
  await assert.rejects(nested());
  for (const name of ['v.mp4', 'copy.txt', 'quiz.json'])
    fs.renameSync(file(name), file('draft/' + name));
  assert.equal((await nested()).action, 'valid');
});

function fullFixture(t) {
  const base = fixture(t);
  const { m, env, allow, file, sha, write, calls, root } = base;
  m.mode = allow.mode = 'live';
  m.synthetic = allow.synthetic = false;
  env.ANNIVERSARY_TARGET = JSON.stringify(allow);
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
    description: 'Original test photo',
    mime: 'image/jpeg',
    file: 'p.jpg',
    bytes: bytes.length,
    sha256: sha(bytes),
  });
  const prompts = [
    { id: 'silos', text: 'Find the colorful giant silos.' },
    { id: 'reminder', text: 'Find something that reminds you of Jack.' },
    { id: 'future-home', text: 'Find something for our future home.' },
    { id: 'treat', text: 'Find a little treat to share.' },
  ];
  write('hunt.json', prompts);
  for (const [i, slug] of ['head-spa', 'granville', 'art-gallery', 'robson', 'dinner'].entries()) {
    const videoAsset = i ? 'v0' + (i + 1) : null;
    if (i) {
      const dest = videoAsset + '.mp4';
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-i',
        file('v.mp4'),
        '-c',
        'copy',
        '-metadata',
        'title=Test ' + i,
        file(dest),
      ]);
      const b = fs.readFileSync(file(dest));
      m.assets.push({
        ...m.assets[0],
        id: videoAsset,
        file: dest,
        bytes: b.length,
        sha256: sha(b),
        sender: 'Test ' + i,
      });
    }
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
  m.chapters[5].letterFile = 'letter.txt';
  write('letter.txt', 'Synthetic ending');
  const objects = new Map(),
    reservations = {};
  let digest,
    ready = false,
    interrupted = false;
  const db = {
    async rpc(name, args) {
      assert.equal(name, 'adventure_import');
      const { p_step: step, p_digest, p_assets, p_content } = args;
      calls.push(step);
      assert.equal(args.p_mode, m.mode);
      if (step !== 'plan') assert.equal(args.p_allow_live, m.mode === 'live');
      assert.equal(p_content.chapters.robson.originalDescription, 'Original test photo');
      assert.equal(
        p_content.chapters.dinner.video.letter,
        fs.readFileSync(file('letter.txt'), 'utf8')
      );
      assert.equal(p_content.chapters['head-spa'].video, undefined);
      if (m.chapters[2].mapHint) {
        assert.equal(p_content.chapters.granville.mapHint, 'Look around');
        assert.equal(p_content.chapters.granville.pageTitle, 'Four memories');
        assert.deepEqual(p_content.chapters.granville.prompts[0], {
          id: 'silos',
          text: 'A different task',
        });
      }
      assert.equal(Object.keys(p_assets).length, 6);
      if (digest && digest !== p_digest) return { error: true };
      if (step === 'reserve') {
        digest = p_digest;
        for (const slot of Object.keys(p_assets))
          reservations[slot] ??= { id: randomUUID(), path: 'a/' + randomUUID() };
      }
      if (step === 'commit') {
        assert.equal(objects.size, 6);
        ready = true;
      }
      return {
        data: {
          ready,
          assets: Object.fromEntries(
            Object.keys(p_assets).map((k) => [
              k,
              {
                ...reservations[k],
                uploaded: objects.has(reservations[k]?.path),
              },
            ])
          ),
        },
      };
    },
    storage: {
      from(name) {
        assert.equal(name, 'anniversary-media');
        return {
          async upload(key, bytes, options) {
            assert.equal(options.upsert, false);
            assert.ok(!objects.has(key));
            const asset = m.assets.find((a) => a.sha256 === sha(bytes));
            assert.equal(options.contentType, asset.mime);
            objects.set(key, new Blob([bytes]));
            calls.push('upload');
            if (objects.size === 3 && !interrupted) {
              interrupted = true;
              return { error: true };
            }
            return { error: null };
          },
          async download(key) {
            return { data: objects.get(key) };
          },
        };
      },
    },
  };
  function full(command, ...flags) {
    write('manifest.json', m);
    return run([command, '--project-ref', m.target.projectRef, ...flags], root, env, () => db);
  }
  return { ...base, full, objects, prompts };
}

test('full live requires an explicit flag, resumes after three uploads and verifies even a no-op', async (t) => {
  const { full, m, calls, write, file, objects } = fullFixture(t);
  assert.equal((await full('validate')).assets, 6);
  await assert.rejects(full('apply'), /allow-live/);
  assert.deepEqual(calls, []);
  assert.equal((await full('plan')).uploads, 6);
  assert.deepEqual(calls, ['plan']);
  await assert.rejects(full('apply', '--allow-live'), /interrupted/);
  assert.equal(objects.size, 3);
  assert.ok(!calls.includes('commit'));
  assert.equal((await full('plan')).uploads, 3);
  write('letter.txt', 'Different draft');
  await assert.rejects(full('apply', '--allow-live'), /revision/);
  write('letter.txt', 'Synthetic ending');
  const result = await full('apply', '--allow-live');
  assert.equal(result.action, 'draft committed');
  assert.equal(objects.size, 6);
  assert.doesNotMatch(JSON.stringify(result), /Synthetic|Original|a\/|@/);
  const receipt = file('receipt-' + m.target.runId + '-1.json');
  assert.equal(JSON.parse(fs.readFileSync(receipt)).objects.length, 6);
  assert.equal(fs.statSync(receipt).mode & 0o077, 0);
  const before = calls.length;
  assert.equal((await full('apply', '--allow-live')).action, 'unchanged');
  assert.deepEqual(calls.slice(before), ['plan']);
  assert.equal(calls.filter((x) => x === 'upload').length, 6);
  const [key, blob] = objects.entries().next().value;
  objects.set(key, new Blob([new Uint8Array(blob.size)]));
  await assert.rejects(full('apply', '--allow-live'), /verification/);
  assert.equal(calls.filter((x) => x === 'commit').length, 1);
});

test('full preview validates associations, stable prompt slots and target before any upload', async (t) => {
  const { m, env, allow, full, calls, write, prompts } = fullFixture(t);
  m.mode = 'preview';
  await assert.rejects(full('apply'), /mismatch/);
  allow.mode = 'preview';
  env.ANNIVERSARY_TARGET = JSON.stringify(allow);
  const orig = structuredClone(m);
  for (const change of [
    (x) => x.chapters.pop(),
    (x) => x.assets.pop(),
    (x) => (x.chapters[1].videoAsset = 'v01'),
    (x) => (x.chapters[4].originalAsset = 'v02'),
    (x) => (x.chapters[5].videoAsset = 'v04'),
    (x) => (x.chapters[3].location.radiusM = 0),
    (x) => (x.schedule.timezone = 'America/Los_Angeles'),
    (x) => (x.assets[1].description = 'https://bad.invalid'),
    (x) => (x.chapters[2].order = 5),
    (x) => (x.assets[2].durationMs = 99999),
    (x) => (x.chapters[5].messageFile = '../copy.txt'),
    (x) => (x.assets[2].file = x.assets[1].file),
    (x) => (x.assets[2] = { ...x.assets[0], id: x.assets[2].id }),
  ]) {
    Object.assign(m, structuredClone(orig));
    change(m);
    await assert.rejects(full('apply'));
  }
  Object.assign(m, orig);
  for (const invalid of [
    prompts.slice(1),
    [prompts[0], ...prompts.slice(0, 3)],
    [{ ...prompts[0], id: 'unexpected' }, ...prompts.slice(1)],
    [{ ...prompts[0], text: '   ' }, ...prompts.slice(1)],
    [{ ...prompts[0], text: 'https://example.org' }, ...prompts.slice(1)],
  ]) {
    write('hunt.json', invalid);
    await assert.rejects(full('apply'));
  }
  assert.deepEqual(calls, []);
  m.chapters[2].mapHint = 'Look around';
  m.chapters[2].pageTitle = 'Four memories';
  write('hunt.json', [{ ...prompts[0], text: 'A different task' }, ...prompts.slice(1)].reverse());
  await assert.rejects(full('apply'), /interrupted/);
  assert.equal((await full('apply')).action, 'draft committed');
  assert.equal((await full('plan')).action, 'unchanged');
  await assert.rejects(full('publish'), /Expected/);
});
