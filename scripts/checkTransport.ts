/** TypeScript side of scripts/check_transport.py. Files only, no live output. */
import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { checkRouteHandshake, parseRoutePlan, routeCoverage } from '../src/studio/dmxRoutes';
import { decodeConsole, paintConsole } from '../src/studio/consoleInput';
import { productionNightfall } from '../src/studio/nightfallRig';
import { recordingAnalysis } from '../src/studio/nightfallRecording';
import { PlayerCore } from '../src/studio/playerCore';
import { encodeDmx } from '../src/studio/patch';
import type { Frame } from '../src/studio/engine';

const [task, path] = process.argv.slice(2);
const read = (name: string) => JSON.parse(readFileSync(path + '/' + name + '.json', 'utf8'));
const write = (name: string, value: unknown) =>
  writeFileSync(path + '/' + name + '.json', JSON.stringify(value));
const show = productionNightfall(false, 'redrocks');
const player = new PlayerCore(show, 'timeline', (t) => recordingAnalysis(t, 1));
const patch = player.patch;
const plan = parseRoutePlan(JSON.stringify(read('routes')));
const coverage = routeCoverage(plan, patch.universes);
if (
  patch.universes.length !== 101 ||
  patch.rows.length !== 400 ||
  !patch.valid ||
  coverage.missing.length ||
  coverage.mirrored.length !== 101 ||
  coverage.packets !== 202
)
  throw Error('Expected two complete routes across the 101-universe touring layout.');

// Disconnect is a different operation from operator blackout. The VL3600
// parks each inactive drive at index midpoint during a commanded blackout.
// A disconnect must drop the entire selector/drive triplet. Assert the
// factory chart offsets directly, independently of the bridge hold mask.
function releaseFrame(frame: Frame) {
  const release = encodeDmx(patch, frame.rgb, true, frame.aim);
  let banks = 0;
  for (const row of patch.rows) {
    if (row.custom?.mode.catalog !== 'vl3600-54') continue;
    const base = row.spans[0].offset;
    for (const [channel, limit] of [[20,40],[24,79],[38,10],[41,10]]) {
      const i = base + channel - 1;
      if (release[i] > limit || release[i+1] !== 127 || release[i+2] !== 255)
        throw Error('Unexpected Nightfall blackout on VL3600 channel ' + channel + '.');
      release.fill(0,i,i+3);
      banks++;
    }
  }
  if (banks !== 48*4) throw Error('Expected four VL3600 drives on each of 48 fixtures.');
  return release;
}

if (task === 'full') {
  // Store one fixed-size player record at a time. Keep only cue metadata
  // and the last independently encoded dark frame for release checks.
  const fd = openSync(path + '/frames.oad', 'wx');
  const rows = [];
  let bytes = 0,
    frames = 0;
  player.command('go', 0);
  try {
    for (let ms = 0; ms < show.duration * 1000; ms += 25) {
      const frame = player.tick(ms);
      const data = encodeDmx(patch, frame.rgb, false, frame.aim);
      if (!bytes) bytes = data.length;
      if (data.length !== bytes || writeSync(fd, data) !== bytes) throw Error('Incomplete player record.');
      if (player.status().cue === rows.length + 1) {
        rows.push({ name: show.cues[rows.length].name, ms });
      }
      frames++;
      if (ms + 25 >= show.duration * 1000)
        writeFileSync(path + '/dark.oad', releaseFrame(frame));
    }
  } finally {
    closeSync(fd);
  }
  if (rows.length !== show.cues.length) throw Error('Continuous run missed a cue.');
  write('samples', {
    plan,
    coverage,
    fixtures: patch.rows.length,
    slots: patch.channels,
    rows,
    frames,
    bytes,
  });
} else if (task === 'encode') {
  const rows = [];
  player.command('go', 0);
  for (const [index, cue] of show.cues.entries()) {
    const end = show.cues[index + 1]?.time ?? show.duration;
    const t = Math.round((cue.time + end) * 20) * 25;
    const frame = player.tick(t);
    if (player.status().cue !== index + 1) throw Error('Unexpected player cue.');
    const data = encodeDmx(patch, frame.rgb, false, frame.aim);
    const dark = releaseFrame(frame);
    rows.push({
      name: cue.name,
      ms: t,
      data: Buffer.from(data).toString('base64'),
      dark: Buffer.from(dark).toString('base64'),
    });
  }
  write('samples', { plan, coverage, fixtures: patch.rows.length, slots: patch.channels, rows });
} else if (task === 'verify') {
  const { handshake, pairs, full } = read('snapshots');
  checkRouteHandshake(handshake.version, handshake.routePlan, plan, patch.universes, handshake);
  const neutral = { ...show, master: 1, levels: { ...show.levels } };
  for (const f of show.fixtures) neutral.levels[f.group] = 1;
  const decode = (text: string, protocol: string) => {
    const snapshot = decodeConsole(Buffer.from(text, 'base64'), 0);
    if (snapshot.records.size !== 101 || snapshot.protocol !== protocol)
      throw Error('Incorrect console inventory.');
    const frame: Frame = { rgb: new Map(), aim: new Map() };
    paintConsole(frame, snapshot, 0, patch, neutral);
    return frame;
  };
  let largestError = 0;
  if (pairs.length !== show.cues.length) throw Error('Missing a returned cue.');
  player.command('go', 0);
  let next = 0;
  for (const { ms, art, sacn } of pairs) {
    if (full) for (; next < ms; next += 25) player.tick(next);
    const source = player.tick(ms);
    next = ms + 25;
    if (source.rgb.size !== 400) throw Error('Player output is missing fixtures.');
    const a = decode(art, 'Art-Net');
    const b = decode(sacn, 'sACN');
    for (const [id, rgb] of source.rgb) {
      const left = a.rgb.get(id),
        right = b.rgb.get(id);
      if (
        !left ||
        !right ||
        left.length !== rgb.length ||
        right.length !== rgb.length ||
        JSON.stringify(a.aim.get(id)) !== JSON.stringify(b.aim.get(id))
      )
        throw Error('Returned fixture mismatch.');
      for (let i = 0; i < rgb.length; i++) {
        if (left[i] !== right[i]) throw Error('Returned RGB mismatch between protocols.');
        largestError = Math.max(largestError, Math.abs(left[i] - rgb[i]));
      }
    }
  }
  if (largestError > 2) throw Error('Returned color differs from player by ' + largestError + ' levels.');
  write('decoded', { largestRgbError: largestError, snapshots: pairs.length * 2, handshake: true });
} else throw Error('Use scripts/check_transport.py.');
