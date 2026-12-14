import { recordingGrid, recordingLength, recordingMap } from '../studio/nightfallRecording';

export const looks = ['Afterglow', 'Slipstream', 'Silk', 'Prism'];
export type Scene = {
  name: string; time: number; look: number; ink: string; flare: string;
  speed: number; detail: number; amount: number; gain: number;
};

const music = recordingMap().study!;
const beat = 60 / recordingGrid.bpm;
const sections: [number, string, number, string, string][] = [
  [0, 'Dusk', 0, '#5934cc', '#ff7847'],
  [32, 'Rise', 2, '#694bfd', '#ffae60'],
  [64, 'Open water', 1, '#2533fd', '#35ebea'],
  [128, 'Ultraviolet', 3, '#883afa', '#fd8dda'],
  [192, 'Weightless', 0, '#2836ac', '#a689ef'],
  [224, 'Coil', 2, '#9531ac', '#ff9752'],
  [256, 'Firebreak', 1, '#e12758', '#ffce6b'],
  [320, 'Spectrum', 3, '#5952ff', '#36fdc5'],
  [352, 'Last light', 0, '#4533ae', '#ff9279'],
];
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function levels(t: number) {
  // Short causal release evaluated at song time, independent of frame rate or seeks.
  function level(samples: Float32Array, decay: number) {
    let value = 0;
    for (let i = Math.floor(t * 50); i >= Math.max(0, t * 50 - 18); i--)
      value = Math.max(value, (samples[i] ?? 0) * Math.exp((i - t * 50) / decay));
    return clamp(value);
  }
  return [level(music.kick, 4), level(music.bass, 9), level(music.other, 8)];
}

// Musical landmarks and palettes are authored. The rhythm and density
// controls are derived locally from precomputed HTDemucs stems.
export function arrange(): Scene[] {
  return sections.map(([n, name, look, ink, flare], index) => {
    const time = n === 0 ? 0 : recordingGrid.offset + n * beat;
    const end = sections[index + 1]?.[0] * beat + recordingGrid.offset || recordingLength;
    const mean = (samples: Float32Array) => {
      let sum = 0;
      const from = Math.floor(time * 50), to = Math.min(samples.length, Math.ceil(end * 50));
      for (let i = from; i < to; i++) sum += samples[i];
      return sum / (to - from);
    };
    const drums = mean(music.drums), bass = mean(music.bass), melody = mean(music.other);
    return { name, time, look, ink, flare,
      speed: Math.round(28 + 112 * clamp(2 * drums + 0.6 * bass)),
      detail: Math.round(23 + 70 * clamp(1.6 * melody + bass)),
      amount: Math.round(50 + 50 * clamp(2 * bass + drums)),
      gain: [94, 88, 93, 85, 63, 82, 95, 88, 74][index] };
  });
}
export function sceneAt(scenes: Scene[], t: number) {
  return Math.max(0, scenes.findLastIndex(s => s.time <= t));
}
export function wallFrame(scenes: Scene[], t: number) {
  const i = sceneAt(scenes, t), scene = scenes[i];
  const next = scenes[i + 1];
  // Withdraw briefly before the two main downbeats. Keep the returning
  // tunnel moving in the opposite direction and let the last echo decay.
  const fall = next ? clamp((next.time - t) / (next.look === 1 ? 0.24 : 0.5)) :
    clamp((recordingLength - t) / 2.5);
  const rise = i && scene.look !== 1 ? clamp((t - scene.time) / 0.5) : 1;
  return { ...scene, seconds: (t - scene.time) * scene.speed / 100 * (i === 6 ? -1 : 1),
    gain: scene.gain * fall * rise, stems: levels(t) };
}

export type Score = { format: 'open-ambilight/walls-1'; scenes: Scene[]; mask: number; mix: number; mesh: boolean };
export function loadScore(input: unknown): Score {
  const x = input as Score;
  const template = arrange();
  const valid = (n: number, limit = 100) => Number.isInteger(n) && n >= 0 && n <= limit;
  const color = (s: string) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
  if (x?.format !== 'open-ambilight/walls-1' || !Array.isArray(x.scenes) ||
    !valid(x.mask, 2) || !valid(x.mix) || typeof x.mesh !== 'boolean' ||
    x.scenes.length !== template.length || !x.scenes.every((s, i) =>
      s?.name === template[i].name && s.time === template[i].time && valid(s.look, looks.length - 1) &&
      valid(s.speed, 200) && valid(s.detail) && valid(s.gain) && valid(s.amount) && color(s.ink) && color(s.flare)
    )) throw Error('Choose a Nightfall wall score saved from this page.');
  return { format: x.format, mask: x.mask, mix: x.mix, mesh: x.mesh,
    scenes: template.map((s, i) => {
      const { look, ink, flare, speed, detail, gain, amount } = x.scenes[i];
      return { ...s, look, ink, flare, speed, detail, gain, amount };
    }) };
}
