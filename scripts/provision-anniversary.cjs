#!/usr/bin/env node
/* global __dirname */
// Keep this operator-only script out of the mobile import graph.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Buffer } = require('node:buffer');
const { parseArgs, TextDecoder } = require('node:util');

const chapters = [
  ['white-rock', 'quiz'],
  ['head-spa', 'memory'],
  ['granville', 'photo_hunt'],
  ['art-gallery', 'memory'],
  ['robson', 'photo_recreation'],
  ['dinner', 'memory'],
];
const schedule = {
  timezone: 'America/Vancouver',
  releaseAt: '2026-12-20T07:00:00Z',
  dinnerAt: '2026-12-21T03:15:00Z',
};
const targetFields = ['eventId', 'runId', 'coupleId', 'participantId', 'organizerId'];
const hash = (value) => createHash('sha256').update(value).digest('hex');
const canonical = (v) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]])
        )
      : x
  );
class Validation extends Error {}
function check(condition, reason = 'Invalid manifest') {
  if (!condition) throw new Validation(reason);
}
function keys(object, allowed) {
  check(
    object &&
      Object.getPrototypeOf(object) === Object.prototype &&
      Object.keys(object).every((k) => allowed.includes(k))
  );
}
function copy(value) {
  check(
    typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= 12000 &&
      !/(:\/\/|www\.|eyJ[\w-]+\.[\w-]+\.|sb_(secret|publishable)_|----BEGIN|service_role|replace[_ ]?me|placeholder)/i.test(
        value
      ),
    'Check private copy'
  );
  return value;
}
function unique(list, min, max = min) {
  check(
    Array.isArray(list) &&
      list.length >= min &&
      list.length <= max &&
      list.every((v) => typeof v.id === 'string' && /^[a-z0-9_-]{1,40}$/.test(v.id)) &&
      new Set(list.map((v) => v.id)).size === list.length,
    'Check stable IDs or counts'
  );
}
function probe(file) {
  return JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-show_entries',
        'stream=codec_name,codec_type,height,width:format=duration',
        '-of',
        'json',
        file,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }
    )
  );
}

function validate(root, manifest, slice) {
  check(fs.realpathSync(root) === root, 'Use a private directory without symlinks');
  function local(file) {
    check(
      typeof file === 'string' && !path.isAbsolute(file) && !file.split(/[\\/]/).includes('..'),
      'Invalid private path'
    );
    const name = path.resolve(root, file);
    check(
      name.startsWith(root + path.sep) &&
        fs.realpathSync(name) === name &&
        fs.statSync(name).isFile(),
      'Invalid private file'
    );
    return name;
  }
  function text(file) {
    const name = local(file);
    check(fs.statSync(name).size <= 262144);
    return new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(name)).trim();
  }
  const m = JSON.parse(text(path.relative(root, path.resolve(manifest))));
  keys(m, [
    'schemaVersion',
    'eventKey',
    'contentRevision',
    'mode',
    'target',
    'schedule',
    'introFile',
    'chapters',
    'assets',
    'synthetic',
  ]);
  check(
    m.schemaVersion === 1 &&
      m.eventKey === 'anniversary-2026' &&
      canonical(m.schedule) === canonical(schedule)
  );
  check(
    Number.isSafeInteger(m.contentRevision) &&
      m.contentRevision > 0 &&
      m.contentRevision <= 2147483647
  );
  check(
    ['preview', 'live'].includes(m.mode) &&
      (slice === undefined ||
        (slice === 'white-rock' && m.mode === 'preview' && m.synthetic === true)),
    'Slice requires a marked synthetic preview'
  );
  const target = m.target;
  keys(target, [...targetFields, 'projectRef', 'environment']);
  check(
    typeof target.environment === 'string' &&
      typeof target.projectRef === 'string' &&
      /^[a-z0-9]{20}$/.test(target.projectRef) &&
      /^[a-z][a-z0-9-]{0,47}$/.test(target.environment)
  );
  check(
    targetFields.every(
      (key) =>
        typeof target[key] === 'string' &&
        /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(target[key]) &&
        !/^0+$/.test(target[key].replaceAll('-', ''))
    ) && new Set(targetFields.map((k) => target[k])).size === targetFields.length,
    'Invalid target IDs'
  );
  const content = { intro: copy(text(m.introFile)), chapters: {} };
  unique(m.assets, slice ? 1 : 6);
  const media = new Map();
  for (const a of m.assets) {
    keys(a, ['id', 'file', 'mime', 'sha256', 'bytes', 'durationMs', 'sender', 'description']);
    const video = a.mime === 'video/mp4';
    check(video || a.mime === 'image/jpeg', 'Invalid format');
    const file = local(a.file);
    check(
      a.bytes > 0 &&
        a.bytes <= (video ? 30 : 10) * 1024 * 1024 &&
        fs.statSync(file).size === a.bytes,
      'Check size'
    );
    const bytes = fs.readFileSync(file);
    check(hash(bytes) === a.sha256, 'Checksum mismatch');
    if (video) {
      check(bytes.toString('ascii', 4, 8) === 'ftyp', 'Invalid MP4 signature');
      const { streams, format } = probe(file);
      check(
        streams.length === 2 &&
          streams.some((s) => s.codec_name === 'aac') &&
          streams.some(
            (s) =>
              s.codec_name === 'h264' &&
              [720, 1080].includes(Math.min(s.width, s.height)) &&
              Math.max(s.width, s.height) <= 1920
          ) &&
          Number.isSafeInteger(a.durationMs) &&
          a.durationMs > 0 &&
          a.durationMs <= 240000 &&
          Math.abs(Number(format.duration) * 1000 - a.durationMs) <= 100,
        'Check H.264/AAC, dimensions and duration'
      );
    } else {
      check(
        bytes.subarray(0, 3).toString('hex') === 'ffd8ff' &&
          bytes.subarray(-2).toString('hex') === 'ffd9' &&
          probe(file).streams[0]?.codec_name === 'mjpeg',
        'Invalid JPEG'
      );
    }
    const { file: unused, ...metadata } = a;
    for (const k of ['sender', 'description']) if (k in a) copy(a[k]);
    media.set(a.id, { metadata, file });
  }
  const used = new Set();
  function reference(id, mime) {
    const a = media.get(id)?.metadata;
    check(a?.mime === mime && !used.has(id), 'Invalid media association');
    used.add(id);
    return a;
  }
  check(Array.isArray(m.chapters) && m.chapters.length === (slice ? 1 : 6), 'Missing chapters');
  m.chapters.forEach((c, i) => {
    const [slug, activity] = chapters[i];
    keys(c, [
      'slug',
      'order',
      'activity',
      'bonus',
      'location',
      'messageFile',
      'videoAsset',
      ...(i === 0
        ? ['questionsFile']
        : i === 2
          ? ['promptsFile']
          : i === 4
            ? ['originalAsset']
            : []),
    ]);
    check(c.slug === slug && c.order === i + 1 && c.activity === activity && c.bonus === (i === 1));
    keys(c.location, ['lat', 'lng', 'radiusM']);
    const { lat, lng, radiusM } = c.location;
    check(
      Number.isFinite(lat) &&
        Math.abs(lat) <= 90 &&
        Number.isFinite(lng) &&
        Math.abs(lng) <= 180 &&
        Number.isFinite(radiusM) &&
        radiusM >= 1 &&
        radiusM <= 2000,
      'Check pin'
    );
    const item = {
      order: c.order,
      bonus: c.bonus,
      location: c.location,
      message: copy(text(c.messageFile)),
    };
    if (i === 1) check(c.videoAsset === null);
    else {
      const { id, sender, description } = reference(c.videoAsset, 'video/mp4');
      item.video = { id, sender, description };
    }
    if (i === 4) item.original = reference(c.originalAsset, 'image/jpeg').id;
    if (i === 0) {
      item.questions = JSON.parse(text(c.questionsFile));
      unique(item.questions, 3, 5);
      for (const q of item.questions) {
        keys(q, ['id', 'text', 'correct', 'explanation', 'options']);
        copy(q.text);
        copy(q.explanation);
        unique(q.options, 2, 10);
        for (const o of q.options) {
          keys(o, ['id', 'text']);
          copy(o.text);
        }
        check(
          q.correct == null || q.options.some((o) => o.id === q.correct),
          'Unknown correct option'
        );
      }
    }
    if (i === 2) {
      item.prompts = JSON.parse(text(c.promptsFile));
      unique(item.prompts, 4);
      for (const p of item.prompts) {
        keys(p, ['id', 'text']);
        copy(p.text);
      }
      check(
        item.prompts
          .map((p) => p.id)
          .sort()
          .join() === 'future-home,reminder,silos,treat',
        'Check hunt slots'
      );
    }
    content.chapters[slug] = item;
  });
  check(used.size === media.size);
  const assets = [...media.values()].map((v) => v.metadata).sort((a, b) => (a.id < b.id ? -1 : 1));
  const digest = hash(canonical({ content, assets, schedule }));
  return { mode: m.mode, revision: m.contentRevision, content, media, digest, target };
}

function connect(env) {
  return require('@supabase/supabase-js').createClient(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  );
}

async function run(argv, root, env = process.env, client = connect) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      manifest: { type: 'string' },
      slice: { type: 'string' },
      'project-ref': { type: 'string' },
    },
  });
  const [command = 'validate'] = positionals;
  check(
    positionals.length <= 1 && ['validate', 'plan', 'apply'].includes(command),
    'Expected validate, plan or apply'
  );
  const { mode, revision, target, content, digest, media } = validate(
    root,
    values.manifest ?? path.join(root, 'manifest.json'),
    values.slice
  );
  const counts = {
    mode,
    revision,
    chapters: Object.keys(content.chapters).length,
    assets: media.size,
  };
  if (command === 'validate') return { action: 'valid', ...counts };
  const allow = JSON.parse(env.ANNIVERSARY_TARGET ?? 'null');
  check(
    allow &&
      canonical(allow.target) === canonical(target) &&
      allow.mode === mode &&
      allow.revision === revision &&
      values['project-ref'] === target.projectRef &&
      env.SUPABASE_URL === 'https://' + target.projectRef + '.supabase.co' &&
      !!env.SUPABASE_SERVICE_ROLE_KEY,
    'Project, target or credentials mismatch'
  );
  check(
    command !== 'apply' ||
      (values.slice === 'white-rock' && allow.synthetic === true && mode === 'preview'),
    'Only a synthetic White Rock preview may be applied'
  );
  const db = client(env);
  const { metadata: a, file } = media.get(content.chapters['white-rock'].video.id);
  async function step(p_step) {
    const { data, error } = await db.rpc('adventure_seed', {
      p_step,
      p_target: target,
      p_revision: revision,
      p_digest: digest,
      p_asset: a.id,
      p_sha256: a.sha256,
      p_bytes: a.bytes,
      p_content: p_step === 'commit' ? content : null,
      p_mode: mode,
      p_full: !values.slice,
    });
    check(
      !error && data && typeof data.ready === 'boolean',
      'Check target, policy, asset or revision'
    );
    return data;
  }
  const plan = await step('plan');
  const result = { ...counts, environment: target.environment, project: target.projectRef };
  if (command === 'plan')
    return { ...result, action: plan.ready ? 'unchanged' : plan.path ? 'resume' : 'new draft' };
  const reserved = await step('reserve');
  check(/^a\/[a-f0-9-]{36}$/.test(reserved.path), 'Invalid reservation');
  const bucket = db.storage.from('anniversary-media');
  if (!reserved.uploaded) {
    check(!reserved.ready, 'Missing committed object');
    const bytes = fs.readFileSync(file);
    check(hash(bytes) === a.sha256, 'File changed after validation');
    const { error } = await bucket.upload(reserved.path, bytes, {
      upsert: false,
      contentType: a.mime,
      cacheControl: '0',
    });
    check(!error, 'Upload interrupted. Retry the same manifest');
  }
  const { data, error } = await bucket.download(reserved.path);
  check(
    !error &&
      data &&
      data.size === a.bytes &&
      hash(Buffer.from(await data.arrayBuffer())) === a.sha256,
    'Stored object verification failed'
  );
  const committed = await step('commit');
  check(committed.ready && committed.path === reserved.path, 'Draft not confirmed');
  const receipt = { ...result, target, digest, asset: committed.id, path: committed.path };
  const name = path.join(root, 'receipt-' + target.runId + '-' + revision + '.json');
  const tmp = name + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(receipt) + '\n', { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, name);
  return { ...result, action: reserved.ready ? 'unchanged' : 'draft committed' };
}
module.exports = { run };
if (require.main === module) {
  const root = path.resolve(__dirname, '../.private/anniversary-2026');
  run(process.argv.slice(2), root)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(
        error instanceof Validation
          ? error.message
          : 'Check private files, JSON, ffprobe, flags and backend access'
      );
      process.exitCode = 1;
    });
}
