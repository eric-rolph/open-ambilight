import { callNumber } from './callNumbers';
import type { Executor } from './executors';
import type { Cue, Show } from './model';
import { labelPriority } from './playbackRules';
import { fieldKept } from './programFields';
import { cook } from './recipeDesk';
import { attributeLabel, describeMove, rowAttributes, type Attribute } from './tracking';

export type FixtureImpact = {
  kind: string;
  label: string;
  detail: string;
  /** Dropping a hang membership leaves the carrier fixed. A fixture-relative anchor is different. */
  release?: 'hung';
};

type Member = { id: string; cell?: number };
const protectedField = (cue: Cue, key: string) => (fieldKept(cue, key) ? ' · Protected' : '');
const executorName = (x: Executor) => 'Playback ' + x.slot + ' · ' + x.name;

/** Stored references that a patch removal would drop or strand. Dynamic stage
 * roles, all-rig looks and pixel surfaces may render differently with fewer
 * units but do not store fixture references. This inventory describes authored
 * programming, not the transient fader state or actual output at a given time. */
export function fixtureImpacts(show: Show, ids: ReadonlySet<string>): Map<string, FixtureImpact[]> {
  const result = new Map<string, FixtureImpact[]>();
  for (const id of ids) result.set(id, []);
  if (!ids.size) return result;
  function add(id: string, kind: string, label: string, detail: string) {
    const refs = result.get(id);
    if (refs) refs.push({ kind, label, detail });
  }

  // A single strip can own thousands of grid points. Retain the cell selection
  // while reporting a pool or recipe only once per fixture.
  function selections(points: Member[], visit: (id: string, selection: string, last: boolean) => void) {
    const selected = new Map<string, Member[]>();
    for (const p of points) {
      if (!ids.has(p.id)) continue;
      const own = selected.get(p.id);
      if (own) own.push(p);
      else selected.set(p.id, [p]);
    }
    for (const [id, own] of selected) {
      const cells =
        own[0].cell === undefined
          ? 'Whole fixture'
          : own.length === 1
            ? 'Cell ' + own[0].cell
            : own.length > 8
              ? own.length + ' cells'
              : 'Cells ' + own.map((p) => p.cell).join(', ');
      visit(id, cells, own.length === points.length);
    }
  }

  const desk = show.desk;
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  const selectedGroups = new Set<number>();
  const lastMember = ' · Last member, reassign in Programmer';
  for (const g of desk?.groups ?? []) {
    selections(g.points, (id, selection, last) => {
      selectedGroups.add(g.n);
      add(id, 'Grid', 'Group ' + g.n + ' · ' + g.name, selection + (last ? lastMember : ''));
    });
  }
  for (const w of desk?.worlds ?? []) {
    for (const id of w.ids)
      add(id, 'World', 'World ' + w.n + ' · ' + w.name, 'Selection' + (w.ids.length === 1 ? lastMember : ''));
  }
  for (const p of desk?.presets ?? []) {
    if (p.members)
      selections(p.members, (id, selection, last) => {
        add(
          id,
          'Preset',
          'Preset ' + p.n + ' · ' + p.name,
          'Selective ' + p.attr + ' · ' + selection + (last ? lastMember : ''),
        );
      });
  }
  for (const entry of show.library ?? []) {
    if (entry.kind === 'group')
      for (const id of entry.values.mask ?? [])
        add(
          id,
          'Group',
          entry.name,
          'Library selection' + (entry.values.mask!.length === 1 ? ' · Last member' : ''),
        );
  }

  function stack(cues: Cue[], playback?: Executor) {
    const step = (i: number) => (playback ? 'Step ' + (i + 1) : 'Cue ' + callNumber(cues[i], i));
    const followers = playback && show.executors!.filter((x) => x.sequenceSource === playback.id);
    const owner = playback
      ? executorName(playback) +
        (playback.trackingPriority === undefined ? '' : ' · ' + labelPriority(playback)) +
        (followers?.length ? ' · Shared with playback ' + followers.map((x) => x.slot).join(', ') : '') +
        ' · '
      : '';

    // Close each sparse instruction's span at the next editing boundary
    // (including blocks, releases and cue-only restores). Keep results in show order.
    type Span = { start: number; row: FixtureImpact; released: boolean };
    const open = new Map<string, Map<Attribute, Span>>();
    const globalSteps =
      playback && !playback.assertAll ? cues.flatMap((q, i) => (q.assert === 'all' ? [i] : [])) : [];
    function close(span: Span | undefined, last: number) {
      if (!span) return;
      if (last > span.start)
        span.row.label = owner + step(span.start) + ' through ' + step(last) + ' · ' + cues[span.start].name;
      if (span.released) return;
      if (playback?.assertAll) span.row.detail += ' · Assert all on every step';
      else if (globalSteps.length) {
        const reclaims = globalSteps.filter((i) => i >= span.start && i <= last);
        if (reclaims.length) span.row.detail += ' · Assert all on ' + reclaims.map(step).join(', ');
      }
    }
    for (const [i, q] of cues.entries()) {
      const label = owner + step(i) + ' · ' + q.name;
      for (const [id, row] of Object.entries(q.tracking ?? {})) {
        const refs = result.get(id);
        if (!refs) continue;
        const active = open.get(id) ?? new Map<Attribute, Span>();
        open.set(id, active);
        for (const attr of rowAttributes(row)) {
          close(active.get(attr), i - 1);
          const ref = {
            kind: 'Tracking',
            label,
            detail: attributeLabel(attr) + ' · ' + describeMove(row[attr], attr),
          };
          refs.push(ref);
          active.set(attr, { start: i, row: ref, released: row[attr]!.value === null });
        }
      }
      for (const [id, aim] of Object.entries(q.focus))
        add(id, 'Focus', label, 'Pan ' + aim.pan + '° · Tilt ' + aim.tilt + '°' + protectedField(q, 'focus'));
      for (const [id, mark] of Object.entries(q.marks ?? {}))
        add(id, 'Mark', label, mark.mode + ' · ' + mark.lanes.join(', ') + protectedField(q, 'marks'));
      for (const layer of q.layers) {
        if (!layer.mask) continue;
        const detail =
          layer.name +
          (layer.enabled ? '' : ' · Disabled') +
          (layer.mask.length === 1 ? ' · Last member' : '') +
          (fieldKept(layer, 'mask') || fieldKept(q, 'layers') ? ' · Protected' : '');
        for (const id of layer.mask) add(id, 'Layer selection', label, detail);
      }
      const assertion = q.assert !== 'all' ? q.assert : undefined;
      for (const [id, attrs] of Object.entries(assertion?.fixtures ?? {}))
        add(
          id,
          'Assert',
          label,
          (attrs === 'all' ? 'All parameters' : attrs.map(attributeLabel).join(', ')) +
            protectedField(q, 'assert'),
        );
      for (const [id, lanes] of Object.entries(q.transition?.individual ?? {}))
        add(id, 'Individual fade', label, Object.keys(lanes).join(', ') + protectedField(q, 'transition'));
      for (const part of q.transition?.parts ?? []) {
        const clocks = q.recipes?.filter((r) => !r.timed && r.part === part.number).map((r) => r.preset);
        const detail =
          `Part ${part.number} · ${part.name} · ${part.lanes.join(', ')} · ${part.delay} s delay + ${part.duration} s fade` +
          (part.fixtures.length === 1 ? ' · Last member' : '') +
          (clocks?.length ? ' · Times recipe presets ' + clocks.join(', ') : '') +
          (assertion?.parts?.includes(part.number) ? ' · Part Assert' : '') +
          protectedField(q, 'transition');
        for (const id of part.fixtures) add(id, 'Cue part', label, detail);
      }
      for (const r of q.recipes ?? []) {
        if (!desk || !selectedGroups.has(r.group)) continue;
        // Resolve nested preset scopes, worlds, interleave and cell capability
        // using the same assignment path as the rendering engine.
        const line = cook(desk, r, patch);
        const detail =
          `Group ${r.group} · Preset ${r.preset} · ${line.p.attr}` +
          (r.world ? ' · World ' + r.world : '') +
          (r.timed
            ? ' · Timed'
            : q.transition?.parts?.some((p) => p.number === r.part)
              ? ' · Part ' + r.part
              : ' · Cue timing') +
          protectedField(q, 'recipes');
        selections(line.members, (id, selection) => add(id, 'Recipe', label, detail + ' · ' + selection));
        if (r.spread.every !== 1) {
          // Removing an eligible point skipped by interleave can change the
          // rank and timing of other fixtures, even if this one has no output.
          const full = cook(desk, { ...r, spread: { ...r.spread, every: 1, offset: 0 } }, patch);
          const active = new Set(line.members.map((m) => m.id));
          selections(full.members, (id) => {
            if (!active.has(id))
              add(id, 'Recipe order', label, detail + ' · Skipped by interleave, review spacing');
          });
        }
      }
    }
    for (const active of open.values()) for (const span of active.values()) close(span, cues.length - 1);
  }
  stack(show.cues);
  for (const x of show.executors ?? []) if (x.steps.length) stack(x.steps, x);
  for (const event of show.take ?? []) {
    if (!event.target) continue;
    const x = show.executors!.find((p) => p.id === event.executor)!;
    const { fixture, attr } = event.target;
    add(
      fixture,
      'Recorded Assert',
      executorName(x),
      event.at + ' s · ' + (attr === 'all' ? 'All parameters' : attributeLabel(attr)),
    );
  }
  for (const piece of show.set ?? []) {
    if (piece.fixtureId)
      add(piece.fixtureId, 'Scenery', piece.name, 'Fixture-relative anchor · Reattach or detach the piece');
    piece.hung?.forEach((id, i) =>
      result.get(id)?.push({
        kind: 'Hang',
        label: piece.name,
        detail: 'Hang position ' + (i + 1) + ' · Removing the fixture also clears this attachment',
        release: 'hung',
      }),
    );
  }
  return result;
}

export function fixtureImpact(show: Show, id: string): FixtureImpact[] {
  return fixtureImpacts(show, new Set([id])).get(id)!;
}
