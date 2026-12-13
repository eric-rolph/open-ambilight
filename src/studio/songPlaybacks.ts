import { clamp, validateShow, type Colors, type Cue, type Layer, type Show } from './model';
import { visibleColors } from './arcColor';
import { makeLayer } from './presets';
import { makeExecutor, replacePage } from './executorDesign';
import { maxPages, pageSize, validateExecutors, type Executor, type TakeEvent } from './executors';
import type { Scene } from './songScan';

const sections: [Scene, RegExp][] = [
  ['intro', /^(opening|intro|prelude)\b/i],
  ['groove', /^(groove|verse|rhythm)\b/i],
  ['build', /^(build|rise|riser|pre[- ]chorus)\b/i],
  ['suspense', /^(suspension|suspense|pause)\b/i],
  ['drop', /^(drop|chorus|hook|peak)\b/i],
  ['breakdown', /^(breakdown|break|bridge)\b/i],
  ['finale', /^(climax|finale|final chorus)\b/i],
  ['outro', /^(afterglow|outro|coda)\b/i],
];
const label = (text: string) => sections.find(([, pattern]) => pattern.test(text.trim()))?.[0];
const peak = (scene?: Scene) => scene === 'drop' || scene === 'finale';

// score.ts writes the section before the first middle dot. The lead's level
// encodes the musical dynamics and the designer's grade, not a new audio scan.
function passage(c: Cue, index: number, stack: Cue[]) {
  const layers = c.layers.filter((l) => l.enabled);
  const lead =
    layers.find((l) => /^(lead|gather) ·/i.test(l.name)) ??
    layers.slice().sort((a, b) => b.level - a.level)[0] ??
    c.layers[0];
  const energy = layers.length ? lead.level : 0;
  const scene: Scene =
    label(c.notes.split(/[·\n]/, 1)[0]) ??
    label(c.name) ??
    (index === 0
      ? 'intro'
      : index === stack.length - 1
        ? energy > 0.8
          ? 'finale'
          : 'outro'
        : energy < 0.4
          ? 'breakdown'
          : lead.effect === 'impact'
            ? 'drop'
            : 'groove');
  // A generated playback has its own layer stack. Bake in this cue's visible
  // palette while the source role and any kept color are still known.
  return { time: c.time, scene, energy, lead: { ...lead, colors: visibleColors(c, lead) } };
}
type Passage = ReturnType<typeof passage>;

/** Compose editable snapshots only. No clock, recording, device or playback state. */
export function designSongPage(
  show: Show,
  page: number,
): { executors: Executor[]; take: TakeEvent[]; summary: string } {
  validateShow(show);
  if (!Number.isInteger(page) || page < 1 || page > maxPages)
    throw Error('Choose a playback page from 1 to 8.');
  const active = show.fixtures.filter((f) => f.enabled);
  if (!active.length) throw Error('Enable at least one fixture to design song playbacks.');
  const score = show.cues.map(passage);
  const hits = score.filter((x) => peak(x.scene));
  const select = (...scenes: Scene[]) =>
    scenes.map((s) => score.find((p) => p.scene === s)).find(Boolean) ?? score[0];
  const soft = select('breakdown', 'intro', 'outro'),
    rhythm = select('groove', 'build', 'drop'),
    rise = select('build', 'groove', 'drop'),
    hit = hits[0] ?? rise,
    last = hits.at(-1) ?? hit;
  const beat = 60 / show.bpm;
  const pace = clamp(show.bpm / 120, 0.6, 1.7);
  const aerial = active.filter((f) => f.kind === 'moving_head' || f.kind === 'spot' || f.optic === 'batten');
  const group = (...targets: Layer['target'][]) =>
    targets.find((t) => active.some((f) => f.group === t)) ?? 'all';
  const wings = group('wings', rhythm.lead.target, 'truss', 'rim');
  const bank = active
    .filter((f) => wings === 'all' || f.group === wings)
    .sort((a, b) => a.x - b.x || a.depth - b.depth);
  const executors: Executor[] = [];
  function lane(name: string, source: Passage, design: Partial<Layer>[], settings: Partial<Executor>) {
    const steps = design.map((spec, i): Cue => ({
      id: 'draft',
      name: design.length > 1 ? name + ' ' + (i + 1) : name,
      time: i,
      focus: {},
      notes: source.lead.name,
      fade: Math.min(0.24, beat * 0.32),
      layers: [
        makeLayer({
          name,
          colors: [...source.lead.colors],
          level: 1,
          signal: 'off',
          amount: 0,
          speed: pace,
          spread: 0.82,
          ...spec,
        }),
      ],
    }));
    const entry = {
      ...makeExecutor((page - 1) * pageSize + executors.length + 1, steps),
      name,
      attack: beat * 0.35,
      release: beat * 0.45,
      ...settings,
    };
    executors.push(entry);
    return entry;
  }
  const veil = lane(
    'Quiet reflections',
    soft,
    [
      {
        target: group('ambient', 'rim', soft.lead.target),
        effect: 'aurora',
        speed: 0.37 * pace,
        signal: 'mid',
        amount: 0.25,
      },
    ],
    { blend: 'add', level: 0.33, attack: beat * 1.8, release: beat },
  );
  const pulse = lane(
    'Low pulse',
    rhythm,
    [
      {
        target: group('floor', rhythm.lead.target, 'center'),
        effect: 'radial',
        signal: 'kickOnset',
        amount: 0.65,
      },
    ],
    { blend: 'htp', level: 0.65, attack: beat * 0.12 },
  );
  const chase = lane(
    'Stereo relay',
    rhythm,
    Array.from({ length: 4 }, (_, i) => {
      const [a, b, c] = rhythm.lead.colors;
      const cycle: Colors[] = [
        [a, b, c],
        [b, c, a],
        [a, c, b],
        [c, b, a],
      ];
      const colors = cycle[i];
      return {
        effect: i % 2 ? 'mirror' : 'tracer',
        colors,
        target: wings,
        ...(bank.length > 1 ? { mask: bank.filter((_, k) => k % 2 === i % 2).map((f) => f.id) } : {}),
      };
    }),
    { mode: 'loop', beat: 1, level: 0.64 },
  );
  const ladder = lane(
    'Snare climb',
    rise,
    [
      {
        target: group('truss', rise.lead.target, 'wings'),
        effect: 'cascade',
        speed: 1.45 * pace,
        spread: 0.52,
        signal: 'snareOnset',
        amount: 0.43,
      },
      {
        target: group('truss', rise.lead.target, 'wings'),
        effect: 'tunnel',
        speed: 1.8 * pace,
        signal: 'buildTension',
        amount: 0.26,
      },
    ],
    { mode: 'loop', beat: 0.5, level: 0.79, release: beat * 0.2 },
  );
  const breath = lane('Hold back', rise, [{ effect: 'solid', colors: ['#000000', '#000000', '#000000'] }], {
    blend: 'multiply',
    level: 0.93,
    attack: Math.min(0.075, beat * 0.15),
    release: 0,
  });
  const wave = lane('First impact', hit, [{ effect: 'impact', spread: 0.99, signal: 'bass', amount: 0.15 }], {
    mode: 'once',
    beat: 2,
    attack: 0,
    release: beat * 0.56,
    level: 0.75,
    blend: 'add',
  });
  function flight(source: Passage, wide: boolean) {
    const paths: Layer['movement'][] = wide ? ['rake', 'flyout'] : ['canopy', 'wavefront'];
    return lane(
      aerial.length ? (wide ? 'Wide release' : 'Opening fan') : wide ? 'Spiral release' : 'Ribbon sweep',
      source,
      paths.map((movement, i) => ({
        effect: aerial.length ? (i ? 'fan' : 'mirror') : wide ? 'vortex' : 'tracer',
        ...(aerial.length
          ? {
              movement,
              mask: aerial.map((f) => f.id),
              zoom: wide ? 4.3 : 3.1,
              travel: wide ? 0.98 : 0.72,
              phase: i ? 0.75 : 0.32,
            }
          : {}),
        spread: wide ? 0.98 : 0.7,
        speed: pace * (wide ? 1.46 : 0.85),
        colors: i
          ? [source.lead.colors[2], source.lead.colors[0], source.lead.colors[1]]
          : [...source.lead.colors],
      })),
      { motion: !!aerial.length, mode: 'loop', beat: wide ? 2 : 4, attack: 0.12, level: wide ? 0.94 : 0.8 },
    );
  }
  const opening = flight(hit, false),
    finale = flight(last, true);

  const take: TakeEvent[] = [];
  let peaks = 0,
    grooves = 0;
  score.forEach(({ scene, energy, time }, i) => {
    const next = score[i + 1];
    const boundary = next?.time ?? show.duration;
    const length = boundary - time;
    // A mapped suspension already marks the intentional pause. Otherwise
    // borrow the last half-beat of the phrase before the return of the bass.
    const gap =
      scene !== 'suspense' && !peak(scene) && peak(next?.scene) ? Math.min(length * 0.25, beat * 0.5) : 0;
    const end = boundary - gap;
    const span = end - time;
    const intensity = 0.55 + 0.45 * energy;
    function play(x: Executor, gain: number, start = time, stop = end, levels: number[] = []) {
      const id = x.id;
      // Complete the release inside the phrase, even on the last cue.
      if (stop <= start) return;
      if (stop - start <= x.attack + x.release) {
        x.attack = Math.min(x.attack, (stop - start) * 0.3);
        x.release = Math.min(x.release, (stop - start) * 0.3);
      }
      const off = stop - x.release;
      const level = (at: number, v: number) =>
        take.push({ at, executor: id, action: 'level', value: Math.round(clamp(v) * 1000) / 1000 });
      level(start, gain);
      take.push({ at: start, executor: id, action: 'go' });
      const beats = Math.floor((off - start) / beat);
      levels.forEach((v, k) => {
        const offset = beat * Math.floor((beats * (k + 1)) / (levels.length + 1));
        if (beats > levels.length && start + offset < off) level(start + offset, v);
      });
      take.push({ at: off, executor: id, action: 'off' });
    }
    if (scene === 'suspense') play(breath, 0.95);
    else if (scene === 'groove') {
      const answer = grooves++ % 2 === 1;
      play(pulse, 0.78 * intensity);
      if (answer || span > beat * 4)
        play(chase, (answer ? 0.63 : 0.49) * intensity, answer ? time : time + beat * 4);
    } else if (scene === 'build') {
      play(chase, 0.41 * intensity, time, end, [0.55 * intensity, 0.71 * intensity]);
      play(ladder, 0.34 * intensity, time, end, [
        0.48 * intensity,
        0.64 * intensity,
        0.78 * intensity,
        0.95 * intensity,
      ]);
    } else if (peak(scene)) {
      const wide = peaks++ > 0 || scene === 'finale';
      play(wave, (wide ? 0.84 : 0.66) * intensity, time, Math.min(time + beat * 2 + wave.release, end));
      play(wide ? finale : opening, (wide ? 0.94 : 0.78) * intensity, time, end, [
        0.65 * intensity,
        (wide ? 0.97 : 0.82) * intensity,
      ]);
      if (wide && span > beat * 2) play(chase, 0.65 * intensity, time + beat * 2);
      if (span > beat * 8) play(pulse, 0.73 * intensity, time + beat * 8);
    } else {
      play(veil, (scene === 'breakdown' ? 0.36 : 0.24) * intensity, time, end, [
        0.34 * intensity,
        0.12 * intensity,
      ]);
    }
    if (gap > 0) play(breath, 0.91, end, boundary);
  });
  take.sort((a, b) => a.at - b.at);
  const combined = replacePage(show, executors);
  validateExecutors({ ...combined, take });
  const summary =
    score.length +
    ' cues · ' +
    show.bpm +
    ' BPM · ' +
    peaks +
    ' peaks · ' +
    take.length +
    ' actions · ' +
    (aerial.length ? 'House paths in preview' : 'Pixel choreography');
  return { executors, take, summary };
}
