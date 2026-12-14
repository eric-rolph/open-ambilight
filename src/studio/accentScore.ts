import { clamp, type Cue, type Fixture, type Layer } from './model';
import type { Choreography, Keyframe } from './choreography';
import type { MusicHit, SongMap } from './songScan';
import { makeLayer } from './presets';
import { leadOf } from './figures';
import { hue, pigment } from './harmony';

import { scoreFlashes } from './flashScore';

export const accentStyles = {
  concert: 'Concert · trade banks',
  photographic: 'Camera flashes · accent musical hits',
  detail: 'Subtle · highlight notes',
  off: 'Off · section looks only',
};
export type AccentStyle = keyof typeof accentStyles;
type Hit = { at: number; level: number };

// Choose an attack inside each musical window, not a synthetic pulse at
// its edge. Keep competing grace notes apart and preserve the real timing.
function selectHits(notes: Hit[], span: number, limit: number, separation: number): Hit[] {
  const result: Hit[] = [];
  const width = Math.max(span / limit, separation);
  let index = 0;
  for (let part = 0; part < limit && index < notes.length; part++) {
    let best: Hit | undefined;
    const after = (result.at(-1)?.at ?? -Infinity) + separation;
    // Float roundoff at a bar line must not move a kick to the prior window.
    while (index < notes.length && notes[index].at < (part + 1) * width - 1e-7) {
      const hit = notes[index++];
      if (hit.at < after || hit.at >= span - 0.08) continue;
      if (!best || hit.level > best.level + 1e-7) best = hit;
    }
    if (best) result.push(best);
  }
  return result;
}

// Up to ten peaks per part. Envelope endpoints are shared where decays
// overlap. Gain is sampled on the musical clock even if motion is slowed.
function envelope(hits: Hit[], beats: number, release: number, pedestal = 0): Choreography {
  const keys: Keyframe[] = [];
  const add = (at: number, level: number) => {
    if (keys.length && at <= keys.at(-1)!.at + 1e-7) keys.pop();
    keys.push({ at, ease: 'smooth', level });
  };
  add(0, pedestal);
  hits.forEach(({ at, level }, i) => {
    const up = Math.max(0, at - 0.14);
    if (up > keys.at(-1)!.at + 0.02) add(up, pedestal);
    add(at < 1e-7 ? 0 : at, level);
    add(Math.min(at + release, hits[i + 1] ? hits[i + 1].at - 0.14 : beats), pedestal);
  });
  add(beats, pedestal);
  return { beats, loop: false, keys };
}

function banks(fixtures: Fixture[]) {
  // Use stage coordinates, never patch order or a manufacturer's fixture
  // names. Keep the house-facing paths away from fixed specials.
  const enabled = fixtures.filter(f => f.enabled);
  const movers = enabled.filter(f => f.kind === 'moving_head' && f.focus !== 'Key light' && f.tilt >= -40);
  const ranks = (group: Fixture['group']) => movers.filter(f => f.group === group)
    .sort((a, b) => a.x - b.x || a.depth - b.depth || a.y - b.y || a.id.localeCompare(b.id));
  const top = ranks('truss'), sides = ranks('wings'), floor = ranks('floor');
  const heads = top.length >= 4 ? top : sides.length >= 4 ? sides : floor;
  // Sample a spaced row of mirror pairs. Leave the rest of the roof on
  // the continuous look. Mask size stays bounded even on touring plots.
  const center = heads.length ? (heads[0].x + heads.at(-1)!.x) / 2 : 0.5;
  const leftRow = heads.filter(f => f.x < center - 1e-6);
  const rightRow = heads.filter(f => f.x > center + 1e-6)
    .sort((a, b) => b.x - a.x || a.depth - b.depth || a.y - b.y || a.id.localeCompare(b.id));
  const half = Math.min(leftRow.length, rightRow.length);
  const step = Math.max(1, Math.ceil(half / 10));
  const left: string[] = [], right: string[] = [];
  for (let i = Math.floor(step / 2); i < half; i += step) {
    left.push(leftRow[i].id);
    right.push(rightRow[i].id);
  }
  const pair = (odd: boolean) => left.flatMap((id, i) => i % 2 === Number(odd) ? [id, right[i]] : []);
  const roles = new Set(enabled.map(f => f.group));
  const bass = roles.has('floor') ? 'floor' : roles.has('ambient') ? 'ambient' : 'all';
  const pixel = roles.has('rim') ? 'rim' : roles.has('center') ? 'center' : 'all';
  const walls = enabled.filter(f => f.kind === 'moving_head' && f.group === 'floor' &&
    f.focus === 'Rock face' && f.tilt < -40).sort((a, b) => a.x - b.x || a.id.localeCompare(b.id));
  return {
    roles, bass, pixel, left, right, inner: pair(false), outer: pair(true),
    walls: walls.slice(0, 48).map(f => f.id),
    strip: enabled.length === 1 && enabled[0].kind === 'strip',
    front: heads !== floor && floor.length >= 4 ? floor.slice(0, 48).map(f => f.id) : [],
  } as const;
}

const paths = ['canopy', 'lattice', 'wavefront', 'rake', 'zipper', 'flyout'] as const;

// This pass runs on freshly generated cues only. What gets saved is ordinary
// layer data with masks and editable keyframes, never a hidden playback effect.
export function scoreAccents(
  cues: Cue[], map: SongMap, fixtures: Fixture[], style: AccentStyle, motion: number, contrast: number,
  autoColor = true,
) {
  if (style === 'off' || !map.hits?.length) return;
  const reserved = new Set(cues.flatMap(c => c.layers.flatMap(l => l.mask ?? [])));
  const rig = banks(fixtures.filter(f => !reserved.has(f.id)));
  if (!rig.roles.size) return;
  const flashes = style === 'photographic' ? scoreFlashes(map) : [];
  const flashBank = fixtures.filter(f => f.enabled && !reserved.has(f.id) &&
    f.focus !== 'Key light' && ['matrix', 'strip', 'ring', 'arch', 'spot'].includes(f.kind));
  const tiles = flashBank.filter(f => f.kind === 'matrix');
  const lamps = tiles.length ? tiles : flashBank;
  const concert = style === 'concert';
  const bps = map.bpm / 60;
  let cursor = 0, peak = 0;
  for (const [i, cue] of cues.entries()) {
    const moment = map.moments[i];
    const end = cues[i + 1]?.time ?? map.duration;
    const beats = (end - cue.time) * bps;
    const scene = moment.scene;
    const hit = scene === 'drop' || scene === 'finale';
    const quiet = scene === 'intro' || scene === 'breakdown' || scene === 'outro';
    const next = map.moments[i + 1]?.scene;
    const turn = hit ? peak++ : i + peak;
    const selected: MusicHit[] = [];
    while (cursor < map.hits.length && map.hits[cursor].time < end) {
      const event = map.hits[cursor++];
      if (event.time >= cue.time && event.strength > 0 && event.strength <= 1) selected.push(event);
    }
    if (scene === 'suspense' || !selected.length || beats < 1 || beats > 1024 || cue.arc?.locked) continue;
    const lead = cue.layers[leadOf(cue)];
    const [dark, body, edge] = lead.colors;
    // Keep the composer's accent when it already contrasts with the body.
    // Never introduce a new hue if the designer chose a harmony rule.
    const distance = Math.abs((hue(body) - hue(edge) + 540) % 360 - 180);
    const counter = autoColor && distance < 85 && !quiet && contrast > 0.35
      ? pigment(hue(body) + (turn % 2 ? 151 : 209), 0.9) : edge;
    const notes: Hit[] = [], kicks: Hit[] = [];
    for (const event of selected) {
      const at = (event.time - cue.time) * bps;
      const low = event.band === 'low';
      const voice = event.band === (scene === 'build' ? 'high' : 'mid') ? 1 : 0.85;
      const level = 0.45 + 0.55 * event.strength * (low ? 1 : voice);
      if (low) kicks.push({ at, level });
      else notes.push({ at, level });
    }
    const mirror = turn % 2 === 1 && rig.outer.length > 0;
    const masks = mirror ? [rig.inner, rig.outer] : [rig.left, rig.right];
    const aerial = concert && masks.every(m => m.length) && motion > 0;
    const upper = selectHits(notes, beats, aerial ? 18 : 8, Math.max(0.3 * bps, quiet ? 1.35 : 0.64));
    const splitBass = hit && rig.front.length >= 8 && motion > 0;
    const lows = selectHits(kicks, beats, splitBass ? 20 : beats >= 15.9 && beats <= 16.1 ? 8 : 10,
      Math.max(0.35 * bps, 0.8));
    let count = 0;
    const add = (part: Partial<Layer>) => {
      if (cue.layers.length >= 24) return;
      const layer = makeLayer({
        id: cue.id + '-part' + ++count, effect: 'solid', signal: 'off', amount: 0,
        blend: 'screen', inheritMotion: true, speed: 0, ...part,
      });
      cue.layers.unshift(layer);
    };
    if (style === 'photographic') {
      if (!lamps.length || quiet) continue;
      const accents = flashes.filter(f => f.time >= cue.time && f.time < end - .18);
      // Split the pixels into two interleaved sets. Drop hits take both.
      for (const side of [0, 1]) {
        const mask = lamps.filter((_, n) => n % 2 === side).slice(0, 64).map(f => f.id);
        const strikes = accents.filter((f, n) => f.kind === 4 || f.time === cue.time ||
          lamps.length === 1 || (turn + n) % 2 === side)
          .map(f => ({ at: (f.time - cue.time) * bps, level: f.strength }));
        if (!mask.length || !strikes.length) continue;
        const tint = side ? '#ffeedc' : '#e3f5ff';
        add({ name: 'Camera flash · ' + (side ? 'B' : 'A'), target: 'all', mask,
          colors: [tint, tint, tint], level: .55 + .38 * contrast,
          choreography: envelope(selectHits(strikes, beats, 8, bps), beats, .19 * bps) });
      }
      continue;
    }
    // Keep alternate fixtures dark enough that the answer reads against
    // a steady fan. Shorten the last lift only when a release follows.
    if (concert && !quiet && !rig.strip) {
      for (const layer of cue.layers) {
        if (layer.name === 'Aerial color') layer.level *= 1 - 0.5 * contrast;
        else if (layer.name === 'Shadow') layer.level *= 1 - 0.35 * contrast;
      }
      if (rig.roles.has('center') && !cue.layers.some(l => l.target === 'center')) {
        add({
          name: 'Echo · video wall', target: 'center', effect: turn % 2 ? 'vortex' : 'curtain',
          colors: [dark, body, dark], speed: 0.42 * motion, level: 0.52, signal: 'mid', amount: 0.45,
        });
      }
      if (rig.walls.length && motion > 0) {
        add({
          name: 'Canyon · reflected color', target: 'floor', mask: [...rig.walls],
          colors: [counter, counter, counter], blend: 'normal', effect: 'fan',
          level: hit ? 0.98 : 0.82, signal: 'mid', amount: 0.2,
          inheritMotion: false, speed: 0.46 * motion, travel: 0.5, phase: 0.85,
          gobo: hit ? 'open' : turn % 2 ? 'petals' : 'bars', zoom: hit ? 17 : 12,
        });
      }
    }
    if (concert && !quiet && lows.length) {
      const floor = rig.front.length && motion > 0;
      // Split a big downstage line into interleaved mirror pairs. The first
      // bank lands on the kick, the other gets the next one at full tempo.
      const banks = splitBass ? 2 : 1;
      for (let index = 0; index < banks; index++) {
        const strikes = lows.filter((_, j) => j % banks === index);
        if (!strikes.length) continue;
        const color = index === 0 ? counter : edge;
        add({
          name: index ? 'Bass · reply' : 'Bass · downstage', target: rig.bass, colors: [color, body, edge],
          level: hit ? 1 : 0.89, effect: rig.strip ? 'radial' : 'solid', blend: floor ? 'normal' : 'screen',
          ...(floor ? {
            mask: rig.front.filter((_, k, row) => Math.min(k, row.length - 1 - k) % banks === index),
            movement: paths[(turn + 2) % paths.length],
            travel: Math.min(0.86, motion * 0.77), speed: clamp(Math.round(beats / 12), 1, 4),
            zoom: 4.5, iris: 0.88, phase: 0.65, spread: 0.91,
          } : { speed: motion }),
          choreography: envelope(strikes, beats, hit ? 1.4 : 0.91, hit ? 0.12 : 0),
        });
      }
    }
    const parts = aerial ? 2 : 1;
    for (let part = 0; part < parts; part++) {
      const hits = upper.filter((_, j) => j % parts === part).slice(0, 10);
      if (!hits.length) continue;
      const side = (part + turn) % 2;
      const color = side ? counter : body;
      add({
        name: (part ? 'Answer' : 'Call') + ' · ' +
          (aerial ? (mirror ? ['Odd pairs', 'Even pairs'] : ['Left', 'Right'])[side] : 'Pixels'),
        target: aerial ? 'all' : rig.pixel,
        colors: [color, color, color], level: concert ? 1 : 0.54,
        blend: aerial && !quiet ? 'normal' : 'screen',
        ...(aerial ? {
          mask: [...masks[side]], movement: quiet ? 'pendulum' : paths[(turn + 1) % paths.length],
          speed: clamp(Math.round(beats / (quiet ? 22 : 12)), 1, 4), phase: mirror ? 0.56 : 0.22,
          travel: Math.min(0.97, motion * (quiet ? 0.35 : 0.91)), spread: 0.95,
          zoom: quiet ? 4.5 : 3.5, iris: 0.96, frost: 0.025, gobo: 'open',
        } : { effect: turn % 2 ? 'mirror' : 'tracer', speed: motion }),
        choreography: envelope(hits, beats, quiet ? 2.1 : scene === 'build' ? 0.56 : 0.86),
      });
    }
    if (concert && scene === 'build' && (next === 'drop' || next === 'finale') && contrast > 0) {
      add({
        name: 'Breath · before release', colors: ['#000000', '#000000', '#000000'],
        level: 0.88 * contrast, blend: 'normal',
        choreography: { beats, loop: false, keys: [
          { at: 0, level: 0, ease: 'hold' },
          { at: beats - 0.62, level: 0, ease: 'smooth' },
          { at: beats - 0.11, level: 1, ease: 'hold' },
          { at: beats, level: 1, ease: 'hold' },
        ] },
      });
    }
  }
}
