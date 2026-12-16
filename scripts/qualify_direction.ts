/** Files and simulated frames only. See docs/director-qualification.md. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMPTY_AUDIO_ANALYSIS } from '../src/driver/audioReactive';
import {
  activeRoles,
  initialDirection,
  musicScore,
  stageMap,
  styles,
  validateConcept,
  type Style,
} from '../src/studio/score';
import { fitGenerated, gaps, inventory, layerUnits } from '../src/studio/equipment';
import { validateShow, type Show } from '../src/studio/model';
import { productionNightfall } from '../src/studio/nightfallRig';
import { recordingAnalysis, recordingHash, recordingMap } from '../src/studio/nightfallRecording';
import { encodeDmx } from '../src/studio/patch';
import { PlayerCore } from '../src/studio/playerCore';
import { createShow } from '../src/studio/presets';
import { SongAnalyzer } from '../src/studio/songScan.worker';
import { studyBrief } from '../src/studio/stemStudy';
import { directionReview } from '../src/studio/directionReview';
import type { Moment, SongMap } from '../src/studio/songScan';

const [task, dir] = process.argv.slice(2);
const input = JSON.parse(readFileSync(0, 'utf8'));
const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const brief =
  'Keep the opening spare. Build a recognizable color and movement motif. Withhold the full rig before the bass returns. Transform the motif for a vivid final release.';
function material(id: string) {
  if (id === 'nightfall' || id === 'mix')
    return {
      map: recordingMap(id === 'nightfall'),
      source: productionNightfall(false, 'redrocks'),
      track: 'Nightfall',
      style: 'prism' as Style,
      brief,
      digest: recordingHash,
    };
  const theatre = id === 'theatre';
  assert(theatre || id === 'strip');
  const { rate, channels, digest } = input.audio[id];
  const bytes = readFileSync(join(dir, id + '.pcm'));
  assert(channels === 2 && bytes.length % 4 === 0 && hash(bytes) === digest);
  const length = bytes.length / 4;
  const scan = new SongAnalyzer(rate, length);
  const left = new Float32Array(length),
    right = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    left[i] = bytes.readInt16LE(4 * i) / 32768;
    right[i] = bytes.readInt16LE(4 * i + 2) / 32768;
  }
  scan.push(left, right);
  return {
    map: scan.finish(),
    source: createShow(theatre ? 'theatre' : 'strip120'),
    track: theatre ? 'Tidal Switch' : 'Solar Relay',
    style: (theatre ? 'velvet' : 'candy') as Style,
    brief: theatre
      ? 'Begin with warm, intimate pools. Follow the phrasing with a slow handoff. Leave darkness around the solo and end gently.'
      : 'A colorful relay across a single strip. Use the beat to pass the pulse down the line. Save the spectrum for a bright payoff.',
    digest,
  };
}

function context(id: string) {
  const { map, source, style, track, brief, digest } = material(id);
  const roles = activeRoles(source.fixtures);
  const request = {
    track,
    style: styles[style],
    roles,
    live: false,
    variation: 1,
    brief: brief + (map.study ? studyBrief(map.study) : ''),
    equipment: inventory(source.fixtures).byGroup,
    bpm: map.bpm,
    moments: map.moments.slice(0, 90),
  };
  const fixtures = source.fixtures.map(({ x, y, depth }) => ({
    x,
    y,
    depth: depth ?? 0.5,
  }));
  return {
    id,
    brief,
    digest,
    mapHash: hash(JSON.stringify(map)),
    fixtures,
    duration: map.duration,
    moments: map.moments,
    request,
    style,
    bpm: map.bpm,
    hitCount: map.hits?.length ?? 0,
    analysis: map.study
      ? 'bundled stems and measured grid'
      : id === 'mix'
        ? 'bundled mix and measured grid'
        : 'PCM scanner',
  };
}

// For private rehearsal files the scan has section bands and transient times,
// not the frame-by-frame spectral stream available in the bundled production.
function reading(map: SongMap, time: number, m: Moment) {
  const beat = ((time - map.offset) * map.bpm) / 60;
  const hit = (band: string) =>
    (map.hits ?? []).reduce(
      (v, h) =>
        h.band === band && h.time <= time && time - h.time < 0.2
          ? Math.max(v, h.strength * Math.exp(-12 * (time - h.time)))
          : v,
      0,
    );
  return {
    ...EMPTY_AUDIO_ANALYSIS,
    active: true,
    overall: m.energy,
    bass: m.bass,
    mid: m.energy,
    treble: m.brightness,
    kickOnset: hit('low'),
    snareOnset: hit('mid'),
    hihatOnset: hit('high'),
    beatCount: Math.floor(beat),
    beatPhase: beat - Math.floor(beat),
    bpmEstimate: map.bpm,
  };
}
const rounded = (x: number) => +x.toFixed(5);
function run(id: string, raw: unknown) {
  const { map, source, style, brief } = material(id);
  const rig = inventory(source.fixtures);
  const roles = activeRoles(source.fixtures);
  const concept =
    raw === null
      ? musicScore(style, 1, map.bpm, map.moments, roles, map.profile)
      : validateConcept(raw, roles);
  assert(
    concept.looks.every((l) => roles.includes(l.lead)),
    'Lead outside the enabled rig',
  );
  const cues = stageMap(map, concept, { ...initialDirection, style }, roles, source.fixtures);
  const notes = (label: string) => {
    const warnings = new Map<string, number>();
    for (const cue of cues)
      for (const layer of cue.layers.filter((l) => l.enabled))
        for (const warning of gaps(rig, layer)) warnings.set(warning, (warnings.get(warning) ?? 0) + 1);
    return { [label]: Object.fromEntries(warnings) };
  };
  const before = notes('before');
  fitGenerated(cues, rig);
  const after = notes('after');
  assert(
    cues.length &&
      cues.length === map.moments.length &&
      cues.every(
        (c, i) =>
          c.time === map.moments[i].time &&
          c.layers.some((l) => l.enabled && l.level > 0) &&
          c.layers.every((l) => !l.enabled || layerUnits(rig, l).length),
      ),
    'Empty or mistimed cue or unavailable target',
  );
  const show: Show = {
    ...source,
    cues,
    bpm: map.bpm,
    beatOffset: map.offset,
    beatSha256: id === 'mix' || id === 'nightfall' ? recordingHash : input.audio[id].fileHash,
    duration: map.duration,
    name: concept.title,
    effects: undefined,
    take: undefined,
    executors: undefined,
    projection: undefined,
  };
  const restored = validateShow(JSON.parse(JSON.stringify(show)));
  assert.deepEqual(JSON.parse(JSON.stringify(restored)), JSON.parse(JSON.stringify(show)));
  let q = 0;
  const player = new PlayerCore(restored, 'timeline', (t) =>
    id === 'mix' || id === 'nightfall' ? recordingAnalysis(t, 1) : reading(map, t, map.moments[q]),
  );
  const { patch } = player;
  assert(patch.valid);
  const times = new Set<number>();
  for (let i = 0; i < map.duration; i += 0.25) times.add(i);
  for (const c of cues) for (const t of [c.time, c.time + 0.025]) if (t < map.duration) times.add(t);
  const frames = [];
  const digests = new Set<string>();
  const total = createHash('sha256');
  let previous: Buffer | undefined;
  const motors = new Set(rig.enabled.filter((x) => x.controls.pan || x.controls.tilt).map((x) => x.f.id));
  const positions = new Map<string, number[]>();
  const cueStats = cues.map((cue, i) => ({
    cue: i + 1,
    time: cue.time,
    scene: map.moments[i].scene,
    fade: cue.fade,
    count: 0,
    sum: 0,
    top: 0,
    dark: 0,
    early: 0,
    change: 0,
    motorTravel: 0,
  }));
  const colors = Buffer.alloc(3 * show.fixtures.length);
  const peakValues = Buffer.alloc(show.fixtures.length);
  player.command('go', 0);
  for (const time of [...times].sort((a, b) => a - b)) {
    while (q + 1 < cues.length && cues[q + 1].time <= time) q++;
    const frame = player.tick(time * 1000);
    const bytes = encodeDmx(patch, frame.rgb, false, frame.aim);
    assert(bytes.length && frame.rgb.size === show.fixtures.length);
    const signature = createHash('sha256').update(bytes).digest('hex');
    digests.add(signature);
    total.update(bytes);
    let lit = 0,
      sum = 0,
      change = 0,
      travel = 0;
    const axes: number[][] = [];
    for (const [i, f] of show.fixtures.entries()) {
      const px = frame.rgb.get(f.id)!;
      assert.equal(px.length, f.ledCount * 3);
      let r = 0,
        g = 0,
        b = 0,
        peak = 0;
      for (let j = 0; j < px.length; j += 3) {
        r += px[j];
        g += px[j + 1];
        b += px[j + 2];
        peak = Math.max(peak, px[j], px[j + 1], px[j + 2]);
      }
      colors[3 * i] = Math.round(r / f.ledCount);
      colors[3 * i + 1] = Math.round(g / f.ledCount);
      colors[3 * i + 2] = Math.round(b / f.ledCount);
      peakValues[i] = peak;
      if (peak >= 0.05 * 255) lit++;
      sum += peak;
      const pose = player.preview.aim.get(f.id);
      if (motors.has(f.id)) {
        assert(pose, 'Motor pose missing');
        const { pan, tilt } = pose;
        assert(Number.isFinite(pan + tilt));
        const last = positions.get(f.id);
        if (last) travel += Math.hypot(pan - last[0], tilt - last[1]);
        positions.set(f.id, [pan, tilt]);
        axes.push([i, rounded(pan), rounded(tilt)]);
      }
    }
    if (previous) for (let i = 0; i < colors.length; i++) change += Math.abs(colors[i] - previous[i]);
    previous = Buffer.from(colors);
    const mean = rounded(sum / peakValues.length / 255);
    const coverage = rounded(lit / peakValues.length);
    change = rounded(change / colors.length / 255);
    const row = cueStats[q];
    row.count++;
    row.sum += mean;
    row.top = Math.max(row.top, mean);
    row.dark += 1 - coverage;
    row.change += change;
    row.motorTravel += travel;
    if (time - row.time < 0.25) row.early = Math.max(row.early, mean);
    const pixels =
      id === 'strip' ? Buffer.from(frame.rgb.get(show.fixtures[0].id)!).toString('hex') : undefined;
    frames.push({
      time,
      rgb: colors.toString('hex'),
      peaks: peakValues.toString('hex'),
      mean,
      coverage,
      change,
      axes,
      pixels,
    });
  }
  const result = cueStats.map(({ count, sum, dark, change, motorTravel, ...r }) => {
    assert(count, 'Unsampled cue');
    return {
      ...r,
      frames: count,
      mean: rounded(sum / count),
      dark: rounded(dark / count),
      motion: rounded(motorTravel),
      meanChange: rounded(change / count),
    };
  });
  const pairs = result.flatMap((r, i) =>
    i && ['drop', 'finale'].includes(r.scene) && result[i - 1].scene === 'suspense'
      ? [
          {
            cue: r.cue,
            prior: result[i - 1].mean,
            early: r.early,
            lift: rounded(r.early - result[i - 1].mean),
          },
        ]
      : [],
  );
  const issues = directionReview(concept.looks, roles.length, brief);
  const variety = (key: 'effect' | 'colors' | 'lead') =>
    new Set(concept.looks.map((l) => String(l[key]).toLowerCase())).size;
  if (result.some((r) => ['drop', 'finale'].includes(r.scene) && r.early === 0))
    issues.push('Release is dark');
  if (pairs.some((row) => row.lift <= 0)) issues.push('No lift from suspension');
  const levels = result.map((r) => r.mean);
  const metrics = {
    effects: variety('effect'),
    palettes: variety('colors'),
    leads: variety('lead'),
    frames: frames.length,
    distinct: digests.size,
    heldFrames: frames.length - digests.size,
    encodedSha256: total.digest('hex'),
    minCue: Math.min(...levels),
    maxCue: Math.max(...levels),
    dark: rounded(frames.reduce((s, f) => s + 1 - f.coverage, 0) / frames.length),
    axes: positions.size,
    pairs,
    cues: result,
    slots: patch.channels,
    universes: patch.universes.length,
  };
  const showName = id + '-' + input.label + '.show.json';
  assert(/^[a-z0-9-]+\.show\.json$/.test(showName));
  writeFileSync(join(dir, showName), JSON.stringify(restored), { flag: 'wx' });
  return {
    concept,
    issues,
    metrics,
    frames,
    adaptation: { ...before, ...after },
    showName,
  };
}
const report = task === 'context' ? input.ids.map(context) : run(input.id, input.raw);
process.stdout.write(JSON.stringify(report));
