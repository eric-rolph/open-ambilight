import { type SongMap, type Scene as Role } from '../studio/songScan';
import { arrange, exitFade, firstPattern, lookPresets, nightMap, type Scene } from './score';
import { endOf, limit, spliceEdges } from './edl';
import { paintArc } from '../studio/arcDesign';
import { arcColors } from '../studio/arcLook';

export type Brief = 'concert' | 'cinema' | 'club';
export type Reels = { slot: number; brightness: number; color: number; moving: boolean }[];
export type Track = { map: SongMap; hash: string; peaks: Float32Array };
const templates = arrange();
const clamp = (n: number) => Math.min(1, Math.max(0, n));

function features(map: SongMap, start: number, end: number) {
  const moment = map.moments.findLast((m) => m.time <= start + 0.001) ?? map.moments[0];
  const { scene, energy, bass, brightness } = moment;
  const study = map.study;
  const mean = (samples: Float32Array) => {
    const begin = Math.floor(start * 50),
      stop = Math.min(samples.length, Math.ceil(end * 50));
    let value = 0;
    for (let i = begin; i < stop; i++) value += samples[i];
    return clamp((value * 2) / Math.max(1, stop - begin));
  };
  const drops = map.moments.filter(
    (m) => (m.scene === 'finale' || m.scene === 'drop') && m.time <= start + 0.001,
  );
  const hits = map.hits ?? [];
  let attacks = 0;
  for (const h of hits) if (h.time >= start && h.time < end) attacks += h.strength;
  const impact = scene === 'drop' || scene === 'finale';
  const quiet = ['intro', 'outro', 'breakdown', 'suspense'].includes(scene);
  const lift = scene === 'build';
  const rhythm = study ? mean(study.drums) : clamp(attacks / Math.max(1, end - start) / 3);
  const low = study ? mean(study.bass) : bass;
  const liftAhead = map.moments.some(
    (m) => m.time > start + 0.01 && m.time <= end + 1 && (m.scene === 'drop' || m.scene === 'finale'),
  );
  const x = [
    energy,
    brightness,
    rhythm,
    low,
    study ? mean(study.other) : brightness,
    start / map.duration,
    impact ? 1.55 : 0,
    quiet ? 1.15 : 0,
    lift ? 1.15 : 0,
    liftAhead ? 0.5 : 0,
    scene === 'finale' ? 1.3 : 0,
    scene === 'breakdown' ? 1.1 : 0,
    Math.min(1, drops.length * 0.28),
  ];
  return { x, scene, impact, quiet, lift, energy, rhythm, low, liftAhead, brightness, tone: x[4] };
}
type Features = ReturnType<typeof features>;
type Example = { vector: Features; cue: Scene; human: boolean };
function examples(cuts: Scene[], map: SongMap, human: boolean): Example[] {
  return cuts.flatMap((cue, i) =>
    human && !cue.pinned
      ? []
      : [{ cue, human, vector: features(map, cue.time, endOf(cuts, i, map.duration)) }],
  );
}
const primary = examples(templates, nightMap, false);
const library = [
  ...primary,
  ...examples(arrange('original'), nightMap, false).filter((e, i) => e.cue.look !== templates[i].look),
  { ...primary[5], cue: { ...lookPresets()[14], time: templates[5].time } },
];
const scenic = examples(arrange('scenic'), nightMap, false);
const stage: Record<Role, Scene['laser']> = {
  intro: 'off',
  groove: 'sheet',
  build: 'cone',
  suspense: 'off',
  drop: 'fan',
  finale: 'braid',
  breakdown: 'off',
  outro: 'off',
};
export function explain(map: SongMap, cue: Scene, end: number) {
  const f = features(map, cue.time, end);
  const signal =
    f.tone > f.rhythm ? 'tone ' + Math.round(100 * f.tone) : 'rhythm ' + Math.round(100 * f.rhythm);
  return [
    f.scene,
    signal + '%',
    'bass ' + Math.round(100 * f.low) + '%',
    f.liftAhead && !f.impact ? 'release ahead' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

// A small, local nearest-neighbor model. Reference shots supply
// initial labels. Pinned cues become high-weight examples on the next pass.
// Compare musical shape, not file names, source order or image URLs.
export function draft(
  cuts: Scene[],
  map: SongMap,
  brief: Brief,
  variant: number,
  reels: Reels = [],
  only?: number,
) {
  const training = [...(brief === 'cinema' ? scenic : library), ...examples(cuts, map, true)];
  const plan: Scene[] = [];
  const visits = new Map<Role, number>();
  let energy = 0;
  let lastSlot = 0;
  for (const [i, old] of cuts.entries()) {
    const end = endOf(cuts, i, map.duration);
    const f = features(map, old.time, end);
    const visit = visits.get(f.scene) ?? 0;
    visits.set(f.scene, visit + 1);
    const style =
      brief === 'cinema'
        ? variant % 2
          ? 'noir'
          : 'intimate'
        : brief === 'club'
          ? variant % 2
            ? 'pulse'
            : 'spectrum'
          : variant % 3 === 2
            ? 'tide'
            : variant % 3 === 1
              ? 'spectrum'
              : 'festival';
    const arc = paintArc(
      style,
      {
        energy: 100 * f.energy,
        bass: 100 * f.low,
        tone: 100 * f.tone,
        air: 100 * f.brightness,
        attacks: 100 * f.rhythm,
        rise: 100 * (f.energy - energy),
      },
      {
        scene: f.scene,
        index: i,
        total: cuts.length,
        beatLength: ((end - old.time) * map.bpm) / 60,
        visit,
        lastPeak: f.scene === 'finale',
      },
    );
    energy = f.energy;
    if (old.pinned || (only !== undefined && only !== i)) {
      plan.push({ ...old });
      lastSlot = old.slot ?? 0;
      continue;
    }
    const ranked = training
      .map((e) => {
        const d = e.vector.x.reduce((sum, v, k) => sum + (v - f.x[k]) ** 2, 0);
        const learned = e.human && f.scene === e.vector.scene && d < 1.6;
        const repeat = plan.at(-1)?.look === e.cue.look;
        const preference = brief === 'cinema' ? [0, 4, 5] : brief === 'club' ? [8, 9, 10, 11, 13, 14, 15] : [];
        const bias = preference.includes(e.cue.look) ? -0.8 : 0;
        const variation = variant ? 0.86 * Math.cos((variant + 1) * (e.cue.look + 1) * 2.17 + i * 1.91) : 0;
        return {
          e,
          loss:
            d +
            (learned ? -1.9 : 0) +
            (repeat && !learned && variant ? 2.4 : repeat ? 0.62 : 0) +
            bias +
            variation,
        };
      })
      .sort((a, b) => a.loss - b.loss);
    const pick = ranked.find((r) => only === undefined || r.e.cue.look !== old.look) ?? ranked[0];
    const ref = pick.e.cue;
    const original =
      map === nightMap && !variant && brief === 'concert' && !pick.e.human && old.time === ref.time;
    const tempo = brief === 'cinema' ? 0.64 : brief === 'club' ? 1.25 : 1;
    const score: Scene = {
      ...ref,
      name: old.name,
      time: old.time,
      pinned: false,
      generated: old.generated,
      slot: 0,
      inPoint: 0,
      speed: original ? ref.speed : Math.round(Math.min(200, (24 + 95 * f.rhythm + 45 * f.low) * tempo)),
      detail: original ? ref.detail : Math.round(32 + 64 * clamp(0.55 * f.energy + 0.45 * f.rhythm)),
      gain: original ? ref.gain : Math.round(55 + 40 * clamp(f.energy + 0.3 * f.low)),
      transition: f.impact || (!f.quiet && brief === 'club') ? 'cut' : 'dip',
      laser: original
        ? 'score'
        : f.quiet
          ? 'off'
          : brief === 'cinema'
            ? 'off'
            : f.lift
              ? 'tunnel'
              : f.impact
                ? (['fan', 'braid', 'wave'] as const)[(variant + i) % 3]
                : brief === 'club'
                  ? 'liquid'
                  : stage[f.scene],
      flash: brief === 'cinema' ? 0 : 1,
      power: brief === 'club' ? 88 : 82,
    };
    if (!original) {
      const colors = arcColors(arc.palette);
      if (colors && !pick.e.human) {
        score.ink = colors[0];
        score.flare = colors[2];
      }
      score.speed = Math.round(0.48 * score.speed + 0.52 * arc.motion * tempo);
      if (ref.look >= firstPattern) {
        // Keep sweeps in time across tracks. Never quantize a hand-set speed.
        score.speed = f.quiet ? 50 : f.lift && f.liftAhead ? 200 : f.impact && brief === 'club' ? 150 : 100;
      }
      score.gain = Math.round(0.38 * score.gain + 0.62 * arc.level);
    }
    if (pick.e.human && pick.e.vector.scene === f.scene) {
      Object.assign(score, {
        laser: ref.laser,
        flash: ref.flash,
        power: ref.power,
        speed: ref.speed,
        gain: ref.gain,
        transition: ref.transition,
      });
    }
    if (reels.length && !f.quiet && (i % 2 === 1 || f.impact || only !== undefined)) {
      const cost = (r: Reels[number]) =>
        Math.abs(r.brightness - (0.25 + 0.42 * f.energy)) +
        Math.abs(r.color - f.low) * 0.4 +
        (r.moving === f.impact ? 0 : 0.24) +
        (lastSlot === r.slot ? 0.7 : 0);
      score.slot = [...reels].sort((a, b) => cost(a) - cost(b))[0].slot;
      const prev = plan.at(-1);
      if (prev && prev.slot === score.slot) score.inPoint = (prev.inPoint ?? 0) + score.time - prev.time;
      if ((score.inPoint ?? 0) > 86400) score.inPoint = 0;
    }
    // The incoming transition and look set the previous shot's exit.
    // Repaint freely unless doing so would rewrite those protected frames.
    const prev = cuts[i - 1];
    if (prev?.pinned && exitFade(prev, score) !== exitFade(prev, old)) {
      if (old.transition === 'cut') score.transition = 'cut';
      else if (score.transition === 'cut') score.transition = 'hit';
      if (exitFade(prev, score) !== exitFade(prev, old)) score.look = old.look;
    }
    plan.push(score);
    lastSlot = score.slot ?? 0;
  }
  return plan;
}

export function initialCuts(map: SongMap) {
  if (map === nightMap) {
    // Start with the same arrangement as the Studio demo. Slot zero tells
    // the deck to return to the generator after a live take or undo.
    return arrange().map(c => ({ ...c, slot: 0, inPoint: 0 }));
  }
  const cuts: Scene[] = [];
  for (const m of map.moments) {
    if (
      cuts.length >= 512 ||
      m.time >= map.duration - 0.25 ||
      (cuts.length && m.time - cuts.at(-1)!.time < 0.25)
    )
      continue;
    cuts.push({
      ...templates[0],
      name: m.scene[0].toUpperCase() + m.scene.slice(1),
      time: cuts.length ? m.time : 0,
    });
  }
  if (!cuts.length) throw Error('No sections detected in this track.');
  return draft(cuts, map, 'concert', 0);
}

export type Pace = 'keep' | 'phrases' | 'fast';

// Only replace subdivisions made by the timing pass. A pin protects both
// edges of the shot, even if the next boundary was created automatically.
export function recut(cuts: Scene[], map: SongMap, pace: Pace) {
  if (pace === 'keep') return cuts;
  const anchors = cuts.filter((c, i) => !i || !c.generated || c.pinned || cuts[i - 1].pinned);
  const budget = limit - anchors.length;
  const beat = 60 / map.bpm;
  const extras: Scene[] = [];
  for (const [i, cue] of anchors.entries()) {
    if (cue.pinned || extras.length >= budget) continue;
    const end = endOf(anchors, i, map.duration);
    const min = Math.max(0.8, beat * (pace === 'fast' ? 3 : 7));
    if (end - cue.time < min * 2) continue;
    const candidates: { time: number; weight: number; name: string }[] = [];
    const propose = (time: number, weight: number, name: string) => {
      if (time - cue.time >= min && end - time >= min) candidates.push({ time, weight, name });
    };
    for (const m of map.moments) {
      if (
        m.time <= cue.time ||
        m.time >= end ||
        ['intro', 'outro', 'breakdown', 'suspense'].includes(m.scene)
      )
        continue;
      propose(
        m.time,
        2 + m.energy + (m.scene === 'drop' || m.scene === 'finale' ? 1 : 0),
        m.scene === 'build' ? 'Lift' : 'Return',
      );
    }
    const f = features(map, cue.time, end);
    if (!f.quiet) {
      for (const h of map.hits ?? []) {
        if (h.time <= cue.time || h.time >= end || h.strength < 0.32) continue;
        const bar = (h.time - map.offset) / (4 * beat);
        const downbeat = 1 - Math.min(1, Math.abs(bar - Math.round(bar)) * 16);
        const weight = h.strength + 0.48 * downbeat + (h.band === (f.lift ? 'high' : 'low') ? 0.28 : 0);
        if (weight > 0.85)
          propose(h.time, weight, h.band === 'high' ? 'Glint' : h.band === 'mid' ? 'Answer' : 'Pulse');
      }
    }
    const interval = beat * (pace === 'fast' ? (f.lift || f.impact ? 5 : 9) : 16);
    const count = Math.min(budget - extras.length, Math.floor((end - cue.time) / interval));
    const selected: number[] = [];
    for (const c of candidates.sort((a, b) => b.weight - a.weight || a.time - b.time)) {
      if (selected.length >= count) break;
      if (selected.some((t) => Math.abs(t - c.time) < min)) continue;
      selected.push(c.time);
      // A new subdivision has its own edge. Inheriting an anchor's
      // release would make a second identical timing pass change the list.
      extras.push({ ...cue, time: c.time, name: c.name, generated: true, transition: 'cut' });
    }
  }
  return spliceEdges(cuts, [...anchors, ...extras].sort((a, b) => a.time - b.time));
}

// Reproducible example of the exact same pass available in the editor.
export function clubEdit() {
  const cuts = initialCuts(nightMap);
  cuts[0].pinned = true;
  return draft(recut(cuts, nightMap, 'fast'), nightMap, 'club', 1);
}
