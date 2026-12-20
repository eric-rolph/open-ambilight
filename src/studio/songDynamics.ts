import { clamp, type Cue, type Fixture, type Layer } from './model';
import type { Choreography } from './choreography';
import { leadOf } from './figures';
import { makeLayer } from './presets';
import type { SongMap } from './songScan';
import { peakIn, sectionAt } from './stemStudy';

export const horizons = { long: '8 bars', short: '4 bars', off: 'Off' };
export type Horizon = keyof typeof horizons;

type Landmark = { at: number; start: number; index: number; strength: number; visit: number };

// A chorus label alone is weak evidence. Keep the scanner’s precise drops,
// then accept a new chorus only when the isolated rhythm section comes back.
export function landmarks(map: SongMap, horizon: Horizon): Landmark[] {
  if (horizon === 'off') return [];
  const { study, moments } = map;
  const events: Landmark[] = [];
  const bar = 240 / map.bpm, count = horizon === 'long' ? 8 : 4;
  const drops = moments.flatMap((m, i) => m.scene === 'drop' || m.scene === 'finale' ? [i] : []);
  const indices = new Set(drops);
  if (study) {
    const rhythm = (t: number) => (peakIn(study.bass, t, t + bar) + peakIn(study.drums, t, t + bar)) / 2;
    study.sections.forEach(([t, label], i) => {
      if (label !== 'chorus' || study.sections[i - 1]?.[1] === label || t < bar ||
          drops.some(j => Math.abs(moments[j].time - t) < bar * 2) || rhythm(t) - rhythm(t - bar) < 0.13) return;
      const near = moments.findIndex(m => Math.abs(m.time - t) < bar / 4 && m.scene !== 'suspense');
      if (near > 0) indices.add(near);
    });
  }
  const ordered = [...indices].sort((a, b) => a - b);
  for (const [visit, index] of ordered.entries()) {
    const m = moments[index], at = m.time;
    const prior = study?.downbeats.filter(t => t < at - bar / 3).at(-count);
    const grid = prior !== undefined && at - prior >= count * bar * 0.55 &&
      at - prior < count * bar * 1.65 ? prior : at - count * bar;
    // Do not shadow the previous impact to prepare another. Prefer a pickup
    // on a measured downbeat, including variable tempo passages.
    const start = Math.max(0, grid, events.length ? events.at(-1)!.at + bar : 0);
    const shape = 0.55 + 0.2 * m.energy + 0.25 * visit / Math.max(1, ordered.length - 1);
    events.push({ at, start, index, visit, strength: m.scene === 'finale' ? 1 : clamp(shape) });
  }
  return events;
}

function curve(beats: number, fn: (u: number) => number, steps = 16): Choreography {
  return { beats, loop: false, keys: Array.from({ length: steps + 1 }, (_, i) => ({
    at: i === steps ? beats : beats * i / steps, ease: 'smooth', level: clamp(fn(i / steps)),
  })) };
}

/** Compose across cue boundaries. Layers remain ordinary editable score data.
 * No prediction is attempted on a microphone or an unknown future stream. */
export function scoreDynamics(
  cues: Cue[], map: SongMap, fixtures: Fixture[], horizon: Horizon, motion: number, contrast: number,
  pickups?: Map<number, { layer: Layer; target: number }>,
) {
  if (!map.hits?.length) return;
  const roles = new Set(fixtures.filter(f => f.enabled).map(f => f.group));
  if (!roles.size) return;
  const choose = (...groups: Fixture['group'][]) => groups.find(g => roles.has(g)) ?? 'all';
  const rim = choose('rim', 'wings', 'ambient'), front = choose('center', 'ambient');
  const { study } = map;
  const events = landmarks(map, horizon);
  for (const [i, cue] of cues.entries()) {
    const t = cue.time, end = cues[i + 1]?.time ?? map.duration, span = end - t;
    const beats = span * map.bpm / 60;
    const moment = map.moments[i];
    if (beats < 1 || beats > 1024 || cue.arc?.locked || moment.scene === 'suspense' ||
        (moment.scene === 'outro' && i === cues.length - 1)) continue;
    const lead = cue.layers[leadOf(cue)];
    const [dark, body, edge] = lead.colors;
    const add = (key: string, p: Partial<Layer>) => {
      if (cue.layers.length >= 24) return;
      const layer = makeLayer({ id: cue.id + '-' + key, signal: 'off', amount: 0, speed: 0,
        effect: 'solid', inheritMotion: true, blend: 'screen', ...p });
      cue.layers.unshift(layer);
      return layer;
    };
    const notes: string[] = [];
    if (study) {
      const { bass, vocals, drums, other } = study;
      const parts = [drums, bass, vocals, other].map(band => peakIn(band, t, end));
      const names = ['drums', 'bass', 'voice', 'other instruments'];
      const dominant = names[parts.indexOf(Math.max(...parts))];
      const local = (a: Float32Array, u: number) => {
        const x = t + u * span;
        return peakIn(a, Math.max(t, x - 0.12), Math.min(end, x + 0.08));
      };
      // Vocal entry needs sustained presence. Do not let a cymbal leak or a
      // breath cause a flash. Thin the accompaniment around the singer.
      const vocal = parts[2] > 0.065 && [0, 0.2, 0.4, 0.6, 0.8].some(u => {
        const x = t + u * span;
        return peakIn(vocals, x, Math.min(end, x + 0.14)) > 0.045 &&
          peakIn(vocals, x + 0.16, Math.min(end, x + 0.34)) > 0.045;
      });
      const label = sectionAt(study, t + Math.min(0.15, span / 2));
      notes.push('Stems · ' + label + ' · ' + (Math.max(...parts) > 0.035 ? dominant : 'quiet'));
      if (vocal) {
        add('vocal', { name: 'Voice · sustained line', target: front, colors: [edge, body, edge],
          level: 0.81, choreography: curve(beats, u => Math.sqrt(local(vocals, u) * 2.6)) });
      }
      if (parts[1] > 0.06 && !['intro', 'breakdown', 'outro'].includes(moment.scene)) {
        add('sub', { name: 'Sub · bass sustain', target: choose('rim', 'ambient', 'floor'),
          colors: [body, dark, body], level: vocal ? 0.34 : 0.63, effect: 'mirror', speed: motion * 0.42,
          choreography: curve(beats, u => Math.sqrt(local(bass, u) * 1.8), 24) });
      }
      if (parts[3] > 0.12 && (vocal || parts[0] < 0.16)) {
        add('melody', { name: 'Harmony · instrumental bed', target: rim, colors: [dark, body, dark],
          level: vocal ? 0.2 : 0.47, effect: 'aurora', speed: motion * 0.27,
          choreography: curve(beats, u => Math.sqrt(local(other, u) * 1.7)) });
      }
    }
    const next = events.find(e => e.at > t && e.start < end && e.start < e.at);
    if (next && contrast > 0 && moment.scene !== 'drop' && moment.scene !== 'finale' && moment.scene !== 'outro') {
      const target = cues[next.index], future = target.layers[leadOf(target)].colors[1];
      const phase = (u: number) => clamp((t + u * span - next.start) / (next.at - next.start));
      // Chromium and Node can differ by a last bit in sin and pow. These
      // values become saved, editable instructions and bind future reviews.
      // Normalize only freshly composed keys, never operator or loaded data.
      const through = (u: number) => Number(Math.sin(Math.PI * phase(u)).toFixed(12));
      const withdrawal = (u: number) => Number((phase(u) ** 3).toFixed(12));
      // Reveal a small piece of the future palette on the perimeter, then
      // withdraw it before impact. The same continuous curve spans all cues.
      const pickup = add('promise', { name: 'Pickup · cue ' + (next.index + 1), target: rim,
        colors: [future, dark, future], effect: next.visit % 2 ? 'tracer' : 'mirror',
        speed: 0.8 * motion, level: 0.77 * contrast * next.strength, choreography: curve(beats, through) });
      if (pickup) pickups?.set(i, { layer: pickup, target: next.index });
      add('space', { name: 'Space · cue ' + (next.index + 1), colors: ['#000000', '#000000', '#000000'],
        level: 0.5 * contrast * next.strength, blend: 'normal',
        choreography: curve(beats, withdrawal) });
      notes.push('Anticipate cue ' + (next.index + 1) + ' · ' + next.at.toFixed(2) + ' s');
    }
    if (notes.length) cue.notes = [cue.notes, ...notes].filter(Boolean).join('\n').slice(0, 4000);
  }
}
