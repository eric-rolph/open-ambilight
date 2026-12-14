import { recordingGrid, recordingLength, recordingMap } from '../studio/nightfallRecording';

import type { laserPatterns } from '../studio/fx';
import { exposure, scoreFlashes, flashNames, type Flash } from '../studio/flashScore';
export const looks = ['Eclipse', 'Arcade', 'Gold dust', 'Gravity', 'Skyline', 'Aurora'];
export type Scene = {
  reverse?: boolean;
  generated?: boolean;
  slot?: number;
  inPoint?: number;
  pinned?: boolean;
  transition?: 'cut' | 'dip';
  laser?: 'score' | 'off' | (typeof laserPatterns)[number];
  name: string;
  time: number;
  look: number;
  ink: string;
  flare: string;
  speed: number;
  detail: number;
  amount: number;
  gain: number;
  flash: number;
  power: number;
};

export const nightMap = recordingMap();
export const flashes = scoreFlashes(nightMap);
const music = nightMap.study!;
const beat = 60 / recordingGrid.bpm;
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
export function arrange(): Scene[] {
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
    return {
      name,
      time,
      look,
      ink,
      flare,
      reverse: name === 'Firebreak',
      flash: 1,
      power: 82,
      speed: Math.round(28 + 112 * clamp(2 * drums + 0.6 * bass)),
      detail: Math.round(23 + 70 * clamp(1.6 * melody + bass)),
      amount: Math.round(50 + 50 * clamp(2 * bass + drums)),
      gain: [94, 88, 93, 85, 63, 82, 95, 88, 74][index],
    };
  });
}
export function sceneAt(scenes: Scene[], t: number) {
  return Math.max(
    0,
    scenes.findLastIndex((s) => s.time <= t),
  );
}
export function wallFrame(
  scenes: Scene[],
  t: number,
  events: Flash[] = flashes,
  duration = recordingLength,
  stems = levels(t),
  hold?: Scene,
) {
  const i = sceneAt(scenes, t),
    scene = hold ?? scenes[i];
  const next = hold ? undefined : scenes[i + 1];
  // Withdraw briefly before the two main downbeats. Keep the returning
  // tunnel moving in the opposite direction and let the last echo decay.
  const fall = next
    ? next.transition === 'cut'
      ? 1
      : clamp((next.time - t) / Math.min(next.look === 1 ? 0.24 : 0.5, (next.time - scene.time) / 2))
    : clamp((duration - t) / Math.min(2.5, Math.max(0.05, (duration - scene.time) / 2)));
  const rise =
    !hold && i && scene.transition !== 'cut' && (scene.transition === 'dip' || ![2, 3, 6, 7].includes(i))
      ? clamp((t - scene.time) / Math.min(0.5, ((next?.time ?? duration) - scene.time) / 2))
      : 1;
  const reverse = scene.reverse ?? scene.name === 'Firebreak';
  return {
    ...scene,
    seconds: ((((scene.inPoint ?? 0) + t - scene.time) * scene.speed) / 100) * (reverse ? -1 : 1),
    gain: scene.gain * fall * rise,
    stems,
    photo: exposure(events, t, scene.flash, scene.power),
  };
}

export type Score = {
  format: 'open-ambilight/walls-1';
  scenes: Scene[];
  mask: number;
  mix: number;
  mesh: boolean;
  blend?: number;
  fit?: number;
  events?: Flash[];
};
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
          !valid(e.kind, 5) ||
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
