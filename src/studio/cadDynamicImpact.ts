import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { isHousePath } from './aerial';
import { followsArcColor } from './arcColor';
import type { Executor } from './executors';
import { pathMover } from './focusPath';
import { movementPriority, pathFor, rankHeads } from './heads';
import { groups, moves, type Cue, type Fixture, type Layer, type Show } from './model';
import { effectField, localEffect, project, type Field } from './motion';
import { pixelInput, pixelKind, pixelLooks, pixelMaps, pixelTitle, type PixelTarget } from './pixelLook';
import { RecipeRuntime } from './recipeDesk';
import { SpeedMasters } from './speedMasters';
import { trackingAt, type TrackedLook } from './tracking';
import { compilePartClocks, individualWindow, waveRank, type DetailLane } from './transition';

export type CadDynamicRow = {
  index: number;
  slot?: number;
  name: string;
  kind: 'Layer' | 'Pixels' | 'Movement' | 'Stagger';
  label: string;
  detail: string;
  ids: string[];
};
export type CadDynamicImpact = {
  added: number;
  removed: number;
  reordered: number;
  remapped: number;
  rows: CadDynamicRow[];
};

function rig(fixtures: Fixture[]) {
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const ordinal = new Map(fixtures.map((f, i) => [f.id, i]));
  const ranks = rankHeads(fixtures);
  const single = fixtures.length === 1;
  const strips = fixtures.every((f) => f.kind === 'strip');
  const coordinates = (f: Fixture) => computeFixtureLedCoords(f, f.ledCount);
  const surfaces = new Map<PixelTarget, ReturnType<typeof pixelMaps>>();
  function surface(target: PixelTarget) {
    let map = surfaces.get(target);
    if (!map) {
      map = pixelMaps(fixtures, target, coordinates);
      surfaces.set(target, map);
    }
    return map;
  }
  return { fixtures, byId, ordinal, ranks, single, strips, surface, coordinates };
}
type Rig = ReturnType<typeof rig>;

function changed(a: Float32Array | Uint16Array, b: Float32Array | Uint16Array) {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; ++i) if (a[i] !== b[i]) return true;
  return false;
}

function changedSurface(a: Rig, b: Rig, target: PixelTarget, id: string) {
  const old = a.surface(target).get(id),
    next = b.surface(target).get(id);
  return !old || !next || old.footprint !== next.footprint || changed(old.xy, next.xy);
}

function movedEmitters(f: Fixture, g: Fixture) {
  return !(
    f.kind === g.kind &&
    f.x === g.x &&
    f.y === g.y &&
    f.width === g.width &&
    f.height === g.height &&
    f.rotation === g.rotation &&
    f.ledCount === g.ledCount
  );
}

function route(f: Fixture, tracks: ReadonlySet<PixelTarget>) {
  const bank = pixelInput(f);
  if (!bank) return;
  if (tracks.has(bank)) return bank;
  const kind = pixelKind(bank);
  if (tracks.has(kind)) return kind;
}

function field(cue: Cue, l: Layer, r: Rig, f: Fixture) {
  if (l.effect === 'solid') {
    if (!followsArcColor(cue, l)) return;
    if (r.single && f.kind === 'strip') return 'local';
  }
  if (localEffect(l.effect) && f.ledCount > 1) return 'local';
  return effectField(l.effect) ?? 'stage';
}

function recipients(l: Layer) {
  const mask = l.mask && new Set(l.mask);
  return (f: Fixture) => (mask ? mask.has(f.id) : l.target === 'all' || l.target === f.group);
}

/** The renderer visits layers back to front, replacing a lower choice on ties. */
function leader(f: Fixture, enabled: Layer[], matches: Map<Layer, (f: Fixture) => boolean>) {
  let best = -1,
    winner: Layer | undefined;
  for (const l of enabled) {
    if (!l.level || !matches.get(l)!(f)) continue;
    const priority = movementPriority(l, !l.focusPath?.active || pathMover(f));
    if (priority > best) {
      best = priority;
      winner = l;
    }
  }
  return winner;
}

function motion(
  cue: Cue,
  f: Fixture,
  l: Layer,
  rankOnly: boolean,
  enabled: Layer[],
  matches: Map<Layer, (f: Fixture) => boolean>,
  held?: TrackedLook,
) {
  const saved = Object.hasOwn(cue.focus, f.id);
  if (f.optic === 'hybrid') return;
  const path = pathFor(l, f);
  const axesHeld = held?.tilt !== undefined && (f.optic === 'batten' || held.pan !== undefined);
  if (l.focusPath?.active && !isHousePath(path) && pathMover(f))
    return !saved && !rankOnly && !axesHeld ? 'Focus path' : undefined;
  if (l.point && !isHousePath(path) && (!l.movement || l.movement === 'auto' || path === 'hold'))
    return !saved && !rankOnly && !axesHeld ? 'Focus point' : undefined;
  // Even with both axes held a changed phase can still rotate a projected
  // pattern or alter the automatically sampled zoom envelope.
  const active = (row: Layer) => row.level && matches.get(row)!(f);
  const pattern = enabled.find((row) => row.gobo && active(row))?.gobo ?? f.gobo;
  const rotation = held?.gobo === undefined && pattern && pattern !== 'open';
  const automaticZoom =
    held?.zoom === undefined &&
    f.zoom === undefined &&
    !f.optic &&
    !l.point &&
    !enabled.some(
      (row) =>
        active(row) && (row.zoom !== undefined || row.choreography?.keys.some((k) => k.zoom !== undefined)),
    );
  const optical = rotation ? 'Pattern rotation' : undefined;
  if (
    path === 'hold' ||
    cue.arc?.motion === 0 ||
    (l.travel === 0 && !l.choreography?.keys.some((k) => k.travel))
  )
    return optical;
  if (saved && (!l.movement || l.movement === 'auto')) return optical;
  if (isHousePath(path) && (saved || f.focus === 'Key light' || f.tilt < -40 || f.kind === 'spot'))
    return optical;
  if (rankOnly) {
    if (!f.optic && path === 'wave' && f.tilt >= -40)
      return optical || (automaticZoom ? 'Auto zoom' : undefined);
    if (f.optic === 'batten' && (path === 'pendulum' || path === 'sweep')) return optical;
    if (
      enabled.length === 1 &&
      l.effect === 'fan' &&
      !l.movement &&
      l.phase === undefined &&
      l.travel === undefined &&
      !l.choreography &&
      !f.optic
    )
      return optical;
  }
  if (axesHeld) return optical || (automaticZoom ? 'Auto zoom' : undefined);
  return moves[path];
}

function shift(
  cue: Cue,
  a: Rig,
  b: Rig,
  f: Fixture,
  g: Fixture,
  clocks: ReturnType<typeof compilePartClocks>,
) {
  const t = cue.transition!;
  const order = t.order!;
  const rank = (r: Rig, unit: Fixture) =>
    r.single ? 0 : waveRank(order, unit.x, r.ordinal.get(unit.id)! / (r.fixtures.length - 1));
  const pixels = (r: Rig, unit: Fixture) => r.single && unit.kind === 'strip' && unit.ledCount > 1;
  const singleChange = pixels(a, f) !== pixels(b, g);
  if (!singleChange && rank(a, f) === rank(b, g)) return false;
  const row = clocks?.rows.get(f.id);
  const open = (lane: DetailLane) => !individualWindow(t, f.id, lane) && (singleChange || !row?.[lane]);
  return (
    open('up') || open('down') || open('color') || (a.ranks.has(f.id) && (open('position') || open('beam')))
  );
}

/** Hold the original programming fixed on both patches. Counts refer to
 * routing, projection and rank dependencies, before mixing or blackout.
 * Muted fixtures still establish projection bounds, spread and fade order. */
export function cadDynamicImpact(before: Show, after: Show): CadDynamicImpact {
  const a = rig(before.fixtures),
    b = rig(after.fixtures);
  const all = new Set([...a.byId.keys(), ...b.byId.keys()]);
  const added = all.size - a.byId.size,
    removed = all.size - b.byId.size;
  const reordered = new Set<string>(),
    moved = new Set<string>(),
    remapped = new Set<string>();
  const samples = new Map<string, Set<Field>>();
  // A whole wall can move while the pixel tracks hide every ordinary
  // layer. Only project layer fields that are actually read by the cue.
  function changedField(f: Fixture, g: Fixture, k: Field) {
    let fields = samples.get(f.id);
    if (!fields) {
      const old = project(a.coordinates(f), a.strips, a.single);
      const next = project(b.coordinates(g), b.strips, b.single);
      fields = new Set((Object.keys(old) as Field[]).filter((field) => changed(old[field], next[field])));
      samples.set(f.id, fields);
    }
    return fields.has(k);
  }
  const layers = new Set<string>(),
    timing = new Set<string>();
  const rows: CadDynamicRow[] = [];
  const recipes = new RecipeRuntime(),
    clock = new SpeedMasters();
  const rerouted = new Set<string>();
  let surfaceChange = false;
  for (const id of all) {
    const f = a.byId.get(id),
      g = b.byId.get(id);
    if (!f || !g) {
      layers.add(id);
      if (pixelInput((f ?? g)!)) surfaceChange = true;
      continue;
    }
    const old = a.ranks.get(id),
      next = b.ranks.get(id);
    if (old && next && (old.side !== next.side || old.index !== next.index || old.fraction !== next.fraction))
      reordered.add(id);
    if (
      old &&
      next &&
      (f.x !== g.x || f.y !== g.y || f.depth !== g.depth || f.group !== g.group || f.rotation !== g.rotation)
    )
      moved.add(id);
    if (added || removed || f.x !== g.x || a.ordinal.get(id) !== b.ordinal.get(id)) timing.add(id);
    const diffs = movedEmitters(f, g);
    const feedChanged = pixelInput(f) !== pixelInput(g);
    if (feedChanged) rerouted.add(id);
    if (feedChanged || (diffs && (pixelInput(f) || pixelInput(g)))) surfaceChange = true;
    if (diffs || a.strips !== b.strips || a.single !== b.single || feedChanged || f.group !== g.group)
      layers.add(id);
  }
  const heads = new Set([...moved, ...reordered]);
  const bankChanges = new Map<PixelTarget, Set<string>>();
  function pixelChanges(target: PixelTarget) {
    let ids = bankChanges.get(target);
    if (!ids) {
      ids = new Set();
      const previous = a.surface(target),
        now = b.surface(target);
      // A bank override can take a tile off the parent image even when both
      // banks share the exact same underlying normalized parent coordinates.
      for (const id of previous.keys()) if (rerouted.has(id) || changedSurface(a, b, target, id)) ids.add(id);
      for (const id of now.keys()) if (!previous.has(id)) ids.add(id);
      bankChanges.set(target, ids);
    }
    return ids;
  }

  function stack(cues: Cue[], executor?: Executor) {
    const tracking = executor?.trackingPriority !== undefined;
    const followers = executor ? before.executors!.filter((x) => x.sequenceSource === executor.id) : [];
    const motionEnabled = !executor || executor.motion || followers.some((x) => x.motion);
    for (const [index, q] of cues.entries()) {
      function record(kind: CadDynamicRow['kind'], label: string, detail: string, ids: string[]) {
        if (!ids.length) return;
        const muted = ids.filter((id) => b.byId.get(id)?.enabled === false).length;
        const linked = followers.filter((x) => kind !== 'Movement' || x.motion);
        rows.push({
          index,
          ...(executor ? { slot: executor.slot } : {}),
          name: q.name,
          kind,
          label,
          detail:
            detail +
            (muted ? ' · ' + muted + ' muted' : '') +
            (linked.length ? ' · Linked playback ' + linked.map((x) => x.slot).join(', ') : ''),
          ids,
        });
      }
      function routing(
        kind: 'Layer' | 'Pixels',
        label: string,
        ids: Iterable<string>,
        receives: (f: Fixture) => boolean,
        projected: (f: Fixture, g: Fixture) => boolean,
      ) {
        const affected: string[] = [];
        let gained = 0,
          lost = 0,
          shifted = 0;
        for (const id of ids) {
          const f = a.byId.get(id),
            g = b.byId.get(id);
          const was = f && receives(f),
            now = g && receives(g);
          if (!was && now) gained++;
          else if (was && !now) lost++;
          else if (was && now && projected(f!, g!)) shifted++;
          else continue;
          if (kind === 'Pixels' && f && g) remapped.add(id);
          affected.push(id);
        }
        record(
          kind,
          label,
          [gained && gained + ' joined', lost && lost + ' left', shifted && shifted + ' remapped']
            .filter(Boolean)
            .join(' · '),
          affected,
        );
      }
      const recipe =
        q.recipes &&
        recipes.sample(before, q, 0, before.bpm, clock, executor ? undefined : trackingAt(cues, q));
      if (
        q.transition?.stagger &&
        q.transition.order &&
        q.transition.order !== 'together' &&
        q.fade > 0 &&
        timing.size
      ) {
        const targets = tracking ? trackingAt(cues, q) : undefined;
        const prior = tracking && index ? trackingAt(cues, cues[index - 1]) : undefined;
        const clocks = compilePartClocks(q.transition, 0, q.fade, recipe?.times);
        const ids = [...timing].filter(
          (id) =>
            (!tracking || targets?.has(id) || prior?.has(id)) &&
            shift(q, a, b, a.byId.get(id)!, b.byId.get(id)!, clocks),
        );
        record(
          'Stagger',
          q.transition.order + ' · ' + Math.round(q.transition.stagger * 100) + '%',
          ids.length + (ids.length === 1 ? ' fixture changes rank' : ' fixtures change rank'),
          ids,
        );
      }
      if (tracking) continue;
      const tracks = new Set(pixelLooks(q).map((p) => p.target));
      if (surfaceChange)
        for (const target of tracks)
          routing(
            'Pixels',
            pixelTitle(target),
            pixelChanges(target),
            (f) => route(f, tracks) === target,
            (f) => !rerouted.has(f.id) || changedSurface(a, b, target, f.id),
          );
      const enabled = q.layers.filter((l) => l.enabled);
      const matches = new Map(enabled.map((l) => [l, recipients(l)]));
      if (layers.size)
        for (const l of enabled) {
          const title = l.mask ? 'Selection' : l.target === 'all' ? 'All fixtures' : groups[l.target];
          routing(
            'Layer',
            l.name + ' · ' + title,
            layers,
            (f) => matches.get(l)!(f) && (!!l.liveOverlay || !route(f, tracks)),
            (f, g) => {
              const old = field(q, l, a, f),
                next = field(q, l, b, g);
              if (old !== next) return true;
              if (!old) return false;
              return old === 'local' ? f.ledCount !== g.ledCount : changedField(f, g, old);
            },
          );
        }
      if (motionEnabled && heads.size) {
        const results = new Map<string, string[]>();
        const owners = recipe?.tracking ?? (executor ? undefined : trackingAt(cues, q));
        for (const id of heads) {
          const f = b.byId.get(id)!,
            held = owners?.get(id);
          const l = leader(f, enabled, matches);
          if (!l) continue;
          const name = motion(q, f, l, !moved.has(id), enabled, matches, held);
          if (!name) continue;
          const key = l.name + ' · ' + name;
          const ids = results.get(key);
          if (ids) ids.push(id);
          else results.set(key, [id]);
        }
        for (const [label, ids] of results) {
          const rank = ids.filter((id) => reordered.has(id)).length;
          const mount = ids.filter((id) => moved.has(id)).length;
          record(
            'Movement',
            label,
            [mount && mount + ' repositioned', rank && rank + ' changed order or spacing']
              .filter(Boolean)
              .join(' · '),
            ids,
          );
        }
      }
    }
  }
  if (layers.size || heads.size || timing.size) {
    stack(before.cues);
    for (const x of before.executors ?? []) if (x.steps.length) stack(x.steps, x);
  }
  return { added, removed, reordered: reordered.size, remapped: remapped.size, rows };
}
