import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { precacheIndex } from './studioPrecache.mjs';

const paths = ['assets/mixer.worker-9.js', 'assets/view-A.wasm', 'assets/nightfall-extended-5.mp3'];
const source = (file) => Buffer.from(file);
const fingerprint = (file) => 'sha256-' + createHash('sha256').update(file).digest('base64');

test('offline app includes each worker and WASM with integrity over final bytes', () => {
  const { assets, revision } = precacheIndex(paths, source);
  assert.match(revision, /^[0-9a-f]{64}$/);
  for (const entry of [...paths, 'index.html', 'follow.html', 'walls.html', 'manifest.json', 'studio.svg']) {
    assert.deepEqual(assets[entry], { size: entry.length, integrity: fingerprint(entry) });
  }
  assert.equal(assets['sw.js'], undefined);
  assert.equal(assets['studio-precache.js'], undefined);
});

test('offline revision is stable across file ordering and changes with worker, public or Vite edits', () => {
  const first = precacheIndex(paths, source);
  assert.deepEqual(precacheIndex([...paths].reverse(), source), first);
  for (const changed of ['index.html', 'studio.svg', 'sw.js', ...paths]) {
    const other = precacheIndex(paths, (file) => source(file === changed ? 'changed' : file));
    assert.notEqual(other.revision, first.revision, changed);
  }
});

test('unreviewed, empty, private and absolute resources fail the build', () => {
  for (const path of [
    'private.show.json',
    'assets/session.key',
    'assets/private.mp3',
    'secret.js',
    'assets/../../token.js',
    '../app.css',
    '/assets/patch.js',
    'assets/map.js?key=example',
    'https://example.org/plugin.js',
    'api/inventory',
    'assets/cache.worker.js.map',
  ]) {
    assert.throws(() => precacheIndex([path], source), /Review new offline resource/, path);
  }
  assert.throws(() => precacheIndex(paths, () => Buffer.alloc(0)), /Empty offline resource/);
});
