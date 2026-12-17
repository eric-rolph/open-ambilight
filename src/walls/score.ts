import { recordingGrid, recordingLength, recordingMap } from '../studio/nightfallRecording';

import { exposure, scoreFlashes, flashNames, shutterSweep, type Flash } from '../studio/flashScore';
import { looks, type Scene, type Score } from './scoreData';
export { firstPattern, looks, type Scene, type Score } from './scoreData';

export const nightMap = recordingMap();
// Keep the measured attack times, including the 1.3 s minimum spacing.
// Only the wall changes its choreography. Do not alter the fixture score.
export function wallFlashes(map: Parameters<typeof scoreFlashes>[0]) {
  let release = 0;
  const accents = scoreFlashes(map).map((event, i) => {
    const downbeat = map.moments.some(m =>
      (m.scene === 'drop' || m.scene === 'finale') && m.time === event.time);
    const kind = downbeat ? [6, 7, 2, 4][release++ % 4] :
      event.kind === 3 ? [3, 7, 6, 2][i % 4] : event.kind;
    return { ...event, kind };
  });
  // Filter after assigning patterns so the remaining hits keep their original
  // timing and look. Explicit shutter sweeps in hand-edited scores still play.
  return accents.filter(event => event.kind !== shutterSweep);
}
export const flashes = wallFlashes(nightMap);
const music = nightMap.study!;
// Match the exact release times. Converting back from BPM can put the first
// flash of a drop a fraction of a sample inside the preceding build.
const { beat } = recordingGrid;
const sections: [number, string, number, string, string][] = [
  [0, 'Dusk', 0, '#5858dc', '#ff9447'],
  [32, 'Rise', 2, '#9844ff', '#ffc060'],
  [64, 'Open water', 1, '#3244f4', '#49fbff'],
  [128, 'Ultraviolet', 3, '#892fff', '#ff76b6'],
  [192, 'Weightless', 5, '#2836ac', '#a689ef'],
  [224, 'Coil', 4, '#9531ac', '#ff9752'],
  [256, 'Firebreak', 1, '#e12758', '#ffce6b'],
  [320, 'Spectrum', 5, '#5952ff', '#36fdc5'],
  [352, 'Last light', 0, '#4533ae', '#ff9279'],
];
// Each phrase has its own motion rate in multiples of the musical clock.
// A returning figure echoes the opening during the break and the coda.
type Graphic = [look: number, ink: string, flare: string, speed: number];
const original: Graphic[] = [
  [6, '#7037ff', '#ffad52', 50],
  [7, '#a412fc', '#ffb342', 100],
  [8, '#133aff', '#43ffe9', 100],
  [9, '#7e19ff', '#ff328d', 100],
  [6, '#383dff', '#7ee3ff', 25],
  [7, '#e61861', '#ffd455', 150],
  [10, '#ff194d', '#ffbc35', 100],
  [11, '#7023ff', '#32fcd6', 100],
  [6, '#4030d1', '#ffa870', 50],
];
// One silhouette, three readings. The disc opens over an amber horizon,
// reflects the piano as a blue sliver, then sets as the final note fades.
// Old LOOK reels keep their original identity, palette and source tempo.
const graphics: Graphic[] = [
  [12, '#5631ff', '#ff9c55', 50],
  original[1],
  [13, '#163bff', '#53ffe5', 100],
  original[3],
  [12, '#2f43d9', '#83dcff', 25],
  original[5],
  original[6],
  [15, '#932bff', '#49ffdf', 100],
  [12, '#5120ca', '#ff8e54', 50],
];
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function levels(t: number, lanes = music) {
  // Short causal release evaluated at song time, independent of frame rate or seeks.
  function level(samples: Float32Array, decay: number) {
    let value = 0;
    for (let i = Math.floor(t * 50); i >= Math.max(0, t * 50 - 18); i--)
      value = Math.max(value, (samples[i] ?? 0) * Math.exp((i - t * 50) / decay));
    return clamp(value);
  }
  return [level(lanes.kick, 4), level(lanes.bass, 9), level(lanes.other, 8)];
}

// Musical landmarks and palettes are authored. The rhythm and density
// controls are derived locally from precomputed HTDemucs stems.
export function arrange(style: 'patterns' | 'scenic' | 'original' = 'patterns'): Scene[] {
  return sections.map(([n, name, look, ink, flare], index) => {
    const time = n === 0 ? 0 : recordingGrid.offset + n * beat;
    const end = sections[index + 1]?.[0] * beat + recordingGrid.offset || recordingLength;
    const mean = (samples: Float32Array) => {
      let sum = 0;
      const from = Math.floor(time * 50),
        to = Math.min(samples.length, Math.ceil(end * 50));
      for (let i = from; i < to; i++) sum += samples[i];
      return sum / (to - from);
    };
    const drums = mean(music.drums),
      bass = mean(music.bass),
      melody = mean(music.other);
    const graphic = style === 'original' ? original[index] : style === 'patterns' && graphics[index];
    return {
      name,
      time,
      look: graphic ? graphic[0] : look,
      ink: graphic ? graphic[1] : ink,
      flare: graphic ? graphic[2] : flare,
      reverse: name === 'Firebreak',
      flash: 1,
      power: 82,
      speed: graphic ? graphic[3] : Math.round(28 + 112 * clamp(2 * drums + 0.6 * bass)),
      detail: Math.round(23 + 70 * clamp(1.6 * melody + bass)),
      amount: Math.round(50 + 50 * clamp(2 * bass + drums)),
      gain: [94, 88, 93, 85, 63, 82, 95, 88, 74][index],
    };
  });
}
const duplexColors = { look: 14, ink: '#1affd2', flare: '#ff6128' };
export function lookPresets() {
  const patterns = arrange();
  const duplex: Scene = {
    ...patterns[0], name: 'Duplex', ...duplexColors,
    speed: 100, amount: 88, detail: 65, gain: 85,
  };
  const all = [...arrange('scenic'), ...arrange('original'), ...patterns, duplex];
  return looks.map((_, i) => all.find(s => s.look === i)!);
}

// Existing files have no "factory" flag. Recognize every stock pair for
// this particular look, including alternate takes and legacy reels. A gain,
// timing or pin edit must never change the palette treatment.
const stockPairs = [
  ...sections.map(([, , look, ink, flare]) => ({ look, ink, flare })),
  ...[...original, ...graphics].map(([look, ink, flare]) => ({ look, ink, flare })),
  duplexColors,
];
export function stockPalette({ look, ink, flare }: Pick<Scene, 'look' | 'ink' | 'flare'>) {
  const a = ink.toLowerCase(), b = flare.toLowerCase();
  return stockPairs.some(s => look === s.look && a === s.ink && b === s.flare);
}

export function sceneAt(scenes: Scene[], t: number) {
  return Math.max(
    0,
    scenes.findLastIndex((s) => s.time <= t),
  );
}
// A shot's out point depends on the *next* cut. Reuse this rule when
// checking whether a proposal would change a protected shot's final frames.
export function exitFade(previous: Scene, next: Scene) {
  return next.transition === 'cut' ? 0 : Math.min(next.look === 1 ? 0.24 : 0.5, (next.time - previous.time) / 2);
}
// The original nine-shot sequence opens immediately on its four releases.
// A hit fades the previous shot to black, then opens at full brightness.
// A cut skips both fades. Only an omitted transition uses the legacy order.
export function transitionAt(scene: Scene, i: number) {
  return scene.transition ?? (i === 0 ? 'cut' : [2, 3, 6, 7].includes(i) ? 'hit' : 'dip');
}
export function enterFade(scenes: Scene[], i: number, duration: number): number {
  const scene = scenes[i];
  if (!i || transitionAt(scene, i) !== 'dip') return 0;
  return Math.min(0.5, ((scenes[i + 1]?.time ?? duration) - scene.time) / 2);
}
export function wallFrame(
  scenes: Scene[],
  t: number,
  events: Flash[] = flashes,
  duration = recordingLength,
  stems = levels(t),
  hold?: Scene,
  bpm = recordingGrid.bpm,
) {
  const i = sceneAt(scenes, t),
    scene = hold ?? scenes[i];
  const next = hold ? undefined : scenes[i + 1];
  // Withdraw before the main downbeats and let the last echo decay.
  const fade = next && exitFade(scene, next);
  const fall = next
    ? fade ? clamp((next.time - t) / fade) : 1
    : clamp((duration - t) / Math.min(2.5, Math.max(0.05, (duration - scene.time) / 2)));
  const entrance = hold ? 0 : enterFade(scenes, i, duration);
  const rise = entrance ? clamp((t - scene.time) / entrance) : 1;
  const reverse = scene.reverse ?? scene.name === 'Firebreak';
  const seconds = (((scene.inPoint ?? 0) + t - scene.time) * scene.speed / 100) * (reverse ? -1 : 1);
  return {
    ...scene,
    seconds,
    beats: seconds * bpm / 60,
    gain: scene.gain * fall * rise,
    stems,
    photo: exposure(events, t, scene.flash, scene.power),
  };
}

export function loadScore(input: unknown): Score {
  const x = input as Score;
  const template = arrange();
  const valid = (n: number, limit = 100) => Number.isInteger(n) && n >= 0 && n <= limit;
  const color = (s: string) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
  if (
    x?.format !== 'open-ambilight/walls-1' ||
    !Array.isArray(x.scenes) ||
    (x.blend !== undefined && !valid(x.blend, 3)) ||
    (x.fit !== undefined && !valid(x.fit, 2)) ||
    !valid(x.mask, 2) ||
    !valid(x.mix) ||
    typeof x.mesh !== 'boolean' ||
    x.scenes.length !== template.length ||
    !x.scenes.every(
      (s, i) =>
        s?.name === template[i].name &&
        s.time === template[i].time &&
        valid(s.look, looks.length - 1) &&
        (s.flash === undefined || valid(s.flash, flashNames.length - 1)) &&
        (s.power === undefined || valid(s.power)) &&
        valid(s.speed, 200) &&
        valid(s.detail) &&
        valid(s.gain) &&
        valid(s.amount) &&
        color(s.ink) &&
        color(s.flare),
    )
  )
    throw Error('Choose a Nightfall wall score saved from this page.');
  const events = x.events;
  if (
    events !== undefined &&
    (!Array.isArray(events) ||
      events.length > 141 ||
      events.some(
        (e, i) =>
          !e ||
          !Number.isFinite(e.time) ||
          e.time < 0 ||
          e.time >= recordingLength ||
          (i > 0 && e.time - events[i - 1].time < 1.29999) ||
          !valid(e.kind, flashNames.length - 1) ||
          e.kind < 2 ||
          !Number.isFinite(e.strength) ||
          e.strength <= 0 ||
          e.strength > 1,
      ))
  )
    throw Error('Invalid flash cue');
  return {
    events: events?.map(({ time, kind, strength }) => ({ time, kind, strength })),
    format: x.format,
    mask: x.mask,
    mix: x.mix,
    mesh: x.mesh,
    blend: x.blend,
    fit: x.fit,
    scenes: template.map((s, i) => {
      const { look, ink, flare, speed, detail, gain, amount, flash = 0, power = 82 } = x.scenes[i];
      return { ...s, look, ink, flare, speed, detail, gain, amount, flash, power };
    }),
  };
}
