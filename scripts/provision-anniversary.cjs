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
const hunt = {
  silos: 'Find the colorful giant silos.',
  reminder: 'Find something that reminds you of Jack.',
  'future-home': 'Find something for our future home.',
  treat: 'Find a little treat to share.',
};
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
  const base = path.dirname(path.resolve(manifest));
  function local(file) {
    check(
      typeof file === 'string' && !path.isAbsolute(file) && !file.split(/[\\/]/).includes('..'),
      'Invalid private path'
    );
    const name = path.resolve(base, file);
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
  const m = JSON.parse(text(path.basename(manifest)));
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
  check(m.synthetic === undefined || typeof m.synthetic === 'boolean');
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
  check(new Set(m.assets.map((a) => a.sha256)).size === m.assets.length, 'Duplicate asset bytes');
  const media = new Map();
  for (const a of m.assets) {
    keys(a, ['id', 'file', 'mime', 'sha256', 'bytes', 'durationMs', 'sender', 'description']);
    const video = a.mime === 'video/mp4';
    check(video || (!('sender' in a) && !('durationMs' in a)), 'Invalid original metadata');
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
      ...(i === 5 ? ['letterFile'] : []),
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
    if (i === 4) {
      const original = reference(c.originalAsset, 'image/jpeg');
      item.original = original.id;
      if (original.description) item.originalDescription = original.description;
    }
    if (i === 5 && 'letterFile' in c) item.video.letter = copy(text(c.letterFile));
    if (i === 0) {
      item.questions = JSON.parse(text(c.questionsFile));
      unique(item.questions, 3, 5);
      for (const q of item.questions) {
        keys(q, ['id', 'text', 'correct', 'explanation', 'options']);
        copy(q.text);
        copy(q.explanation);
        unique(q.options, 2, 4);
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
        check(p.text === hunt[p.id] && Object.hasOwn(hunt, p.id), 'Check exact hunt prompts');
      }
      item.prompts = Object.entries(hunt).map(([id, text]) => ({ id, text }));
    }
    content.chapters[slug] = item;
  });
  check(used.size === media.size);
  const assets = [...media.values()].map((v) => v.metadata).sort((a, b) => (a.id < b.id ? -1 : 1));
  const digest = hash(canonical({ content, assets, schedule }));
  return {
    synthetic: m.synthetic === true,
    mode: m.mode,
    revision: m.contentRevision,
    content,
    media,
    digest,
    target,
  };
}

function connect(env) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  // The gateway verifies signatures. Reject an accidentally copied legacy key
  // for another project before even sending a request to the configured host.
  if (!key.startsWith('sb_secret_')) {
    const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url'));
    check(
      claims.role === 'service_role' &&
        env.SUPABASE_URL === 'https://' + claims.ref + '.supabase.co',
      'Credential target mismatch'
    );
  }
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
      'allow-live': { type: 'boolean' },
    },
  });
  const [command = 'validate'] = positionals;
  check(
    positionals.length <= 1 && ['validate', 'plan', 'apply'].includes(command),
    'Expected validate, plan or apply'
  );
  const { mode, revision, target, content, digest, media, synthetic } = validate(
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
      allow.synthetic === synthetic &&
      values['project-ref'] === target.projectRef &&
      env.SUPABASE_URL === 'https://' + target.projectRef + '.supabase.co' &&
      !!env.SUPABASE_SERVICE_ROLE_KEY,
    'Project, target or credentials mismatch'
  );
  if (command === 'apply' && mode === 'live')
    check(values['allow-live'] === true, 'Live apply requires --allow-live');
  const db = client(env);
  // The private receipt and upload loop are shared with the early preview slice.
  // Only that slice uses the original single-asset RPC.
  const specs = Object.fromEntries(
    [...media].map(
      ([
        id,
        {
          metadata: { mime, bytes, sha256 },
        },
      ]) => [id, { mime, bytes, sha256 }]
    )
  );
  const first = content.chapters['white-rock'].video.id;
  async function step(p_step) {
    const args = { p_step, p_target: target, p_revision: revision, p_digest: digest, p_mode: mode };
    const { data, error } = values.slice
      ? await db.rpc('adventure_seed', {
          ...args,
          p_asset: first,
          p_bytes: specs[first].bytes,
          p_sha256: specs[first].sha256,
          p_content: p_step === 'commit' ? content : null,
          p_full: false,
        })
      : await db.rpc('adventure_import', {
          ...args,
          p_assets: specs,
          p_content: content,
          p_allow_live: command === 'apply' && mode === 'live' && values['allow-live'] === true,
        });
    check(!error && typeof data?.ready === 'boolean', 'Check target, policy, asset or revision');
    const assets = values.slice ? { [first]: data } : data.assets;
    check(assets && Object.keys(assets).length === media.size, 'Incomplete reservation');
    const paths = new Set();
    for (const id of media.keys()) {
      const item = assets[id];
      check(item && typeof item.uploaded === 'boolean', 'Incomplete inventory');
      if (p_step === 'plan' && !data.ready && !item.path && !item.uploaded) continue;
      check(
        /^a\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item.path) &&
          /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item.id) &&
          !paths.has(item.path),
        'Invalid reservation'
      );
      check(!data.ready || item.uploaded, 'Missing committed object');
      paths.add(item.path);
    }
    return { ready: data.ready, assets, reserved: paths.size };
  }
  const plan = await step('plan');
  const result = { ...counts, environment: target.environment, project: target.projectRef };
  if (command === 'plan')
    return {
      ...result,
      action: plan.ready ? 'unchanged' : plan.reserved ? 'resume' : 'new draft',
      uploads: [...media.keys()].filter((id) => !plan.assets[id].uploaded).length,
    };
  const reserved = plan.ready ? plan : await step('reserve');
  const bucket = db.storage.from('anniversary-media');
  const objects = [];
  for (const [slot, { metadata: a, file }] of media) {
    const asset = reserved.assets[slot];
    if (!asset.uploaded) {
      check(fs.realpathSync(file) === file, 'Invalid private file');
      const bytes = fs.readFileSync(file);
      check(hash(bytes) === a.sha256, 'File changed after validation');
      const { error } = await bucket.upload(asset.path, bytes, {
        upsert: false,
        contentType: a.mime,
        cacheControl: '0',
      });
      check(!error, 'Upload interrupted. Retry the same manifest');
    }
    // Metadata alone cannot distinguish a lost upload response from corrupt bytes.
    const { data, error } = await bucket.download(asset.path);
    check(
      !error &&
        data &&
        data.size === a.bytes &&
        hash(Buffer.from(await data.arrayBuffer())) === a.sha256,
      'Stored object verification failed'
    );
    objects.push({ slot, id: asset.id, path: asset.path, sha256: a.sha256 });
  }
  const committed = reserved.ready ? reserved : await step('commit');
  check(
    committed.ready &&
      objects.every(
        (a) => committed.assets[a.slot].path === a.path && committed.assets[a.slot].id === a.id
      ),
    'Draft not confirmed'
  );
  const receipt = { ...result, target, digest, objects };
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
