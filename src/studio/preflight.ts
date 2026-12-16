import { groups, type Cue, type Layer, type Show } from './model';
import { isHousePath } from './aerial';
import { movementPriority, pointAim } from './heads';
import { focusPathFrame, pathMover } from './focusPath';
import { PlaybackRack } from './executorRuntime';
import { resolveSequence } from './executors';
import { inZone, type BalanceZone } from './balance';
import type { Patch } from './patch';
import { cueDuration } from './transition';
import { stepScale } from './partClocks';
import { markConflicts } from './markReports';

export interface PreflightItem {
  severity: 'error' | 'review' | 'info';
  title: string;
  detail: string;
  /** Zero-based indices for the current show. */
  cueIndex?: number;
  fixtureIndex?: number;
  audience?: boolean;
}

const examples = (items: string[], limit = 4) =>
  items.slice(0, limit).join(', ') + (items.length > limit ? ' and ' + (items.length - limit) + ' more' : '');
const numbers = (indices: number[]) =>
  examples(
    indices.map((i) => '#' + (i + 1)),
    6,
  );
const emits = (layer: Layer) =>
  layer.blend !== 'multiply' &&
  (layer.effect === 'concert' ||
    (layer.effect === 'solid' || layer.effect === 'rainbow' ? layer.colors.slice(0, 1) : layer.colors).some(
      (color) => color !== '#000000',
    ));

/** A playback's Drive movement switch gates focus and optics as well as the
 * yoke path. Color animation can still use a linked movement palette's speed. */
export function motionPaletteLinks(step: Cue) {
  const ids = new Set<string>();
  for (const layer of step.layers) {
    if (!layer.enabled || !layer.level || !layer.links) continue;
    for (const kind of ['point', 'beam', 'move'] as const) {
      const id = layer.links[kind];
      if (id) ids.add(id);
    }
  }
  return ids;
}

/** Static inspection of an existing desk state. Never renders, opens a transport or mutates the show. */
export function preflight(s: Show, patch: Patch): PreflightItem[] {
  const items: PreflightItem[] = [];
  const add = (
    severity: PreflightItem['severity'],
    title: string,
    detail: string,
    where: Pick<PreflightItem, 'cueIndex' | 'fixtureIndex' | 'audience'> = {},
  ) => items.push({ severity, title, detail, ...where });

  if (s.projection || s.effects?.some((c) => c.kind === 'laser'))
    add(
      'review',
      'Laser audience review',
      'Review occupied areas at every elevation with a qualified laser safety specialist. Simulation cannot assess exposure or authorize emission.',
      { audience: true },
    );
  const conflicts: number[] = [];
  const failures: number[] = [];
  const messages = new Set<string>();
  const muted: number[] = [],
    generic: number[] = [],
    custom: number[] = [],
    noTilt: number[] = [],
    incomplete: number[] = [];
  const ids = new Map(s.fixtures.map((f) => [f.id, f]));
  const brokenLinks: string[] = [];
  for (const p of s.set ?? []) {
    const missing = (p.hung ?? []).filter((id) => !ids.has(id)).length;
    if (missing) brokenLinks.push(p.name + ' (' + missing + ' missing)');
    if (p.fixtureId !== undefined && !ids.has(p.fixtureId)) brokenLinks.push(p.name + ' (missing anchor)');
  }
  if (brokenLinks.length)
    add(
      'review',
      'Set pieces have missing fixtures',
      examples(brokenLinks) + '. Repair or detach the links in Set designer before exporting the production.',
    );
  const active = (f: Show['fixtures'][number]) => f.enabled && s.levels[f.group] > 0;
  const present = new Set(s.fixtures.map((f) => f.group));
  const litGroups = new Set(s.fixtures.filter(active).map((f) => f.group));
  let mismatch = patch.rows.length !== s.fixtures.length;
  for (const [i, row] of patch.rows.entries()) {
    for (const error of row.errors) {
      if (error.startsWith('Overlap at ')) conflicts.push(i);
      else {
        if (failures.at(-1) !== i) failures.push(i);
        messages.add(error);
      }
    }
    const f = s.fixtures[i];
    if (
      !f ||
      f.id !== row.id ||
      (row.spans.length && (row.spans[0].universe !== f.dmxUniverse || row.spans[0].channel !== f.dmxChannel))
    )
      mismatch = true;
  }
  if (mismatch)
    add('error', 'Patch is out of date', 'Refresh the patch before comparing addresses or sending DMX.');
  if (conflicts.length)
    add(
      'error',
      'Overlapping DMX addresses',
      numbers(conflicts) +
        ' share slots. ' +
        patch.rows[conflicts[0]].errors.find((e) => e.startsWith('Overlap at ')),
      { fixtureIndex: conflicts[0] },
    );
  if (failures.length)
    add('error', 'Invalid fixture patch', numbers(failures) + ' · ' + examples([...messages]), {
      fixtureIndex: failures[0],
    });
  const globalErrors = patch.errors.filter((e) => !/^Fixture \d+ · /.test(e));
  if (globalErrors.length || (!patch.valid && !conflicts.length && !failures.length))
    add('error', 'Patch unavailable', globalErrors.join(' ') || 'Review the patch before output.');

  s.fixtures.forEach((f, i) => {
    const moving = f.profile === 'head' || patch.rows[i]?.custom?.hold;
    if (moving && !f.enabled) muted.push(i);
    if (!f.personality && (f.profile === 'head' || f.kind === 'moving_head' || f.optic)) generic.push(i);
    if (f.personality && !f.personality.catalog) custom.push(i);
    if (f.optic === 'batten' && !f.personality?.channels.some((c) => c.role === 'tilt')) noTilt.push(i);
    if (!f.circuit.trim() || f.watts === 0) incomplete.push(i);
  });
  if (muted.length)
    add(
      'error',
      'Muted movers block DMX startup',
      'No initial motor position for ' +
        numbers(muted) +
        '. Check each fixture before enabling it or removing it from the output patch.',
      { fixtureIndex: muted[0] },
    );
  if (generic.length)
    add(
      'review',
      'Generic fixture modes',
      'Check ' +
        numbers(generic) +
        '. Match each channel to the physical device or choose its documented profile.',
      { fixtureIndex: generic[0] },
    );
  if (custom.length)
    add(
      'review',
      'Custom modes need verification',
      'Compare the assignments, fixed bytes and blackout values for ' +
        numbers(custom) +
        ' with the fixture manual.',
      { fixtureIndex: custom[0] },
    );
  if (noTilt.length)
    add(
      'review',
      'Batten tilt is preview only',
      'No tilt channel for ' + numbers(noTilt) + '. Select a matching motorized mode for physical tilt.',
      { fixtureIndex: noTilt[0] },
    );
  if (incomplete.length)
    add(
      'review',
      'Incomplete power schedule',
      'Check circuit assignments and wattages for ' + numbers(incomplete) + '. Treat totals as incomplete.',
      { fixtureIndex: incomplete[0] },
    );
  if (!s.master)
    add('review', 'Master level is zero', 'All programmed light is suppressed. Confirm the starting level.');
  if (!s.cues.length) add('error', 'No cues', 'Add a cue to program the show.');

  // Zero balance gain removes color only. The same lamp can still move, so
  // keep mechanical reach and house-path checks independent of light output.
  function colorTargets(cue: Cue) {
    const balance = cue.balance;
    if (!balance) return;
    const muted = (Object.keys(balance) as BalanceZone[]).filter((zone) => balance[zone]?.gain === 0);
    if (!muted.length) return;
    const fixtures = new Set<string>();
    const groups = new Set<Show['fixtures'][number]['group']>();
    if (!muted.includes('all')) {
      for (const f of s.fixtures) {
        if (!active(f) || muted.some((z) => inZone(f, z))) continue;
        fixtures.add(f.id);
        groups.add(f.group);
      }
    }
    return { fixtures, groups };
  }

  function reachableTarget(
    l: Layer,
    missing: string[],
    inactive: string[],
    color: ReturnType<typeof colorTargets>,
  ) {
    // A mask replaces the group. Even an explicitly empty mask is authoritative.
    let reachable = false,
      hasColor = !color;
    if (l.mask !== undefined) {
      let unknown = 0;
      for (const id of l.mask) {
        const f = ids.get(id);
        if (!f) unknown++;
        else if (active(f)) {
          reachable = true;
          if (!hasColor && color?.fixtures.has(id)) hasColor = true;
        }
      }
      if (!l.mask.length) missing.push(l.name + ' (empty mask)');
      else if (unknown) missing.push(l.name + ' (' + unknown + ' missing from mask)');
      else if (!reachable) inactive.push(l.name + ' (mask)');
    } else {
      const target = l.target;
      const label = target === 'all' ? 'all fixtures' : groups[target];
      const exists = target === 'all' ? s.fixtures.length > 0 : present.has(target);
      reachable = target === 'all' ? litGroups.size > 0 : litGroups.has(target);
      if (color) hasColor = target === 'all' ? color.groups.size > 0 : color.groups.has(target);
      if (!exists) missing.push(l.name + ' (' + label + ')');
      else if (!reachable) inactive.push(l.name + ' (' + label + ')');
    }
    if (!reachable) return;
    if (!hasColor) {
      if (emits(l)) inactive.push(l.name + ' (zero balance gain)');
      return 'dark';
    }
    return 'available';
  }

  function checkPoints(cue: Cue, label: string, cueIndex?: number) {
    const layers = cue.layers.filter((l) => l.enabled && l.level > 0);
    if (!layers.some((l) => l.point || l.focusPath?.active)) return;
    // Match the engine's winner for each active fixture. A masked layer
    // outranks a group and the first layer in the stack wins ties.
    const rows = layers.map((l) => ({ l, mask: l.mask ? new Set(l.mask) : undefined }));
    const rank = (canFollow: boolean) =>
      rows.slice().sort((a, b) => movementPriority(b.l, canFollow) - movementPriority(a.l, canFollow));
    const ranked = rank(true);
    const missed: number[] = [],
      individual: number[] = [],
      preview: number[] = [];
    const where = cueIndex === undefined ? {} : { cueIndex };
    const paths = ranked.filter(({ l }) => l.focusPath?.active);
    const other = paths.length ? rank(false) : ranked;
    const pathHeads = new Map(paths.map(({ l }) => [l, [] as number[]]));
    const shadowed: number[] = [];
    for (const [i, f] of s.fixtures.entries()) {
      if (!active(f)) continue;
      const canFollow = paths.length && pathMover(f);
      const layer = (canFollow ? ranked : other).find(({ l, mask }) =>
        mask ? mask.has(f.id) : l.target === 'all' || l.target === f.group,
      )?.l;
      if (canFollow && layer?.focusPath?.active && !isHousePath(layer.movement)) {
        if (Object.hasOwn(cue.focus, f.id)) individual.push(i);
        else pathHeads.get(layer)!.push(i);
        if (
          paths.some(
            ({ l, mask }) =>
              l !== layer &&
              !isHousePath(l.movement) &&
              (mask ? mask.has(f.id) : l.target === 'all' || l.target === f.group),
          )
        )
          shadowed.push(i);
        continue;
      }
      if (!layer?.point) continue;
      if (isHousePath(layer.movement)) preview.push(i);
      else if (Object.hasOwn(cue.focus, f.id)) individual.push(i);
      else if (!pointAim(f, s.venue, layer.point)) missed.push(i);
    }
    for (const [l, heads] of pathHeads) {
      const path = l.focusPath!;
      const context = label + ' · ' + l.name;
      if (isHousePath(l.movement)) {
        add(
          'info',
          'House movement overrides the focus path',
          context + ' · Choose a stage movement to use the path. House movement stays in the preview.',
          where,
        );
        continue;
      }
      if (!heads.length) {
        add(
          'review',
          'Focus path has no available heads',
          context + ' · Check pan and tilt controls, the mask, mutes, individual focus and higher layers.',
          where,
        );
        continue;
      }
      if (cueIndex !== undefined) {
        const available = (s.cues[cueIndex + 1]?.time ?? s.duration) - cue.time;
        if (path.keys.at(-1)!.time > available + 1e-6)
          add(
            'review',
            'Focus path extends past the cue',
            context + ' · The timeline advances before the final mark. Check the cue length or fit the path.',
            where,
          );
      }
      // Sample the authored keys and the interior of each move. A reach review
      // cannot establish tracking accuracy or mechanical settling in a venue.
      const samples = path.keys.flatMap((k, i) => {
        const next = path.keys[i + 1];
        const times = next && k.curve !== 'hold' ? [k.time, (k.time + next.time) / 2] : [k.time];
        return times.map((t) => focusPathFrame(path, t));
      });
      const unavailable = heads.filter((i) => samples.some((solve) => !solve(s.fixtures[i], s.venue)));
      if (unavailable.length)
        add(
          'review',
          'Unreachable focus path',
          context +
            ' · ' +
            numbers(unavailable) +
            ' cannot reach at least one sampled position. Check height, mounting and motor ranges.',
          { ...where, fixtureIndex: unavailable[0] },
        );
    }
    if (shadowed.length)
      add(
        'review',
        'Overlapping focus paths',
        label + ' · ' + numbers(shadowed) + ' follow the topmost active path. Check masks and layer order.',
        where,
      );
    if (missed.length)
      add(
        'review',
        'Unreachable focus point',
        label +
          ' · ' +
          numbers(missed) +
          ' cannot aim at the stored point. Check the mount direction, target height and pan/tilt capability. The point applies no movement.',
        where,
      );
    if (individual.length)
      add(
        'info',
        'Individual focus takes precedence',
        label + ' · ' + numbers(individual) + ' use recorded pan and tilt instead of the shared focus.',
        where,
      );
    if (preview.length)
      add(
        'info',
        'House path overrides the focus point',
        label +
          ' · ' +
          numbers(preview) +
          ' keep their programmed stage aim on physical output. The stored point is inactive during this path.',
        where,
      );
  }

  let potential = 0;
  const house: number[] = [],
    dark: number[] = [],
    liveHits: number[] = [],
    interrupted: number[] = [],
    audioOnly: number[] = [];
  for (const [cueIndex, cue] of s.cues.entries()) {
    const name = '#' + (cueIndex + 1) + ' · ' + cue.name;
    const next = s.cues[cueIndex + 1];
    const available = (next?.time ?? s.duration) - cue.time;
    const duration = cueDuration(cue);
    const trigger = cue.trigger;
    if (trigger && !cueIndex)
      add(
        'review',
        'First Live stack cue requires GO',
        name + ' has no preceding cue. Its trigger cannot call it automatically.',
        { cueIndex },
      );
    else if (trigger?.kind === 'hit') liveHits.push(cueIndex);
    else if (trigger?.kind === 'time' || trigger?.kind === 'beats') {
      const delay = trigger.kind === 'time' ? trigger.value : (trigger.value * 60) / s.bpm;
      if (delay + 1e-6 < cueDuration(s.cues[cueIndex - 1])) interrupted.push(cueIndex);
    }
    if (available <= 0 || (cueIndex === 0 && cue.time !== 0))
      add('error', 'Cue timing is invalid', name + ' · Check the start time and cue order.', { cueIndex });
    else if (duration > available + 1e-6) {
      const late = cue.transition?.parts
        ?.filter((p) => p.delay + p.duration > available + 1e-6)
        .map((p) => 'Part ' + p.number + ' ' + p.name);
      add(
        'review',
        'Fade extends past ' + (next ? 'the next cue' : 'the show end'),
        name +
          ' · ' +
          Number(duration.toFixed(6)) +
          ' s fade with ' +
          Number(available.toFixed(3)) +
          ' s available.' +
          (late?.length ? ' Check ' + examples(late) + '.' : ''),
        { cueIndex },
      );
    }
    const missing: string[] = [],
      inactive: string[] = [];
    let source = false,
      independent = false,
      preview = false;
    const color = colorTargets(cue);
    for (const l of cue.layers) {
      if (!l.enabled || l.level <= 0) continue;
      const status = reachableTarget(l, missing, inactive, color);
      if (!status) continue;
      if (isHousePath(l.movement)) preview = true;
      if (status === 'available' && emits(l)) {
        source = true;
        if (l.signal === 'off' || l.amount < 1) independent = true;
      }
    }
    if (missing.length)
      add(
        'review',
        'Missing group or mask target',
        name + ' · ' + examples(missing) + '. Check the fixture selection.',
        { cueIndex },
      );
    if (inactive.length)
      add(
        'review',
        'Inactive layer targets',
        name + ' · ' + examples(inactive) + '. Check mutes, group levels and cue balance.',
        { cueIndex },
      );
    if (Object.keys(cue.focus).some((id) => !ids.has(id)))
      add('review', 'Missing focus fixture', name + ' references a fixture outside this rig.', { cueIndex });
    checkPoints(cue, name, cueIndex);
    if (preview) house.push(cueIndex);
    if (!source) dark.push(cueIndex);
    else {
      potential++;
      if (!independent) audioOnly.push(cueIndex);
    }
  }
  for (const { title, cueIndex, fixtureIndex, detail } of markConflicts(s))
    add('review', title, detail, { cueIndex, fixtureIndex });
  if (s.cues.length && !potential)
    add(
      'review',
      'No lit cues found',
      'No enabled layer can supply color to an active fixture. Check targets, levels, cue balance, colors and blend modes.',
      { cueIndex: 0 },
    );
  else if (dark.length)
    add(
      'review',
      'Cues without a light source',
      numbers(dark) + ' may be intentional blackouts. Check the transition into each cue.',
      { cueIndex: dark[0] },
    );
  if (interrupted.length)
    add(
      'review',
      'Live stack interrupts a fade',
      'At ' +
        s.bpm +
        ' BPM, ' +
        numbers(interrupted) +
        ' can start before the previous fade or its parts end. Use Follow to wait for completion.',
      { cueIndex: interrupted[0] },
    );
  if (liveHits.length)
    add(
      'review',
      'Live stack waits for audio',
      'Rehearse ' +
        numbers(liveHits) +
        ' with active audio. Each signal must fall below the threshold and rise to it. Use GO if needed.',
      { cueIndex: liveHits[0] },
    );
  if (audioOnly.length)
    add(
      'review',
      'Audio-dependent cues',
      'All light sources depend on audio in ' + numbers(audioOnly) + '. Rehearse the input and its loss.',
      { cueIndex: audioOnly[0] },
    );
  if (house.length)
    add(
      'info',
      'House movements are preview only',
      'Cues ' +
        numbers(house) +
        ' keep their stage focus on physical output. Verify that focus independently.',
      { cueIndex: house[0] },
    );
  const paletteNames = new Map(s.library?.map((e) => [e.id, e.name]));
  const compressed: string[] = [];
  const idleParts: string[] = [];
  for (const handle of s.executors ?? []) {
    const x = resolveSequence(handle, s.executors!);
    for (const [index, step] of x.steps.entries()) {
      const label = 'Slot ' + x.slot + ' · Step ' + (index + 1) + ' · ' + step.name;
      if (step.transition?.parts) {
        const scale = stepScale(step, s.bpm, x);
        if (scale < 1 - 1e-6) compressed.push(label + ' (' + Number((scale * 100).toFixed(2)) + '%)');
        if (
          !x.motion &&
          step.transition.parts.some((p) =>
            p.lanes.some((lane) => lane !== 'color' && lane !== 'up' && lane !== 'down'),
          )
        )
          idleParts.push(label);
      }
      if (x.motion) checkPoints(step, label);
      else {
        const linked = motionPaletteLinks(step);
        const paths = step.layers.filter((l) => l.enabled && l.level > 0 && l.focusPath?.active);
        if (linked.size || paths.length)
          add(
            'review',
            'Playback motion is off',
            label +
              ' · ' +
              examples(
                [...linked]
                  .map((id) => paletteNames.get(id) ?? 'Linked palette')
                  .concat(paths.map((l) => 'Focus path · ' + l.name)),
              ) +
              ' · Drive movement is off. This step cannot override aim, zoom or gobo. Color animation still runs.',
          );
      }
      const missing: string[] = [],
        inactive: string[] = [];
      let aerial = false;
      const color = colorTargets(step);
      for (const l of step.layers) {
        // A playback may deliberately store a blackout or a dark transition.
        if (!l.enabled || l.level <= 0 || !emits(l)) continue;
        if (reachableTarget(l, missing, inactive, color) && x.motion && isHousePath(l.movement))
          aerial = true;
      }
      if (missing.length || inactive.length)
        add(
          'review',
          'Unreachable playback targets',
          [
            label,
            missing.length ? 'Missing group or mask · ' + examples(missing) : '',
            inactive.length
              ? 'Inactive targets · ' + examples(inactive) + '. Check mutes, group levels and cue balance.'
              : '',
          ]
            .filter(Boolean)
            .join(' · '),
        );
      if (aerial)
        add(
          'info',
          'Playback house movement is preview only',
          label + ' keeps its stage focus on physical output. Verify that focus independently.',
        );
    }
  }
  if (compressed.length)
    add(
      'review',
      'Chase compresses cue parts',
      examples(compressed) +
        '. Part delays and durations scale together to fit the step at ' +
        s.bpm +
        ' BPM.',
    );
  if (idleParts.length)
    add(
      'review',
      'Playback parts with motion off',
      examples(idleParts) +
        '. Position and beam parts still occupy time. Enable Drive movement to use those attributes.',
    );
  if (s.take?.length) {
    const rack = new PlaybackRack();
    rack.read(s, s.duration);
    const held = rack.held();
    if (held.length)
      add(
        'review',
        'Full-level Bump held at the end of the take',
        held.map((x) => 'Slot ' + x.slot + ' · ' + x.name).join(', ') +
          '. Check the recording for missing Release events.',
      );
  }
  add(
    'review',
    'Confirm the venue setup',
    'Check firmware, fixture modes, movement clearance, loads and circuit assignments on site. Rehearse blackout and loss of signal.',
  );
  add(
    'review',
    'Verify DMX routing',
    'Check the bridge universe offset and exclusive control. Each occupied universe sends all 512 slots, including zero in unassigned slots.',
  );
  add(
    'info',
    'Scope of this check',
    'Checks the patch, cues, programmed playback targets and held bumps at the end of the recorded take. Live overrides, actual light levels, audio, network capacity and connected equipment are untested.',
  );
  const priority = { error: 0, review: 1, info: 2 };
  return items.sort((a, b) => priority[a.severity] - priority[b.severity]);
}
