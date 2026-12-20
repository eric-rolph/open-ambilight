import type { AudioAnalysisFrame, SongSection } from '../types';
import { type EffectClip, makeFx } from './fx';
import { clamp, validateShow, type Colors, type Layer, type Show } from './model';
import { createShow, fixture, makeLayer } from './presets';
import { venuePlot } from './venueStudies';
import { scoreAccents, type AccentStyle } from './accentScore';
import { activeRoles, builtIn, chapters, initialDirection, orchestrate } from './score';
import type { Scene, SongMap } from './songScan';
import features from './nightfallFeatures.json';
import { measureHits } from './musicHits';
import { scoreDynamics } from './songDynamics';
import { readStudy, withStudy } from './stemStudy';
import learned from './nightfallStudy.json';

// This recording is separate from the tempo-variable two-minute synthesis
// used by the patch, clock and programming studies.
export const recordingHash = features.sha256;
export const recordingLength = 182.72;

export function matchesNightfallRecording(show: Pick<Show, 'beatSha256' | 'duration'>) {
  return show.beatSha256 === recordingHash && Math.abs(show.duration - recordingLength) < 0.001;
}

// Build positions around the scored fixture IDs. The study sorts its own
// fixture list by house/tour ownership. Nightfall keeps its cue and wall order.
export function nightfallAtRedRocks(): Show {
  const s = nightfallRecordingShow();
  const {venue,set} = venuePlot('redrocks',fixture,()=>s.fixtures,true);
  return validateShow({...s,venue,set});
}
const study = readStudy(learned, recordingHash, recordingLength);
// Least-squares fit to 202 kick transients. The pickup matters even when the
// transport rounds the nominal tempo to 128 BPM.
const pickup = 0.208725;
const beat = 0.4686925;
const bpm = 60 / beat;
export const recordingGrid = { bpm, offset: pickup, beat };
const at = (n: number) => pickup + beat * n;
const bytes = (data: string) => Uint8Array.from(atob(data), c => c.charCodeAt(0));
const values = bytes(features.envelopes);
export const recordingPeaks = () => Float32Array.from(bytes(features.peaks), x => x / 255);
const releases = [64, 128, 256, 320];
const builds = [[32, 64], [120, 128], [184, 192], [224, 256], [312, 320]];

// Interpolate measured stereo envelopes at the current audio position. The
// drum pattern deliberately skips the two-bar turnarounds and the piano break.
export function recordingAnalysis(seconds: number, sensitivity: number): AudioAnalysisFrame {
  const t = clamp(seconds, 0, recordingLength);
  const frame = t * features.hz;
  const i = Math.floor(frame), frac = frame - i;
  const value = (k: number) => {
    const a = values[i * 8 + k];
    const b = values[(i + 1) * 8 + k] ?? a;
    return clamp((a + frac * (b - a)) * sensitivity / 255);
  };
  const [low, body, tone, high, air] = [0, 1, 2, 3, 4].map(value);
  const n = (t - pickup) / beat + 1e-8;
  const index = Math.floor(n);
  const full = (index >= 64 && index <= 120) || (index >= 128 && index < 184)
    || (index >= 256 && index < 312) || (index >= 320 && index <= 352);
  const strength = full ? 1 : index === 192 ? 0.82 : index >= 224 && index < 256 ? 0.35 : 0;
  const build = builds.find(([start, end]) => n >= start && n < end);
  const drop = releases.findLast(d => d <= n);
  const section: SongSection = build ? 'build' : n >= 192 && n < 224 ? 'breakdown'
    : full && n < 352 ? 'drop' : 'verse';
  return {
    active: true,
    bass: low * 0.76 + body * 0.24, mid: tone * 0.6 + high * 0.4, treble: air,
    bands5: [low, body, tone, high, air],
    kickOnset: clamp(strength * sensitivity * Math.exp(-10 * (n - index) * beat)),
    snareOnset: value(6), hihatOnset: value(7), overall: value(5),
    songSection: section,
    buildTension: build ? (n - build[0]) / (build[1] - build[0]) : 0,
    dropImpact: drop === undefined ? 0 : clamp(Math.exp(-3.6 * (n - drop) * beat)),
    beatCount: Math.max(0, index), bpmEstimate: bpm,
    beatPhase: Math.max(0, n) % 1, barBeat: Math.max(0, index) % 4, barCount: Math.max(0, Math.floor(index / 4)),
    dominantPitch: tone, spectralCentroid: 0.32 * high + 0.68 * air, silenceSec: 0,
  };
}

const colors = {
  dusk: ['#120d62', '#567aff', '#ffb27c'],
  glass: ['#18219f', '#33dafa', '#e2feff'],
  lilac: ['#4125af', '#be6aff', '#73ecff'],
  blush: ['#9d164e', '#fa5973', '#ffc98e'],
  copper: ['#ac152f', '#ff641c', '#ffeb88'],
  tide: ['#1031d4', '#00ece2', '#dbffed'],
  jade: ['#004a68', '#00fd97', '#f1ff89'],
  flash: ['#5014df', '#ff2693', '#50ffe2'],
  sky: ['#1756fe', '#60edff', '#ffbc66'],
  honey: ['#b14224', '#ffb13c', '#fff5cc'],
  dawn: ['#eb1957', '#ffad42', '#24e4ff'],
} satisfies Record<string, Colors>;
type Passage = [
  beat: number, scene: Scene, name: string, palette: keyof typeof colors,
  pattern: Layer['effect'], path: NonNullable<Layer['movement']>, note: string
];

// A downbeat number here counts from the first pluck, not the first kick.
// The first cue also covers the file's short pickup before that pluck.
const song: Passage[] = [
  [0, 'intro', 'First light', 'dusk', 'constellation', 'pendulum', 'Let the first pluck scatter across the center. Keep the sides in blue.'],
  [16, 'intro', 'Glass strings', 'lilac', 'aurora', 'figure8', 'Trace the warm answering line around the center.'],
  [32, 'build', 'The pulse', 'blush', 'cascade', 'wavefront', 'Pick up the first percussion on the rails.'],
  [48, 'build', 'Climbing notes', 'copper', 'tunnel', 'lattice', 'Close the fans as the high notes climb.'],
  [60, 'build', 'Last turn', 'honey', 'tracer', 'lattice', 'Compress the roll into the center.'],
  [63.5, 'suspense', 'Cut to blue', 'dusk', 'solid', 'hold', 'Leave a short pocket of darkness for the bass.'],
  [64, 'drop', 'Open water', 'tide', 'impact', 'canopy', 'The first full kick opens a cold fan over the house.'],
  [80, 'groove', 'Current', 'glass', 'mirror', 'rake', 'Keep the bass on the deck. Let the high line move sideways.'],
  [96, 'groove', 'Blue to jade', 'jade', 'vortex', 'wavefront', 'Pass the melody from center to side towers.'],
  [112, 'groove', 'Refraction', 'lilac', 'tracer', 'diamond', 'Break the fan into paired reflections.'],
  [120, 'build', 'Suspended', 'blush', 'pixels', 'pendulum', 'The sub thins. Pull back to the rail and the upper synth.'],
  [128, 'drop', 'Ultraviolet', 'flash', 'radial', 'lattice', 'Cross the two banks as the bass returns.'],
  [144, 'groove', 'Counterline', 'lilac', 'cascade', 'zipper', 'Answer the short lead notes on alternate banks.'],
  [160, 'groove', 'Fire on the rim', 'copper', 'blocks', 'rake', 'Exchange the cool and warm sides.'],
  [176, 'groove', 'Runway', 'honey', 'mirror', 'canopy', 'Bring the edge lights forward.'],
  [184, 'build', 'High tide', 'glass', 'tunnel', 'wavefront', 'Follow the roll up and away from the floor.'],
  [192, 'breakdown', 'Weightless', 'dusk', 'aurora', 'hold', 'Lose the drums and the aerial fan together. Return to the opening pluck.'],
  [208, 'breakdown', 'Piano reflection', 'lilac', 'constellation', 'pendulum', 'Let a violet reflection form beneath the melody.'],
  [224, 'build', 'Under the surface', 'sky', 'pulse', 'diamond', 'A filtered kick starts the second ascent.'],
  [240, 'build', 'Rising gold', 'honey', 'fan', 'wavefront', 'Build the floor in gold under a cool roof.'],
  [248, 'build', 'Coil', 'copper', 'tunnel', 'lattice', 'Tighten to narrow crossing beams on the roll.'],
  [255.5, 'suspense', 'Hold the breath', 'blush', 'solid', 'hold', 'Cut the warm field just before the kick.'],
  [256, 'drop', 'Firebreak', 'dawn', 'impact', 'flyout', 'Send the second drop out from the center in hot coral and ice.'],
  [272, 'groove', 'Afterimage', 'blush', 'cascade', 'search', 'Leave a warm wake across the towers.'],
  [288, 'groove', 'Mirror bass', 'jade', 'mirror', 'zipper', 'Bring the bass forward again in green.'],
  [304, 'groove', 'Reversal', 'tide', 'curtain', 'rake', 'Sweep the last phrase back across the room.'],
  [312, 'build', 'A single thread', 'lilac', 'tracer', 'lattice', 'Thin to high notes while the sub drops away.'],
  [320, 'finale', 'Full spectrum', 'flash', 'rainbow', 'canopy', 'Release the full spectrum only on the last return.'],
  [336, 'groove', 'Amber horizon', 'dawn', 'vortex', 'flyout', 'Bring the opening amber accent to the whole stage.'],
  [352, 'outro', 'Last downbeat', 'honey', 'radial', 'pendulum', 'Let the kick land once. Fold the room back to the stage.'],
  [368, 'outro', 'No drums', 'dusk', 'constellation', 'hold', 'The hats fall away. Leave only the first colors and the arpeggio.'],
  [384, 'outro', 'Last pluck', 'glass', 'solid', 'hold', 'Follow the final echo all the way to black.'],
];

export function recordingMap(deep = true): SongMap {
  const moments = song.map(([n, scene, , palette, , , reason], i) => {
    const time = n ? at(n) : 0;
    const end = song[i + 1] ? at(song[i + 1][0]) : recordingLength;
    let energy = 0, bass = 0, brightness = 0, count = 0;
    for (let t = time; t < end; t += 1 / features.hz) {
      const a = recordingAnalysis(t, 1);
      energy += a.overall;
      bass += a.bass;
      brightness += a.treble;
      count++;
    }
    return {
      time, scene, energy: energy / count, bass: bass / count, brightness: brightness / count,
      confidence: 1, reason, motif: Object.keys(colors).indexOf(palette),
    };
  });
  // Reuse the file scanner on the cached stereo envelopes, then include
  // the confirmed kicks in this arrangement at their fitted sample times.
  const band = (k: number) => Float32Array.from({ length: values.length / 8 }, (_, i) => values[i * 8 + k] / 255);
  const hits = measureHits(features.hz, band(5), band(0), band(4), band(3))
    .filter(h => h.band !== 'low');
  for (let n = 0; n < 384; n++) {
    const time = at(n), strength = recordingAnalysis(time, 1).kickOnset;
    if (strength > 0) hits.push({ time, band: 'low', strength });
  }
  const source = { bpm, offset: pickup, duration: recordingLength, moments, hits: hits.sort((a, b) => a.time - b.time) };
  return deep ? withStudy(source, study, true) : source;
}

function atmosphere() {
  const clips: EffectClip[] = [];
  const add = (kind: EffectClip['kind'], name: string, start: number, length: number,
    color: string, props: Partial<EffectClip> = {}) => {
    const clip = makeFx(kind, at(start), recordingLength, bpm, length * beat);
    const n = clips.length + 1;
    clips.push({ ...clip, id: 'night-fx-' + n, name, color, seed: n * 107, ...props });
  };
  add('haze', 'Twilight', 0, 32, '#7089ff', { intensity: 0.22 });
  add('laser', 'Draw in', 48, 15.5, '#ffc471', { count: 2, pattern: 'cone', fadeIn: 3, opening: .42, spectrum: .11, rays: 9 });
  add('laser', 'First fan', 64, 16, '#37ffef', { spread: 0.74, volume: 0.85, phrasing: 'fold', spectrum: .22, rays: 9, opening: .72 });
  add('laser', 'Jade mirror', 96, 12, '#10fca2', { pattern: 'liquid', count: 2, speed: 0.58, rays: 14, spectrum: .17, opening: .55 });
  add('laser', 'Crossing violet', 128, 24, '#af62ff', { pattern: 'wave', count: 3, phrasing: 'chase', rays: 11, spectrum: .30, opening: .62 });
  add('fog', 'Piano mist', 192, 27, '#819bff', { count: 2, fadeIn: 2, fadeOut: 5, intensity: 0.46 });
  add('laser', 'Golden thread', 240, 15.5, '#ffbc54', { pattern: 'tunnel', count: 2, fadeIn: 4, rays: 17, spectrum: .22, opening: .47 });
  add('jet', 'Lift', 256, 3, '#ffbc98', { count: 4, volume: 0.78 });
  add('laser', 'Coral wings', 256, 16, '#ff447f', { pattern: 'braid', count: 4, phrasing: 'trade', volume: 0.85, rays: 10, opening: .63, spectrum: .28 });
  add('laser', 'Counter sweep', 288, 14, '#67ffdb', { pattern: 'sheet', count: 3, spectrum: .14, incline: .45 });
  add('laser', 'Last return', 320, 16, '#65faff', { pattern: 'fan', count: 5, speed: 0.7, phrasing: 'trade', rays: 8, opening: .93, spectrum: .95, incline: .57 });
  add('confetti', 'Gold dust', 336, 16, '#ffd594', { intensity: 0.76, fadeOut: 3 });
  return clips;
}

export function nightfallRecordingShow(
  template: 'amphitheatre' | 'arena' = 'amphitheatre', accents: AccentStyle = 'concert', deep = true,
): Show {
  const show = createShow(template);
  const map = recordingMap(deep);
  const rig = activeRoles(show.fixtures);
  const concept = builtIn('prism');
  concept.title = 'Nightfall';
  concept.story = 'Trace the pluck in amber, open the room in blue, then return to the opening colors.';
  const direction = { ...initialDirection, beams: 'phrases', rainbow: 'finale' } as const;
  const visits = new Map<Scene, number>();
  show.name = 'Nightfall';
  show.bpm = bpm;
  show.duration = recordingLength;
  show.beatSha256 = recordingHash;
  show.beatOffset = pickup;
  show.fixtures.forEach((f, i) => { f.id = 'night-' + template + '-' + (i + 1); });
  // Take two mirror pairs from the front pipe, independent of its fixture count.
  const pipe = show.fixtures.filter(f => f.name.startsWith(template === 'arena' ? 'Beam ' : 'Truss 1 '));
  const pair = (fraction: number) => {
    const left = Math.floor(fraction * pipe.length);
    return [pipe[left].id, pipe[pipe.length - 1 - left].id];
  };
  show.effects = atmosphere();
  show.cues = map.moments.map((moment, i) => {
    const [n, scene, name, palette, effect, path] = song[i];
    const end = map.moments[i + 1]?.time ?? recordingLength;
    const length = (end - moment.time) / beat;
    const visit = visits.get(scene) ?? 0;
    visits.set(scene, visit + 1);
    const hit = scene === 'drop' || scene === 'finale';
    const melodic = scene === 'intro' || scene === 'outro' || scene === 'breakdown';
    const look = concept.looks[chapters.indexOf(scene)];
    Object.assign(look, { name, colors: colors[palette], effect,
      lead: melodic || hit ? 'center' : scene === 'build' ? 'truss' : 'wings',
      speed: melodic ? 0.58 : hit ? 1.16 : 0.92,
    });
    const cue = orchestrate(moment, concept, direction, rig, visit, length, undefined, i);
    cue.id = 'night-q' + (i + 1);
    cue.arc!.reason = moment.reason;
    if (melodic && n < 384) {
      // Narrow, lit specials keep the melody visible during rests. Hide
      // the change of scale by withdrawing the outer pair in the break.
      const piano = scene === 'breakdown';
      cue.arc!.level = accents === 'concert' ? (piano ? 92 : 98) : (piano ? 78 : 86);
      cue.arc!.shape = scene === 'outro' ? 'fall' : 'steady';
      const warm = piano ? '#ffd6b3' : '#ffae69';
      cue.layers.unshift(makeLayer({
        name: 'Pluck · paired specials', mask: pair(piano ? 0.29 : 0.18),
        movement: 'hold', point: { x: 0.5, y: 0.965, depth: 0.32 },
        effect: 'solid', colors: [warm, warm, warm], zoom: piano ? 7 : 5, iris: 0.94,
        level: 0.98, signal: 'mid', amount: 0.24, blend: 'screen',
      }));
      cue.layers.unshift(makeLayer({
        name: 'Blue hour', target: 'center', effect: 'aurora', speed: 0.32,
        colors: [...colors[palette]], level: (piano ? 0.36 : 0.58) * (accents === 'concert' ? 0.62 : 1),
        signal: 'mid', amount: 0.38, blend: 'screen',
      }));
      if (!piano) cue.layers.unshift(makeLayer({
        name: 'Edge silhouettes', mask: pair(0.07), movement: 'pendulum',
        effect: 'solid', colors: ['#2774ff', '#459bff', '#2774ff'],
        zoom: 6, level: 0.84, travel: 0.54, speed: 0.38, signal: 'off', blend: 'screen',
      }));
    }
    if (scene === 'suspense') cue.fade = 0.065;
    if (n === 192 || n === 352) {
      cue.fade = 0.32;
      delete cue.transition;
    }
    if (n === 384) {
      // Sustain only the center light. Finish its own intensity curve a
      // fraction before loop-out, without a hard cut to the next opening.
      cue.fade = 0.3;
      delete cue.transition;
      const beats = length - 0.06;
      cue.layers = [makeLayer({
        name: 'Echo', effect: 'solid', target: 'center', signal: 'off',
        colors: [...colors.glass], level: 0.55, movement: 'hold',
        choreography: { beats, loop: false, keys: [
          { at: 0, ease: 'smooth', level: 0.55 },
          { at: 0.7, ease: 'smooth', level: 0.35 },
          { at: beats, ease: 'smooth', level: 0 },
        ] },
      })];
    }
    for (const [j, layer] of cue.layers.entries()) {
      layer.id = cue.id + '-l' + (j + 1);
      if (layer.target === 'truss') {
        layer.movement = path;
        layer.speed = melodic ? 0.38 : hit ? 0.88 : 0.72;
        if (!melodic) layer.zoom = hit ? 3.8 : 4.5;
      }
      // The full rig releases its accent on the downbeat, then lets the
      // kick echo travel along the floor instead of flashing the whole rig.
      if (layer.effect === 'impact' && layer.target === 'all') {
        layer.name = 'Downbeat release';
        layer.signal = 'dropImpact';
        layer.amount = 0.96;
      }
    }
    return cue;
  });
  scoreAccents(show.cues, map, show.fixtures, accents, 1, 0.88);
  if (deep && accents === 'concert') scoreDynamics(show.cues, map, show.fixtures, 'long', 1, 0.88);
  return validateShow(show);
}
