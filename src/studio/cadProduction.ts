import { alignedMusic, followPickups, sectionCommand, sectionData, sectionMusic, type Passage } from './sectionScore';
import { scoreWall, sectionScreen } from './sectionWall';
import { applyAimHolds, assertWidthsKept } from './cadAimHold';
import { routedReplacements, rehearsalIds, spareIds, type CadAdaptation } from './cadAdapt';
import { validateShow, type Show } from './model';
import { buildPatch } from './patch';
import { assertProgramKept, layerPreserves } from './programming';
import { fieldKept } from './programFields';
import { styles, type Style } from './score';
import { buildPlan, changes } from './showPlan';
import type { SongMap } from './songScan';
import { serializeTourShow } from './tourShow';
import { inventory } from './equipment';
import { detachEdits } from './library';

/** The model can nominate one musical style. Never interpret its reply as an
 * arbitrary plan or let it select equipment, change cue times or commit. */
export function readScoreStyle(reply: unknown): Style {
  if (reply && typeof reply === 'object' && Object.keys(reply).length === 1 && 'commands' in reply) {
    const commands = reply.commands;
    if (Array.isArray(commands) && commands.length === 1 && typeof commands[0] === 'string') {
      const name = /^rescore ([a-z]+)$/.exec(commands[0])?.[1];
      if (name && Object.hasOwn(styles, name)) return name as Style;
    }
  }
  throw Error('The model did not suggest a single supported style. Choose a score manually or try again.');
}

export const matchingMusic = alignedMusic;

// Only numerical music and equipment summaries leave the editor with the
// operator's brief. No show names, file paths, IDs or channel addresses.
export function productionContext(equipment: Show, map?: SongMap) {
  const rig = new Map<string, number>();
  for (const f of equipment.fixtures) {
    const key = f.kind + (f.enabled ? '' : ' (muted)');
    rig.set(key, (rig.get(key) ?? 0) + 1);
  }
  const music = matchingMusic(equipment, map);
  const song = music?.moments
    .slice(0, 64)
    .map((m) => [Number(m.time.toFixed(2)), m.scene, Math.round(m.energy * 100), Math.round(m.bass * 100)]);
  const { enabled, counts } = inventory(equipment.fixtures);
  const controls = {
    ...counts,
    strobeHzMapped: enabled.filter(({f}) => f.personality?.channels.some(ch => ch.role === 'strobe' && ch.range)).length,
    ...Object.fromEntries((['strobeDuration', 'beamDimmer', 'panSpin', 'tiltSpin'] as const).map(role =>
      [role, enabled.filter(({f}) => f.personality?.channels.some(ch => ch.role === role)).length])),
  };
  const held = { strobe: 0, panSpin: 0, tiltSpin: 0 };
  for (const cue of equipment.cues) {
    for (const layer of cue.layers) {
      const keys = layerPreserves(layer);
      for (const k of ['strobe', 'panSpin', 'tiltSpin'] as const)
        if (keys.has(k) || (layer[k] !== undefined && (cue.arc?.locked || fieldKept(cue, 'layers')))) held[k]++;
    }
  }
  return [
    'Production rescore v1',
    'Recommend a musical direction for the existing cue list. Return exactly one rescore STYLE command.',
    'Allowed styles ' +
      Object.entries(styles)
        .map(([id, label]) => id + '=' + label)
        .join(', '),
    'Equipment ' + JSON.stringify(Object.fromEntries(rig)),
    'Active fixture counts by mapped capability ' + JSON.stringify(controls),
    'Protected layer controls by count, including stops and removals ' + JSON.stringify(held),
    'Tempo ' +
      equipment.bpm +
      ' BPM, ' +
      equipment.cues.length +
      ' cues, ' +
      equipment.cues.filter((c) => c.arc?.locked).length +
      ' locked.',
    song
      ? 'Music [seconds,scene,energy,bass] ' + JSON.stringify(song)
      : 'No aligned analysis. Use the brief and tempo.',
  ].join('\n');
}

/** Rehearse previously active units in a virtual copy only. Muted source
 * units are never brought back, even if their profile is changed. */
export function activeFixtureIds(source: Show) {
  return new Set(source.fixtures.filter((f) => f.enabled).map((f) => f.id));
}

export function virtualReplacements(active: ReadonlySet<string>, staged: Show, ids: ReadonlySet<string>, planned: ReadonlySet<string> = new Set()) {
  if (!ids.size) return staged;
  return {
    ...staged,
    fixtures: staged.fixtures.map((f) => ((active.has(f.id) || planned.has(f.id)) && ids.has(f.id) ? { ...f, enabled: true } : f)),
  };
}

export type ProductionReview = ReturnType<typeof prepareProduction>;
export function prepareProduction(
  cad: Show,
  choices: ReadonlyMap<string, string>,
  style: string,
  map?: SongMap,
  // CAD may have already muted a readdressed fixture before its mode is changed.
  active: ReadonlySet<string> = activeFixtureIds(cad),
  sections?: Passage[],
  adaptations?: ReadonlyMap<string, CadAdaptation>,
) {
  if (style !== '' && !Object.hasOwn(styles, style)) throw Error('Choose a listed score style.');
  // Never pass a shared CAD object to mutable preparation or palette cleanup.
  const routed = routedReplacements(cad, choices, adaptations);
  const equipment = applyAimHolds(routed, adaptations);
  const detached = detachEdits(equipment);
  if (detached) throw Error('Resolve the edited palette links in Studio before preparing this revision.');
  const modes = new Set(choices.keys());
  const affected = rehearsalIds(choices, adaptations);
  const planned = spareIds(adaptations);
  const design = virtualReplacements(active, equipment, affected, planned);
  const music = matchingMusic(equipment, map);
  if (style && sections) throw Error('Use a single style or a section score.');
  const line = sections ? sectionCommand(sections, design.cues.length) : style ? 'rescore ' + style : '';
  const plan = line
    ? buildPlan(design, { cue: 0, layer: 0, fixture: -1 }, line, sections ? map : music, 'cad-score-v1')
    : undefined;
  // The worker may audition muted replacements but only programming is
  // transferred. Store the musical evidence for recomputing rejected cues.
  const wall = sections && plan?.steps[0].sectionWall ?
    { parts: sections, rows: sectionData(design, sections, sectionMusic(design, map)), affected:plan.steps[0].sectionWall } : undefined;
  const show = plan ? { ...equipment, cues: plan.show.cues,
    ...(wall ? { wallScore: plan.show.wallScore } : {}) } : equipment;
  if (plan) assertWidthsKept(show, adaptations);
  const proof = assertProgramKept(equipment.cues, show.cues, equipment.duration, show.duration, equipment.fixtures);
  const changed = new Set<number>(wall?.affected);
  for (const [i, cue] of show.cues.entries()) {
    const old = equipment.cues[i];
    if (old.id !== cue.id || old.time !== cue.time) throw Error('A score cannot change the cue timeline.');
    if (plan && JSON.stringify(old) !== JSON.stringify(cue)) changed.add(i);
  }
  serializeTourShow(show);
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0] || 'Resolve patch conflicts before applying.');
  return {
    planned,
    receivers: new Set([...affected].filter(id => !modes.has(id))),
    auditionIds: new Set(design.fixtures.filter((f) => f.enabled && affected.has(f.id)).map((f) => f.id)),
    routed,
    equipment,
    show,
    changed,
    modes,
    style,
    summary: plan?.steps[0].detail,
    channels: patch.channels,
    universes: patch.universes.length,
    retained: proof.retained,
    tracking: proof.tracking,
    changes: plan?.changes ?? [],
    pickups: plan?.steps[0].pickups ?? [],
    wall,
  };
}

/** Undo only the generated look on a cue. Keep its reviewed focus, detents
 * and mount changes. Only generated pickups into a held cue follow its color. */
export function chooseProductionCues(review: ProductionReview, keep: ReadonlySet<number>) {
  if (!keep.size) return review.show;
  for (const index of keep)
    if (!review.changed.has(index)) throw Error('Choose a cue from the current score.');
  const cues = review.show.cues.map((cue, i) => (keep.has(i) ? review.equipment.cues[i] : cue));
  followPickups(cues, review.pickups.filter(p => keep.has(p.target) && !keep.has(p.source)));
  const next = { ...review.show, cues };
  if (review.wall) {
    if (review.equipment.wallScore) next.wallScore = review.equipment.wallScore;
    else delete next.wallScore;
    const result = scoreWall(next, review.wall.parts, review.wall.rows, keep, sectionScreen(review.equipment).locked);
    const expected = review.wall.affected.filter(i => !keep.has(i));
    if (expected.length !== result.affected.length || expected.some((i,k) => result.affected[k] !== i))
      throw Error('That cue shares a protected video transition. Split the passage in Video wall first.');
  }
  const show = validateShow(next);
  assertProgramKept(review.equipment.cues, cues, review.equipment.duration, show.duration, review.equipment.fixtures);
  serializeTourShow(show);
  return show;
}

// Keep excluded edits visible while showing the actual revised pickup colors
// for cues still in the draft. The mark inspector handles timing independently.
export function productionChanges(review: ProductionReview, proposed: Show) {
  if (review.wall && proposed !== review.show) return changes(review.equipment, proposed);
  const affected = review.pickups.filter(({source}) =>
    proposed.cues[source] !== review.show.cues[source] && proposed.cues[source] !== review.equipment.cues[source]);
  if (!affected.length) return review.changes;
  const cues = review.show.cues.slice();
  for (const {source} of affected) cues[source] = proposed.cues[source];
  return changes(review.equipment, { ...review.show, cues });
}
