/** node scripts/profile_playback.mjs <nightfall_return directory> [--frames N] [--alloc | --cpu]
 * Offline throughput probe. Only the repository's built renderer runs. Neither
 * the synthetic frame labels nor inspector timings qualify a live deadline.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { join } from 'node:path';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const usage = 'Expected a Nightfall rehearsal directory, optional --frames N and at most one of --alloc or --cpu';

function summarize(profile, allocations) {
  const weights = new Map();
  const label = frame => (frame.functionName || '(anonymous)') + ':' + (frame.lineNumber + 1);
  function visit(node, caller) {
    const site = label(node.callFrame) + (caller ? ' from ' + label(caller) : '');
    const value = allocations ? node.selfSize : node.hitCount;
    if (value) weights.set(site, (weights.get(site) ?? 0) + value);
    if (allocations) for (const child of node.children) visit(child, node.callFrame);
  }
  if (allocations) visit(profile.head);
  else for (const node of profile.nodes) visit(node);
  return {
    unit: allocations ? 'estimated allocated bytes' : 'CPU samples',
    interval: allocations ? '32768 bytes' : '500 microseconds',
    total: [...weights.values()].reduce((a, b) => a + b, 0),
    top: [...weights].sort((a, b) => b[1] - a[1]).slice(0, 32).map(([site, value]) => ({ site, value })),
  };
}

async function main() {
  const { positionals, values, tokens } = parseArgs({
    allowPositionals: true, tokens: true,
    options: { frames: { type: 'string' }, cpu: { type: 'boolean' }, alloc: { type: 'boolean' } },
  });
  assert(positionals.length === 1 && !(values.cpu && values.alloc) &&
    tokens.filter(t => t.kind === 'option').length === Object.keys(values).length, usage);
  const mode = values.alloc ? 'alloc' : values.cpu ? 'cpu' : 'measure';
  const read = name => readFileSync(join(positionals[0], name));
  const approved = read('approved.show.json');
  const show = JSON.parse(approved);
  const { fixtures, channels, universes, approvedSha256, playback: ref } = JSON.parse(read('rehearsal.json'));
  if (approvedSha256 !== undefined) assert.equal(approvedSha256, sha(approved), 'Approved show changed');
  assert.deepEqual([fixtures, channels, universes], [399, 40393, 101]);
  assert.equal(show.duration, 182.72);
  assert.equal(show.beatSha256, '4ce2670476d068d7249cf74d9dcea963215c1938d254293cf46d28c41be9fb55');
  assert.equal(show.fixtures[0].enabled, false);
  assert.equal(show.fixtures[0].personality?.catalog, 'rivale-42');
  const full = Math.ceil(show.duration * 40);
  assert(ref.frames === full || ref.frames === 641, 'Expected a full rehearsal or the 16 second probe');
  const frames = Number(values.frames ?? ref.frames);
  assert(Number.isInteger(frames) && frames >= 1 && frames <= ref.frames &&
    (values.frames === undefined || String(frames) === values.frames), 'Use --frames 1 to ' + ref.frames);

  const archive = readFileSync(new URL('../dist/Open-Ambilight-Player.zip', import.meta.url));
  const runtime = unzipSync(archive, { filter: entry => entry.name === 'playerRuntime.mjs' })['playerRuntime.mjs'];
  assert(runtime, 'Rebuild the player bundle first');
  const { PlayerRenderer, buildPatch, cueAt } =
    await import('data:text/javascript;base64,' + Buffer.from(runtime).toString('base64'));
  const patch = buildPatch(show.fixtures);
  assert(patch.valid);
  assert.deepEqual([patch.rows.length, patch.channels, patch.universes.length], [fixtures, channels, universes]);
  // Blank bins supply only the required dimensions. The matching recording
  // identity selects the measured analysis already in the player bundle.
  const bins = new Uint8Array(full * 256);
  const init = () => new PlayerRenderer({ show, mode: 'timeline', audio: 'recording', sensitivity: 1 }, bins);
  const go = { action: 'go' };
  const warm = init();
  for (let i = 0; i < 100; i++) warm.sample(i * 25, i ? undefined : go);
  const renderer = init(), hash = createHash('sha256'), cues = new Set();
  const times = new Float64Array(frames);
  const events = [];
  const observer = new PerformanceObserver(list => events.push(...list.getEntries()));
  const api = mode === 'measure' ? undefined : new Session();
  const allocations = mode === 'alloc';
  let start, end, cpu, profile;
  try {
    api?.connect();
    if (allocations) await api.post('HeapProfiler.startSampling', {
      samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
    });
    if (mode === 'cpu') {
      await api.post('Profiler.enable');
      await api.post('Profiler.setSamplingInterval', { interval: 500 });
      await api.post('Profiler.start');
    }
    observer.observe({ entryTypes: ['gc'] });
    const baseline = process.threadCpuUsage?.();
    start = performance.now();
    for (let i = 0; i < frames; i++) {
      const t = performance.now();
      const { packet, status, error } = renderer.sample(i * 25, i ? undefined : go);
      times[i] = performance.now() - t;
      assert.equal(error, undefined);
      assert.equal(status.state, 'playing');
      assert.equal(status.blackout, false);
      assert.equal(status.time, i / 40);
      assert.equal(status.cue, cueAt(show.cues, i / 40) + 1);
      assert(packet.length >= 52 && packet.subarray(10, 52).every(v => v === 0), 'Muted fixture emitted data');
      cues.add(status.cue);
      hash.update(packet);
    }
    end = performance.now();
    cpu = process.threadCpuUsage?.(baseline);
    if (api) ({ profile } = await api.post(allocations ? 'HeapProfiler.stopSampling' : 'Profiler.stop'));
    await setImmediate();
    await setImmediate();
    events.push(...observer.takeRecords());
  } finally {
    api?.disconnect();
    observer.disconnect();
  }
  const playback = { frames, cues: cues.size, throughSeconds: (frames - 1) / 40, sha256: hash.digest('hex') };
  const checked = frames === ref.frames;
  if (checked) {
    assert.deepEqual(playback, ref, 'Rehearsal digest or coverage mismatch');
    assert.equal(cues.size, frames === full ? show.cues.length : 3);
  }
  times.sort();
  const gc = events.filter(e => e.startTime >= start && e.startTime < end);
  return {
    scope: 'Offline renderer with synthetic labels. No physical output or timing qualification.',
    node: process.version, mode, runtimeSha256: sha(runtime), approvedSha256: sha(approved),
    fixtures, channels, universes, playback, referenceFrames: ref.frames,
    referenceMatched: checked ? true : null, fullSong: frames === full, warmupFrames: 100,
    loopMs: end - start, threadCpuMs: cpu ? (cpu.user + cpu.system) / 1000 : null,
    gcEvents: gc.length, gcEventMs: gc.reduce((ms, e) => ms + e.duration, 0),
    renderMs: { p50: times[Math.floor(frames * .5)], p99: times[Math.floor(frames * .99)],
      peak: times[frames - 1], over25ms: times.filter(x => x > 25).length },
    profile: profile && summarize(profile, allocations),
  };
}

main().then(report => console.log(JSON.stringify(report))).catch(error => {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
