import { rankHeads, axes, along, pointAim } from './heads';
import { pathMover } from './focusPath';
import { fieldKept } from './programFields';
import { trackingAt } from './tracking';
import { cueDuration } from './transition';
import { cook } from './recipeDesk';
import type { Show, Cue, Fixture, Venue } from './model';
import type { CadChange } from './mvrCad';
import { cadDynamicImpact, type CadDynamicImpact } from './cadDynamicImpact';

export type CadCue = {
  index: number;
  slot?: number;
  name: string;
  incomingFade?: boolean;
  layers: number;
  effects: string[];
  paths: number;
  tracked: number;
  focuses: number;
  adjusted: number;
  skipped: number;
};

function restoredAim(f: Fixture, next: Fixture, v: Venue, aim: Cue['focus'][string]) {
  // The beam model solves the ordinary, level overhead hang. Do not guess
  // a deck hit for a side-mounted instrument, a static unit or a sky beam.
  if (
    f.group === 'floor' ||
    !pathMover(f) ||
    !pathMover(next) ||
    f.y >= 1 ||
    f.rotation ||
    f.mvr?.basis?.some((n, i) => Math.abs(n - (i % 4 === 0 ? 1 : 0)) > 1e-6)
  )
    return;
  const { ray } = axes(f, aim);
  if (ray.y <= 1e-6) return;
  const hit = along(f, v, ray, ((1 - f.y) * v.height) / ray.y);
  return pointAim(next, v, { ...hit, y: 1 });
}

/** Conservative reference impact, not a claim that each beam visibly changes.
 * A moved head can also reorder the wings of a fan on unchanged neighbours. */
export function reconcileChoreography(
  show: Show,
  fixtures: Fixture[],
  changes: CadChange[],
  reaim: boolean,
  membership: ReadonlySet<string> = new Set(),
) {
  const mounts = new Map<string, number>();
  const rotated = new Set<string>();
  const affected = new Set(membership);
  for (const edit of changes) {
    if (!edit.selected || edit.field === 'name' || edit.field === 'plotFocus' || edit.field === 'hang')
      continue;
    const id = show.fixtures[edit.row].id;
    if (edit.field === 'xyz') mounts.set(id, edit.row);
    if (edit.field === 'axes') rotated.add(id);
    affected.add(id);
  }
  const rows: CadCue[] = [];
  const impact = {
    rows,
    cues: 0,
    steps: 0,
    adjusted: 0,
    skipped: 0,
    reordered: 0,
    dynamic: undefined as CadDynamicImpact | undefined,
  };
  const next = { ...show, fixtures };
  if (!affected.size) return { next, impact };
  const routed = new Set<string>();
  if (mounts.size || membership.size || rotated.size) {
    impact.dynamic = cadDynamicImpact(show, next);
    for (const r of impact.dynamic.rows) routed.add((r.slot ?? 'main') + '/' + r.index);
  }
  if (mounts.size || membership.size) {
    const before = rankHeads(show.fixtures);
    for (const [id, rank] of rankHeads(fixtures)) {
      const from = before.get(id);
      if (!from || from.side !== rank.side || from.index !== rank.index || from.fraction !== rank.fraction) {
        affected.add(id);
        impact.reordered++;
      }
    }
  }
  const groups = new Set(
    [...fixtures, ...show.fixtures].filter((f) => affected.has(f.id)).map((f) => f.group),
  );
  const proposed = new Map(fixtures.map((f) => [f.id, f]));
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  function stack(cues: Cue[], slot?: number) {
    let previousDirect = false;
    const result = cues.map((cue, index) => {
      const layers = cue.layers.filter(
        (l) =>
          l.enabled &&
          (l.mask ? l.mask.some((id) => affected.has(id)) : l.target === 'all' || groups.has(l.target)),
      );
      const tracking = trackingAt(cues, cue);
      const recipeAim = new Set<string>();
      const recipeEffects = new Set<string>();
      for (const r of cue.recipes ?? []) {
        const { p, members } = cook(show.desk!, r, patch);
        for (const m of members)
          if (affected.has(m.id)) {
            recipeEffects.add('Preset ' + p.n + ' · ' + p.attr);
            if (p.attr === 'pan' || p.attr === 'tilt') recipeAim.add(m.id);
          }
      }
      let tracked = 0;
      if (tracking) for (const id of tracking.keys()) if (affected.has(id)) tracked++;
      const highlights = Object.keys(cue.focus).filter((id) => affected.has(id));
      // During a timed transition the previous look still owns part of the
      // output even when the incoming look targets completely different units.
      const incomingFade = slot === undefined && previousDirect && cueDuration(cue) > 0;
      previousDirect =
        !!(layers.length || tracked || highlights.length || recipeEffects.size) ||
        routed.has((slot ?? 'main') + '/' + index);
      // Staggers and spatial layers can depend on patch order and count.
      if (!previousDirect && !incomingFade && !membership.size) return cue;
      if (slot === undefined) impact.cues++;
      else impact.steps++;
      const row: CadCue = {
        index,
        slot,
        name: cue.name,
        ...(incomingFade ? { incomingFade: true } : {}),
        layers: layers.length,
        effects: [...new Set(layers.map((l) => l.effect)), ...recipeEffects],
        paths: layers.filter((l) => l.focusPath?.active || l.point).length,
        tracked,
        focuses: highlights.length,
        adjusted: 0,
        skipped: 0,
      };
      rows.push(row);
      if (!reaim) return cue;
      let focus = cue.focus;
      for (const id of highlights) {
        const i = mounts.get(id);
        if (i === undefined) continue;
        const carried = tracking?.get(id);
        const locked =
          rotated.has(id) ||
          cue.arc?.locked ||
          fieldKept(cue, 'focus') ||
          recipeAim.has(id) ||
          carried?.pan !== undefined ||
          carried?.tilt !== undefined ||
          !!cue.marks?.[id];
        const aim = locked
          ? undefined
          : restoredAim(show.fixtures[i], proposed.get(id)!, show.venue, focus[id]);
        if (!aim) {
          row.skipped++;
          impact.skipped++;
          continue;
        }
        if (focus === cue.focus) focus = { ...focus };
        focus[id] = { pan: aim.pan, tilt: aim.tilt };
        row.adjusted++;
        impact.adjusted++;
      }
      return focus === cue.focus ? cue : { ...cue, focus };
    });
    return result.some((c, i) => c !== cues[i]) ? result : cues;
  }
  next.cues = stack(show.cues);
  if (show.executors) {
    const updated = show.executors.map((x) => {
      const steps = stack(x.steps, x.slot);
      return steps === x.steps ? x : { ...x, steps };
    });
    if (updated.some((x, i) => x !== show.executors![i])) next.executors = updated;
  }
  return { next, impact };
}
