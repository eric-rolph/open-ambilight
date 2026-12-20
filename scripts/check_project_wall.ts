// Local partner for check_project_wall.py. No playback service, audio or devices.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { importBundle, productionZip, readBundle } from '../src/studio/bundle';
import { productionNightfall } from '../src/studio/nightfallRig';
import { bindWall, projectWall } from '../src/studio/projectWall';
import { outputFrame, playbackCore } from '../src/studio/playbackClock';
import { serializeNative } from '../src/studio/fixtureStorage';
import { validateShow } from '../src/studio/model';
import { createShow } from '../src/studio/presets';
import { clubEdit } from '../src/walls/director';
import { flashes } from '../src/walls/score';
import { readTimeline } from '../src/walls/interchange';

async function check() {
  const [, , action, folder] = process.argv;
  const zip = join(folder, 'production.zip');
  if (action === 'export') {
    const show = productionNightfall(false, 'redrocks');
    const scenes = clubEdit();
    for (let i = 1; i <= 6; i++) Object.assign(scenes[i * 3], {
      pinned: true, slot: i, inPoint: i * 3.099, transition: 'dip',
    });
    show.wallScore = bindWall(show, {
      format: 'open-ambilight/walls-1', scenes, mesh: true, mask: 2,
      blend: 3, fit: 2, mix: 70, events: flashes,
    });
    writeFileSync(zip, productionZip(show));
    return;
  }
  assert.equal(action, 'return');
  const loaded = await readBundle(new Blob([readFileSync(zip)]));
  const show = importBundle(createShow('blank'), loaded);
  const text = readFileSync(join(folder, 'return.otio'), 'utf8');
  const { music, duration } = show.wallScore!;
  const timeline = readTimeline(text, music, duration);
  assert(timeline.native);
  const revised = validateShow(JSON.parse(serializeNative({ ...show, wallScore: bindWall(show, timeline.score) })));
  const score = projectWall(revised)!;
  assert.equal(score.scenes[1].name, 'Skyline return');
  assert.equal(score.scenes[1].pinned, false);
  assert.equal(show.fixtures.length, 400);
  delete show.wallScore;
  const [bare, withWall] = [show, revised].map(s => playbackCore({
    mode: 'timeline', audio: 'clock', measured: true, rate: 40, sensitivity: 1, show: s,
  }));
  assert.equal(bare.patch.universes.length, 101);
  const hash = createHash('sha256');
  bare.command('go', 0);
  withWall.command('go', 0);
  const seen = new Set<number>();
  let frames = 0, changes = 0;
  let a: Uint8Array<ArrayBuffer> | undefined, b: Uint8Array<ArrayBuffer> | undefined;
  let previous: Uint8Array | undefined;
  for (let ms = 0; ms < duration * 1000; ms += 25) {
    a = outputFrame(bare, ms, a);
    b = outputFrame(withWall, ms, b);
    const status = withWall.status();
    assert.equal(status.blackout, false);
    assert.equal(status.state, 'playing');
    assert(Math.abs(status.time - ms / 1000) < 1e-8);
    seen.add(status.cue);
    assert.equal(Buffer.compare(a, b), 0, 'Unexpected output difference at ' + ms + ' ms');
    if (frames && Buffer.compare(previous!, a)) changes++;
    previous ??= new Uint8Array(a.length);
    previous.set(a);
    hash.update(a);
    frames++;
  }
  assert.equal(seen.size, show.cues.length);
  assert(changes > seen.size);
  assert.equal(frames, Math.ceil(duration * 40));
  const report = {
    fixtures: show.fixtures.length, universes: bare.patch.universes.length,
    cues: seen.size, frames, changes, sha256: hash.digest('hex'),
  };
  console.log(JSON.stringify({ score, report }));
}
check().catch(error => { console.error(error); process.exitCode = 1; });
