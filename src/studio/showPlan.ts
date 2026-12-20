import { scoreLabel } from './scoreOrigin';
import { guardWall, wallCommand, wallReview, wallStatus, wantsWall } from './wallCommands';
import { suggestWall, wallContext } from './wallDirection';
import { v5 as uuidV5 } from 'uuid';
import { remapCue } from './bundleMerge';
import { compareKeys, motionChanges } from './motionPlanReview';
import { motionContext } from './motionPlan';
import { fxCommand } from './fxScore';
import { addRecipe, recipeContext, recipeLine, recipeSummary } from './recipeAssist';
import { laserControls } from './fx';
import { balanceZones, inZone, type BalanceGrade, type BalanceZone } from './balance';
import { applyBalanceCommand } from './balancePlan';
import { productionCommand } from './productionCommands';
import { isPositionRequest, setFocus, suggestSet } from './setDirection';
import { conformCommand } from './cueConform';
import { maxCommand, planSteps } from './planSteps';
import { attributeLabel, rowAttributes, describeMove, instruction } from './tracking';
import type { TrackingKey } from './trackingKeys';
import { guardProtectedTracking, trackingCommand, trackingContext } from './trackingCommands';
import { levelCommand, levelContext } from './levelCommand';
import { equipmentBrief, inventory } from './equipment';
import { libraryCommand, paletteBrief, resolvePaletteName } from './libraryCommands';
import { allUses, detachEdits, libraryKinds, type LibraryEntry, type LibraryKind } from './library';
import { resolveSequence, type Executor } from './executors';
import type { SetPiece } from './scenic';
import {
  groups,
  roles,
  fitToTrack,
  triggerLabel,
  validateShow,
  type Show,
  type Cue,
  type Layer,
  type Fixture,
} from './model';
import { buildPatch } from './patch';
import { motionPaletteLinks, preflight } from './preflight';
import { createShow, templates } from './presets';
import {
  activeRoles,
  musicScore,
  initialDirection,
  orchestrate,
  sceneNames,
  styles,
  type Style,
} from './score';
import { sectionMusic, inferMoment, parseSections, scorePassages, scoreRecording, type Pickup } from './sectionScore';
import type { SongMap, Scene } from './songScan';
import { configureStudy } from './rockPatch';
import { isStudy } from './rockPlots';
import type { DesignGuard } from './designCommands';
import { applyCueCommand, timingPreview } from './cueCommands';
import { cueDuration, detailLanes, lanes, type DetailLane, type Transition, type Window } from './transition';
import { partBrief } from './timingPlan';
import { editMarks, markFixtures, markLine } from './markCommands';
import { assessMarks } from './marks';
import { markReview, rangesOf } from './markReview';
import { labels as timingLabels, orders as timingOrders } from './timingDesk';
import { applyRigCommand } from './rigCommands';
import { localRequest } from './director';
import { framingChanges, section } from './revision';
import { frameDescription } from './framing';
import { arcPalettes, arcShapes, neutralArc } from './arcLook';
import { pixelLabels, pixelLooks, pixelOn, pixelTitle, type PixelLook } from './pixelLook';
import { alterArc, arcOf } from './arcPlan';
import { guardProgram, rebuildLayers } from './programming';
import { fieldKept, cueKeys, layerKeys, recordEdits } from './programFields';

export type Step = {
  pickups?: Pickup[];
  sectionPixelTracks?: number;
  sectionWall?: number[];
  freezePreview?: boolean;
  executor?: number;
  executorStep?: number;
  scene?: boolean;
  destructive?: boolean;
  previewTime?: number;
  title: string;
  detail: string;
  cueIndex?: number;
  layerIndex?: number;
  fixtureIndex?: number;
};
export type PlanPosition = { cue: number; layer: number; fixture: number };
export interface ShowPlan {
  show: Show;
  steps: (Step & { line: string })[];
  position: PlanPosition;
  changes: ReturnType<typeof changes>;
  replaces: boolean;
  checks: ReturnType<typeof preflight>;
  universes: number;
  pixels: number;
}
const number = (n: number) => Math.round(n * 1000) / 1000;
const zones = Object.keys(balanceZones) as BalanceZone[];
export { maxSteps, maxCommand, planSteps } from './planSteps';
const percent = (x: string) => {
  if (!/^\d+(?:\.\d+)?%?$/.test(x) || parseFloat(x) > 100) throw Error('Set a level from 0% to 100%.');
  return parseFloat(x) / 100;
};
function rescore(show: Show, name: string, map?: SongMap): Step {
  if (!Object.hasOwn(styles, name)) throw Error('Choose a score style such as prism, chrome or velvet.');
  const style = name as Style,
    groups = activeRoles(show.fixtures);
  if (!groups.length) throw Error('Enable a group of fixtures for the score first.');
  const matching = sectionMusic(show, map);
  if (matching?.hits?.length) return scoreRecording(show, style, matching);
  const moments = matching?.moments ?? show.cues.map(inferMoment);
  const concept = musicScore(style, 0, show.bpm, moments, groups, matching?.profile);
  const counts = new Map<Scene, number>();
  const recolor: number[] = [];
  let locked = 0,
    pins = 0;
  show.cues = show.cues.map((cue, i) => {
    const m = moments[i],
      prior = counts.get(m.scene) ?? 0;
    counts.set(m.scene, prior + 1);
    if (cue.arc?.locked) {
      locked++;
      return cue;
    }
    if (cue.arc && cue.arc.palette !== 'source' && !fieldKept(cue, 'arc.palette')) recolor.push(i);
    pins += cue.layers.filter((l) =>
      fieldKept(l, 'colors') || (l.keepColor && !l.program?.released?.includes('colors')),
    ).length;
    const fresh = orchestrate(m, concept, { ...initialDirection, style }, groups, prior);
    return { ...cue, layers: rebuildLayers(cue, fresh.layers, 'assistant') };
  });
  if (locked === show.cues.length) throw Error('All cues are locked. Use arc unlock before rescoring.');
  // Reveal the fresh orchestrated colors without discarding the hand-tuned
  // envelope, level or movement on the existing song timeline.
  if (recolor.length) show.cues = alterArc(show, recolor, { palette: 'source' }).cues;
  return {
    title: 'Rescore around protected edits',
    detail:
      styles[style] +
      ' · ' +
      (matching ? 'Analyzed song' : 'Existing cue structure') +
      (recolor.length
        ? ' · Reset arc palette to Source on ' + recolor.length + (recolor.length === 1 ? ' cue' : ' cues')
        : '') +
      (pins ? ' · Kept ' + pins + ' layer color' + (pins === 1 ? '' : 's') : '') +
      (locked ? ' · skipped ' + locked + ' locked cue' + (locked === 1 ? '' : 's') : ''),
  };
}
function showCommand(show: Show, line: string, map?: SongMap): Step | undefined {
  const parts = parseSections(line, show.cues.length);
  if (parts) return scorePassages(show, parts, map);
  const music = /^rescore\s+(\S+)$/i.exec(line);
  if (music) return rescore(show, music[1].toLowerCase(), map);
  let m = line.match(/^show name\s+(.+)$/i);
  if (m) {
    show.name = m[1];
    return { title: 'Rename show', detail: show.name };
  }
  m = line.match(/^(bpm|tempo|master|duration|retime|scenic)\s+(\S+)$/i);
  if (m) {
    const [, key, arg] = m;
    if (key.toLowerCase() === 'master') {
      show.master = percent(arg);
      return { title: 'Master intensity', detail: number(show.master * 100) + '%' };
    }
    if (key.toLowerCase() === 'scenic') {
      if (!/^(on|off)$/i.test(arg)) throw Error('Choose scenic on or scenic off.');
      show.scenic = arg.toLowerCase() === 'on';
      return { title: 'Stage scenery', detail: arg };
    }
    const n = /^\d+(\.\d+)?$/.test(arg) ? Number(arg) : NaN;
    if (/^(bpm|tempo)$/i.test(key)) {
      if (!(n >= 40 && n <= 240)) throw Error('Choose a tempo between 40 and 240 BPM.');
      show.bpm = n;
      return { title: 'Set tempo', detail: n + ' BPM' };
    }
    if (!(n >= 1 && n <= 86400)) throw Error('Enter the duration in seconds, from 1 to 86400.');
    if (key.toLowerCase() === 'retime') {
      const factor = n / show.duration;
      if (
        show.cues.some(
          (c) =>
            c.fade * factor > 120 ||
            c.transition?.parts?.some((p) => p.delay * factor > 120 || p.duration * factor > 120) ||
            Object.values(c.marks ?? {}).some((m) => Math.max(m.delay, m.duration, m.settle) * factor > 120),
        )
      )
        throw Error('A scaled fade, part or mark time would exceed 120 seconds.');
      fitToTrack(show, n);
      for (const cue of show.cues) {
        cue.fade *= factor;
        if (cue.marks)
          cue.marks = Object.fromEntries(
            Object.entries(cue.marks).map(([id, m]) => [
              id,
              {
                ...m,
                delay: m.delay * factor,
                duration: m.duration * factor,
                settle: m.settle * factor,
              },
            ]),
          );
        if (cue.transition?.parts)
          cue.transition = {
            ...cue.transition,
            parts: cue.transition.parts.map((p) => ({
              ...p,
              delay: p.delay * factor,
              duration: p.duration * factor,
            })),
          };
      }
      return { title: 'Scale cues and fades', detail: show.cues.length + ' cues over ' + n + ' s' };
    }
    if (n <= show.cues.at(-1)!.time)
      throw Error('The last cue must start before the end. Use retime to scale the cues.');
    show.duration = n;
    return { title: 'Set end time', detail: n + ' s with original cue positions' };
  }
  m = line.match(/^group\s+(\w+)\s+(\S+)$/i);
  if (m) {
    const group = roles.find((r) => r === m![1].toLowerCase());
    if (!group) throw Error('Use a fixture group such as truss, wings or floor.');
    show.levels[group] = percent(m[2]);
    return { title: groups[group] + ' intensity', detail: number(show.levels[group] * 100) + '%' };
  }
}

type Row = { label: string; before: string; after: string };
type Change = {
  name: string;
  executor?: number;
  executorStep?: number;
  previewTime?: number;
  fields: Row[];
  cue?: number;
  fixture?: number;
  type: 'cue' | 'fixture' | 'show' | 'fx' | 'set' | 'executor' | 'palette' | 'wall';
};
const showValue = (v: unknown) =>
  v == null
    ? '—'
    : typeof v === 'number'
      ? String(number(v))
      : typeof v === 'boolean'
        ? v
          ? 'On'
          : 'Off'
        : String(v);
const titles: Record<string, string> = {
  time: 'Time (s)',
  fade: 'Fade (s)',
  bpm: 'BPM',
  rotation: 'Rotation (°)',
  ledCount: 'Pixels',
  dmxUniverse: 'Universe',
  dmxChannel: 'Address',
  focusDistance: 'Lens focus',
  duration: 'Duration (s)',
  colors: 'Palette',
  mask: 'Fixture selection',
  signal: 'Audio',
  gobo: 'Pattern',
  zoom: 'Beam (°)',
  iris: 'Iris diameter',
  frost: 'Frost diffusion',
};
const pct = (n: number) => Number((n * 100).toFixed(6)) + '%';
const span = (w: { start: number; end: number }) => pct(w.start) + '–' + pct(w.end);
const windowText = (w?: Window) => (w ? span(w) + ' · ' + w.ease : undefined);
const details: Record<DetailLane, string> = {
  ...timingLabels,
  pan: 'Pan',
  tilt: 'Tilt',
  zoom: 'Zoom',
  iris: 'Iris',
  frost: 'Frost',
  framing: 'Framing',
  gobo: 'Gobo',
};

// Group identical before/after changes into patch ranges. A bulk edit on
// 400 heads should be as easy for an operator to check as a single spot.
function individualChanges(
  a: Transition | undefined,
  b: Transition | undefined,
  ordinals: ReadonlyMap<string, number> | undefined,
  add: (label: string, before?: string, after?: string) => void,
) {
  if (a?.individual === b?.individual) return;
  const grouped = new Map<string, { lane: DetailLane; before?: string; after?: string; targets: number[] }>();
  const changed = new Set([...Object.keys(a?.individual ?? {}), ...Object.keys(b?.individual ?? {})]);
  for (const id of changed) {
    const n = ordinals?.get(id);
    for (const lane of detailLanes) {
      const from = a?.individual && Object.hasOwn(a.individual, id) ? a.individual[id][lane] : undefined;
      const to = b?.individual && Object.hasOwn(b.individual, id) ? b.individual[id][lane] : undefined;
      if (from === to || (from?.start === to?.start && from?.end === to?.end && from?.ease === to?.ease))
        continue;
      const before = windowText(from),
        after = windowText(to);
      if (!n) {
        add('Fixture ' + id + ' · ' + details[lane], before, after);
        continue;
      }
      const key = JSON.stringify([lane, before, after]);
      let group = grouped.get(key);
      if (!group) grouped.set(key, (group = { lane, before, after, targets: [] }));
      group.targets.push(n);
    }
  }
  for (const { lane, before, after, targets } of grouped.values()) {
    add(
      (targets.length === 1 ? 'Fixture ' : 'Fixtures ') + rangesOf(targets) + ' · ' + details[lane],
      before,
      after,
    );
  }
}
/** Shared by the stack editor and the Show Assistant's before/after review. */
export function timingSummary(
  t?: Transition,
  ordinals?: ReadonlyMap<string, number> | null,
  individual = true,
) {
  const rows = new Map<string, string>();
  if (!t) return rows;
  if (t.order !== undefined || t.stagger !== undefined)
    rows.set('Wave', timingOrders[t.order ?? 'together'] + ' · ' + pct(t.stagger ?? 0) + ' stagger');
  for (const lane of lanes) {
    const w = t[lane];
    if (w) rows.set(timingLabels[lane], span(w) + ' · ' + w.ease);
  }
  for (const role of roles) {
    const w = t.groups?.[role];
    if (w) rows.set(groups[role], span(w));
  }
  for (const p of t.parts ?? []) {
    const targets = p.fixtures.map((id) => ordinals?.get(id));
    const patch = targets.every((n) => n !== undefined) ? rangesOf(targets) : p.fixtures.join(', ');
    const sec = (v: number) => Number(v.toFixed(6)) + ' s';
    rows.set(
      'Part ' + p.number,
      [
        p.name,
        (targets.length === 1 ? 'Fixture ' : 'Fixtures ') + patch,
        p.lanes.map((k) => details[k]).join(' + '),
        sec(p.delay) + ' delay',
        sec(p.duration) + ' fade',
        p.ease,
      ].join(' · '),
    );
  }
  if (ordinals !== null && individual)
    individualChanges(undefined, t, ordinals, (label, _, value) => rows.set(label, value!));
  return rows;
}

export function changes(base: Show, next: Show) {
  const entries: Change[] = [];
  const show: Change = { name: 'Show settings', type: 'show', fields: [] };
  function add(entry: Change, label: string, before: unknown, after: unknown) {
    if (before !== after) entry.fields.push({ label, before: showValue(before), after: showValue(after) });
  }
  function compare<T extends object>(entry: Change, a: T, b: T, prefix = '') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const v = a[key as keyof T],
        w = b[key as keyof T];
      if (key === 'assert') continue; // Expanded per step below, including partial masks.
      if (key === 'framing') {
        for (const row of framingChanges((a as Partial<Layer>).framing, (b as Partial<Layer>).framing))
          add(entry, prefix + row.label, row.before, row.after);
        continue;
      }
      if (
        key === 'id' ||
        key === 'fixtureId' ||
        key === 'keepColor' ||
        typeof v === 'object' ||
        typeof w === 'object'
      )
        continue;
      const display = (value: unknown) =>
        (key === 'iris' || key === 'frost' || key==='focusDistance') && typeof value === 'number' ? number(value * 100) + '%' : value;
      add(entry, prefix + (titles[key] ?? key[0].toUpperCase() + key.slice(1)), display(v), display(w));
    }
  }
  compare(show, base, next);
  compare(show, base.venue, next.venue, 'Venue · ');
  for (const key of roles) add(show, groups[key], base.levels[key], next.levels[key]);
  // Report linked timing changes even for fields outside the cue and FX lists.
  const times = (label: string, old: (number | undefined)[], now: (number | undefined)[]) => {
    if (old.length !== now.length) return;
    let count = 0;
    now.forEach((t, i) => {
      if (t === undefined || old[i] === undefined || t === old[i]) return;
      if (++count <= 12) add(show, label + ' ' + (i + 1) + ' (s)', old[i], t);
    });
    if (count > 12) add(show, label + ' · additional edits', 0, count - 12);
  };
  times('Clock marker', base.timecode?.markers.map(m => m.at) ?? [], next.timecode?.markers.map(m => m.at) ?? []);
  times('Lyric', base.lyrics?.map(l => l.time) ?? [], next.lyrics?.map(l => l.time) ?? []);
  times('Take event', base.take?.map(e => e.at) ?? [], next.take?.map(e => e.at) ?? []);
  add(show, 'Wall score', wallStatus(base), wallStatus(next));
  if (show.fields.length) entries.push(show);
  entries.push(...wallReview(base, next));
  const beforeNumbers = new Map(base.fixtures.map((f, i) => [f.id, i + 1]));
  const afterNumbers = new Map(next.fixtures.map((f, i) => [f.id, i + 1]));
  const timingNumbers = new Map([...beforeNumbers, ...afterNumbers]);
  function trackingChanges(entry: Change, before?: Cue, after?: Cue, prefix = '') {
    if (!before?.tracking && !after?.tracking) return;
    const units = new Set([...Object.keys(before?.tracking ?? {}), ...Object.keys(after?.tracking ?? {})]);
    for (const id of units) {
      const keys = new Set([...rowAttributes(before?.tracking?.[id]), ...rowAttributes(after?.tracking?.[id])]);
      for (const attr of keys) {
        const name = prefix + 'Fixture ' + timingNumbers.get(id) + ' · tracked ' + attributeLabel(attr).toLowerCase();
        const a = instruction(before, id, attr), b = instruction(after, id, attr);
        add(entry, name, describeMove(a, attr), describeMove(b, attr));
        if (!a?.keys && !b?.keys) continue;
        // Identical first and last positions can hide a different route.
        // Bound the diff for large rigs without rounding away small changes.
        const point = (k?: TrackingKey) => k && k.value + '° at ' + k.time + ' s';
        let changed = 0;
        compareKeys(a?.keys ?? [], b?.keys ?? [], k => k.time, (i, from, to) => {
          if (from?.time === to?.time && from?.value === to?.value) return;
          if (++changed <= 8) add(entry, name + ' · Key ' + (i + 1), point(from), point(to));
          if (after && entry.cue !== undefined) {
            const duration = (next.cues[entry.cue + 1]?.time ?? next.duration) - after.time;
            entry.previewTime ??= after.time + Math.max(0, Math.min((to ?? from)!.time, duration - 0.001));
          }
        });
        if (changed > 8) add(entry, name + ' · Additional key changes', 0, changed - 8);
      }
    }
  }
  const ids = (a: string[] | undefined, n: Map<string, number>) =>
    a ? a.map((id) => n.get(id) ?? '?').join(', ') || '∅' : 'Group';
  function palettes(s: Show) {
    type Info = {
      index: number;
      entry: LibraryEntry;
      count: number;
      cue?: number;
      executor?: number;
      executorStep?: number;
    };
    const map = new Map<string, Info>(
      s.library?.map((entry, index) => [entry.id, { entry, index, count: 0 }]),
    );
    if (map.size)
      for (const use of allUses(s)) {
        if (!use.layer.links) continue;
        for (const id of Object.values(use.layer.links)) {
          const found = map.get(id);
          if (!found || found.count++ > 0) continue;
          if (use.executor) {
            found.executor = use.executor.slot;
            found.executorStep = use.step! + 1;
          } else found.cue = s.cues.indexOf(use.cue);
        }
      }
    return map;
  }
  const oldPalettes = palettes(base),
    nextPalettes = palettes(next);
  const point = (v: Partial<Layer> | undefined, s: Show) =>
    v?.point &&
    [v.point.x * s.venue.width, (1 - v.point.y) * s.venue.height, v.point.depth * s.venue.depth]
      .map(number)
      .join(' ');
  for (const id of new Set([...nextPalettes.keys(), ...oldPalettes.keys()])) {
    const a = oldPalettes.get(id),
      b = nextPalettes.get(id);
    const item = (b ?? a)!;
    const entry: Change = {
      name: 'Palette ' + (item.index + 1) + ' · ' + item.entry.name,
      type: 'palette',
      fields: [],
      cue: b?.cue,
      executor: b?.executor,
      executorStep: b?.executorStep,
    };
    const v = a?.entry.values,
      w = b?.entry.values;
    add(entry, a && b ? 'Name' : a ? 'Remove palette' : 'Add palette', a?.entry.name, b?.entry.name);
    add(entry, 'Type', a && libraryKinds[a.entry.kind], b && libraryKinds[b.entry.kind]);
    add(entry, 'Linked layers', a?.count, b?.count);
    compare(entry, v ?? {}, w ?? {});
    add(entry, 'Colors', v?.colors?.join(' '), w?.colors?.join(' '));
    add(entry, 'Point X Y Z (m)', point(v, base), point(w, next));
    if (v?.mask || w?.mask)
      add(entry, 'Fixtures', v && ids(v.mask, beforeNumbers), w && ids(w.mask, afterNumbers));
    if (entry.fields.length) entries.push(entry);
  }
  const summary = (l: Layer) =>
    [l.target, l.effect, l.colors.join(' '), number(l.level * 100) + '%'].join(' · ') +
    (l.keepColor ? ' · Keep layer color' : '');
  function arcChanges(entry: Change, from?: Cue, to?: Cue, prefix = '') {
    add(entry, prefix + 'Last section direction', scoreLabel(from?.scoreOrigin), scoreLabel(to?.scoreOrigin));
    const surfaces = new Set([...pixelLooks(from), ...pixelLooks(to)].map(p => p.target));
    for (const target of surfaces) {
      const old = from && pixelOn(from,target), next = to && pixelOn(to,target);
      for (const key of Object.keys(pixelLabels) as (keyof PixelLook)[]) {
        const value = (p?: PixelLook) => !p ? undefined : key === 'palette' && p.palette === 'source'
          ? 'Follow lights' : p[key];
        add(entry, prefix + 'Pixels · ' + pixelTitle(target) + ' · ' + pixelLabels[key], value(old), value(next));
      }
    }
    if (!from?.arc && !to?.arc) return;
    const a = from?.arc ?? neutralArc(),
      b = to?.arc ?? neutralArc();
    const label = prefix + 'Song arc · ';
    add(entry, label + 'Palette', arcPalettes[a.palette], arcPalettes[b.palette]);
    add(entry, label + 'Shape', arcShapes[a.shape], arcShapes[b.shape]);
    add(entry, label + 'Level', a.level + '%', b.level + '%');
    add(entry, label + 'Motion', a.motion + '%', b.motion + '%');
    add(entry, label + 'Width', a.width + '%', b.width + '%');
    add(entry, label + 'Locked', !!a.locked, !!b.locked);
    add(entry, label + 'Reason', a.reason, b.reason);
  }
  function balanceChanges(entry: Change, from?: Cue, to?: Cue, prefix = '') {
    if (!from?.balance && !to?.balance) return;
    const grade = (v?: BalanceGrade) =>
      v
        ? 'Gain ' +
          number(v.gain * 100) +
          '% · Saturation ' +
          number(v.saturation * 100) +
          '% · Hue ' +
          number(v.hue) +
          '°'
        : 'Neutral';
    for (const zone of zones) {
      const before = from?.balance?.[zone],
        after = to?.balance?.[zone];
      if (before || after)
        add(entry, prefix + 'Balance · ' + balanceZones[zone], grade(before), grade(after));
    }
  }
  function timingChanges(entry: Change, a: Transition | undefined, b: Transition | undefined, prefix = '') {
    if (!a && !b) return;
    const before = timingSummary(a, beforeNumbers, false);
    const after = timingSummary(b, afterNumbers, false);
    for (const key of new Set([...before.keys(), ...after.keys()]))
      add(entry, prefix + 'Timing · ' + key, before.get(key), after.get(key));
    individualChanges(a, b, timingNumbers, (label, from, to) =>
      add(entry, prefix + 'Timing · ' + label, from, to),
    );
    const changed = b?.parts?.filter((p) => before.get('Part ' + p.number) !== after.get('Part ' + p.number));
    return changed?.length === 1 ? changed[0].number : undefined;
  }
  function layerChanges(entry: Change, a: Cue, b: Cue, context = '') {
    const old = new Map(a.layers.map((l, i) => [l.id, { l, i }]));
    b.layers.forEach((layer, j) => {
      const prev = old.get(layer.id);
      const prefix = context + (j + 1) + ' · ' + layer.name + ' / ';
      if (!prev) {
        add(entry, prefix + 'New layer', null, summary(layer));
        for (const row of framingChanges(undefined, layer.framing))
          add(entry, prefix + row.label, row.before, row.after);
        return;
      }
      old.delete(layer.id);
      compare(entry, prev.l, layer, prefix);
      for (const row of motionChanges(prev.l, layer, next.venue))
        add(entry, prefix + row.label, row.before, row.after);
      for (const key of ['iris', 'frost'] as const) {
        const oldCurve = prev.l.choreography?.keys.some((k) => k[key] !== undefined);
        const nextCurve = layer.choreography?.keys.some((k) => k[key] !== undefined);
        if (!!oldCurve !== !!nextCurve)
          add(
            entry,
            prefix + titles[key] + ' source',
            oldCurve ? 'Motion curve' : 'Layer',
            nextCurve ? 'Motion curve' : 'Layer',
          );
      }
      add(
        entry,
        prefix + 'Color source',
        prev.l.keepColor ? 'Keep layer color' : 'Follow arc',
        layer.keepColor ? 'Keep layer color' : 'Follow arc',
      );
      add(entry, prefix + 'Order', prev.i + 1, j + 1);
      add(entry, prefix + 'Palette', prev.l.colors.join(' '), layer.colors.join(' '));
      add(entry, prefix + 'Point X Y Z (m)', point(prev.l, base), point(layer, next));
      if (prev.l.links || layer.links) {
        for (const kind of Object.keys(libraryKinds) as LibraryKind[]) {
          const before = prev.l.links?.[kind],
            after = layer.links?.[kind];
          if (before === after) continue;
          const previous = before && oldPalettes.get(before),
            current = after && nextPalettes.get(after);
          add(
            entry,
            prefix + libraryKinds[kind] + ' link',
            previous ? previous.index + 1 + ' · ' + previous.entry.name : 'Local',
            current ? current.index + 1 + ' · ' + current.entry.name : 'Local',
          );
        }
      }
      if (JSON.stringify(prev.l.mask) !== JSON.stringify(layer.mask))
        add(entry, prefix + 'Fixtures', ids(prev.l.mask, beforeNumbers), ids(layer.mask, afterNumbers));
    });
    for (const { l } of old.values()) add(entry, context + 'Remove ' + l.name, summary(l), null);
    for (const id of new Set([...Object.keys(a.focus), ...Object.keys(b.focus)])) {
      const text = (c: Cue) =>
        Object.hasOwn(c.focus, id) ? c.focus[id].pan + '°, ' + c.focus[id].tilt + '°' : 'Rig';
      add(
        entry,
        context + 'Focus · fixture ' + (afterNumbers.get(id) ?? beforeNumbers.get(id) ?? '?'),
        text(a),
        text(b),
      );
    }
  }
  const oldCues = new Map(base.cues.map((c) => [c.id, c]));
  const marks = markReview(next, base);
  next.cues.forEach((cue, i) => {
    const before = oldCues.get(cue.id);
    const e: Change = { name: i + 1 + ' · ' + cue.name, cue: i, type: 'cue', fields: [] };
    if (!before) {
      add(e, 'Insert cue', null, number(cue.time) + ' s · ' + cue.layers.length + ' layers');
      cue.layers.forEach((l, j) => {
        for (const row of framingChanges(undefined, l.framing))
          add(e, j + 1 + ' · ' + l.name + ' / ' + row.label, row.before, row.after);
      });
    } else {
      oldCues.delete(cue.id);
      compare(e, before, cue);
      layerChanges(e, before, cue);
    }
    trackingChanges(e, before, cue);
    for (const [k, r] of (cue.recipes ?? []).entries()) {
      if (before?.recipes?.[k]) continue;
      add(e, 'Add recipe ' + (k+1), null, recipeSummary(next, r));
    }
    const oldRows = e.fields.length;
    const previewPart = timingChanges(e, before?.transition, cue.transition);
    if (before?.transition?.parts || cue.transition?.parts)
      add(e, 'Complete after (s)', before && cueDuration(before), cueDuration(cue));
    if (e.fields.length > oldRows || (before && before.fade !== cue.fade))
      e.previewTime = timingPreview(next, i, previewPart);
    for (const mark of marks.get(i) ?? []) {
      add(e, mark.label, mark.before, mark.after);
      e.previewTime ??= mark.previewTime;
    }
    balanceChanges(e, before, cue);
    arcChanges(e, before, cue);
    if (before?.trigger || cue.trigger)
      add(
        e,
        i === 0 ? 'Stack trigger · first cue uses manual GO' : 'Stack trigger',
        before && triggerLabel(before.trigger),
        triggerLabel(cue.trigger),
      );
    if (e.fields.length) entries.push(e);
  });
  for (const c of oldCues.values())
    entries.push({
      name: c.name,
      type: 'cue',
      fields: [{ label: 'Remove cue', before: number(c.time) + ' s', after: '—' }],
    });
  const old = new Map(base.fixtures.map((f) => [f.id, f]));
  const mode = (f: Fixture) =>
    f.personality ? [f.personality.name, f.personality.mode].join(' ') : f.profile;
  next.fixtures.forEach((f, i) => {
    const a = old.get(f.id);
    const e: Change = { name: '#' + (i + 1) + ' · ' + f.name, type: 'fixture', fixture: i, fields: [] };
    if (!a) {
      for (const row of framingChanges(undefined, f.framing)) add(e, row.label, row.before, row.after);
      add(
        e,
        'Add ' + mode(f),
        null,
        'U' + f.dmxUniverse + ' / ' + f.dmxChannel + ' · ' + (f.enabled ? 'Enabled' : 'Muted'),
      );
    } else {
      old.delete(f.id);
      compare(e, a, f);
      add(e, 'Mode', mode(a), mode(f));
      if (a.personality && f.personality && mode(a) === mode(f))
        f.personality.channels.forEach((ch, j) =>
          add(e, ch.name + ' · slot ' + (j + 1), a.personality!.channels[j]?.value, ch.value),
        );
    }
    if (e.fields.length) entries.push(e);
  });
  for (const f of old.values())
    entries.push({
      name: f.name,
      type: 'fixture',
      fields: [{ label: 'Remove fixture', before: mode(f), after: '—' }],
    });
  const beforeFx = new Map(base.effects?.map((c) => [c.id, c]));
  for (const [i, c] of (next.effects ?? []).entries()) {
    const old = beforeFx.get(c.id);
    const entry: Change = {
      name: `FX ${i + 1} · ${c.name}`,
      type: 'fx',
      fields: [],
      previewTime: c.start + Math.min(c.duration * 0.5, Math.max(0.15, c.fadeIn)),
      cue: next.cues.findLastIndex((k) => k.time <= c.start),
    };
    compare(entry, old ?? {}, c);
    if (entry.fields.length) entries.push(entry);
    beforeFx.delete(c.id);
  }
  for (const c of beforeFx.values())
    entries.push({
      name: c.name,
      type: 'fx',
      fields: [
        { label: 'Remove visual effect', before: c.kind + ' · ' + number(c.start) + ' s', after: '—' },
      ],
    });
  const anchorName = (p: SetPiece | undefined, numbers: Map<string, number>) =>
    !p
      ? undefined
      : !p.fixtureId
        ? 'Venue'
        : numbers.has(p.fixtureId)
          ? 'Fixture ' + numbers.get(p.fixtureId)
          : 'Missing fixture';
  const pieces = new Map(base.set?.map((p, i) => [p.id, { p, i }]));
  function pieceChange(before: SetPiece | undefined, after: SetPiece | undefined, index: number) {
    const p = (after ?? before)!;
    const entry: Change = { type: 'set', name: `Piece ${index + 1} · ${p.name}`, fields: [] };
    const props = (p?: SetPiece) =>
      p
        ? {
            name: p.name,
            kind: p.kind,
            color: p.color,
            'X (m)': p.x,
            'Y (m)': p.y,
            'Z (m)': p.z,
            'Width (m)': p.width,
            'Height (m)': p.height,
            'Depth (m)': p.depth,
            'Yaw (°)': p.yaw,
            'Pitch (°)': p.pitch,
            'Roll (°)': p.roll,
            triangles: p.mesh ? p.mesh.indices.length / 3 : undefined,
          }
        : {};
    add(entry, 'Anchor', anchorName(before, beforeNumbers), anchorName(after, afterNumbers));
    if (before?.hung || after?.hung)
      add(
        entry,
        'Attached fixtures',
        before?.hung && ids(before.hung, beforeNumbers),
        after?.hung && ids(after.hung, afterNumbers),
      );
    compare(entry, props(before), props(after));
    if (entry.fields.length) entries.push(entry);
  }
  next.set?.forEach((p, i) => {
    pieceChange(pieces.get(p.id)?.p, p, i);
    pieces.delete(p.id);
  });
  for (const { p, i } of pieces.values()) pieceChange(p, undefined, i);

  const oldSlots = new Map(base.executors?.map((e) => [e.slot, e]));
  const newSlots = new Map(next.executors?.map((e) => [e.slot, e]));
  const events = (show: Show, e?: Executor) =>
    e ? (show.take?.filter((event) => event.executor === e.id).map((event) => event.at) ?? []) : [];
  const stepSummary = (c: Cue | undefined, numbers: Map<string, number>) => {
    if (!c) return;
    const aim = Object.keys(c.focus).length;
    const layers = c.layers.map((l) => {
      const mask = l.mask
        ? 'Fixtures ' + (l.mask.length > 24 ? l.mask.length + ' selected' : ids(l.mask, numbers))
        : l.target;
      return [
        l.name,
        l.enabled ? mask : 'Muted · ' + mask,
        l.effect,
        l.colors.join(' ') + (l.keepColor ? ' · Keep layer color' : ''),
        number(l.level * 100) + '%',
        number(l.speed) + '×',
        l.blend,
        l.signal,
        l.movement,
        l.framing && frameDescription(l.framing),
      ]
        .filter(Boolean)
        .join(' · ');
    });
    return [c.name, number(c.fade) + ' s fade', ...(aim ? [aim + ' focus overrides'] : []), ...layers].join(
      ' / ',
    );
  };
  for (const slot of [...new Set([...oldSlots.keys(), ...newSlots.keys()])].sort((a, b) => a - b)) {
    const oldHandle = oldSlots.get(slot), newHandle = newSlots.get(slot);
    const a = oldHandle && resolveSequence(oldHandle, base.executors!),
      b = newHandle && resolveSequence(newHandle, next.executors!);
    const entry: Change = {
      type: 'executor',
      executor: b?.slot,
      name: `Executor ${slot} · ${(b ?? a)!.name}`,
      fields: [],
    };
    const replaces = a && b && a.id !== b.id;
    if (a?.sequenceSource || b?.sequenceSource)
      add(entry, 'Sequence source', base.executors?.find((x) => x.id === a?.sequenceSource)?.slot,
        next.executors?.find((x) => x.id === b?.sequenceSource)?.slot);
    if (replaces) add(entry, 'Program', 'Existing', 'Replaced');
    compare(entry, a ?? {}, b ?? {});
    const before = events(base, a),
      after = events(next, b);
    add(entry, 'Recorded events', before.length, after.length);
    if (before.length === after.length) {
      const shifted = before.filter((t, i) => t !== after[i]).length;
      if (shifted) add(entry, 'Retimed events', 0, shifted);
    }
    for (let i = 0; i < Math.max(a?.steps.length ?? 0, b?.steps.length ?? 0); i++) {
      const from = a?.steps[i],
        to = b?.steps[i],
        title = 'Step ' + (i + 1);
      const rowCount = entry.fields.length;
      if (!from || !to || from.id !== to.id || replaces) {
        add(entry, title, stepSummary(from, beforeNumbers), stepSummary(to, afterNumbers));
      } else {
        compare(entry, from, to, title + ' / ');
        layerChanges(entry, from, to, title + ' / ');
      }
      const beforeModifiers = entry.fields.length;
      const scope = (q: Cue | undefined, numbers: Map<string, number>) => {
        const a = q?.assert;
        if (!a || a === 'all') return a === 'all' ? 'Whole step' : 'New moves only';
        return [
          ...(a.parts ?? []).map(n => 'Part ' + n),
          ...Object.entries(a.fixtures ?? {}).map(([id, attrs]) =>
            'Fixture ' + numbers.get(id) + ' · ' +
            (attrs === 'all' ? 'All parameters' : attrs.map(attributeLabel).join(', '))),
        ].join(' / ');
      };
      if (from?.assert || to?.assert)
        add(entry, title + ' / Assert', scope(from, beforeNumbers), scope(to, afterNumbers));
      trackingChanges(entry, from, to, title + ' / ');
      if (
        from?.transition?.individual ||
        to?.transition?.individual ||
        from?.transition?.parts ||
        to?.transition?.parts
      )
        timingChanges(entry, from?.transition, to?.transition, title + ' / ');
      balanceChanges(entry, from, to, title + ' / ');
      arcChanges(entry, from, to, title + ' / ');
      if (
        to &&
        (entry.fields.length !== beforeModifiers || (from?.id === to.id && rowCount !== entry.fields.length))
      )
        entry.executorStep ??= i + 1;
    }
    if (entry.fields.length) entries.push(entry);
  }
  return entries;
}

export function needsConfirmation(show: Show, plan: ShowPlan) {
  return (
    plan.replaces ||
    plan.steps.some(
      (s) =>
        s.destructive ||
        (!!show.effects?.length && /^fx\s+(score|clear)\b/i.test(s.line)) ||
        /^(?:rescore\s|.*?\sremove$)/i.test(s.line),
    )
  );
}
function checkSelection(show: Show, pos: PlanPosition) {
  if (!Number.isInteger(pos.cue) || !Number.isInteger(pos.layer) || !show.cues[pos.cue]?.layers[pos.layer])
    throw Error('Select an existing cue and layer before planning.');
}
export class UnchangedPlan extends Error {}
export function buildPlan(original: Show, pos: PlanPosition, text: string, map?: SongMap, revision?: string): ShowPlan {
  return planEdits(original, pos, text, map, false, revision);
}

/** Set lists attribute the net edits once after all steps, including reversals. */
export function planSetStep(original: Show, command: string): ShowPlan {
  return planEdits(original, { cue: 0, layer: 0, fixture: -1 }, command, undefined, true);
}

// A child draft replays the parent commands from scratch. Bind new identities
// to the prefix that created them, before any later mask, mark, or edit can
// reference them. A revision can be a local session seed, so include the
// source stack identity as well as the operator's original selection.
function revisionIds(original: Show, pos: PlanPosition, lines: string[], revision: string) {
  const root = uuidV5(JSON.stringify([
    revision, original.cues[0].id, original.fixtures[0]?.id, pos.cue, pos.layer, pos.fixture,
  ]), uuidV5.URL);
  // Cue and layer IDs are scoped to their playback, even in imported shows.
  const stack = (cues: Cue[]) => new Map(cues.map((c) => [c.id, new Set(c.layers.map((l) => l.id))]));
  const main = stack(original.cues);
  const steps = new Map(original.executors?.map((x) => [x.id, stack(x.steps)]));
  const existing = (items?: { id: string }[]) => new Set(items?.map((item) => item.id));
  const playbacks = existing(original.executors), palettes = existing(original.library);
  const pieces = existing(original.set), clips = existing(original.effects);
  const patched = existing(original.fixtures);
  // A projection can retain a reference to a deleted clip. Never accidentally
  // enroll another clip when the same command is run against a revised source.
  for (const ref of original.projection?.clipIds ?? []) clips.add(ref);
  return (show: Show, step: number, firstFixture: number, start = false) => {
    let namespace: string;
    const id = (name: string) => uuidV5(name, namespace ??= uuidV5(JSON.stringify(lines.slice(0, step + 1)), root));
    function fresh(key: string, known: { has(value: string): boolean }) {
      let next = id(key);
      for (let n = 1; known.has(next); n++) next = id(key + '/' + n);
      return next;
    }
    const fixtures = new Map<string, string>();
    for (let i = firstFixture; i < show.fixtures.length; i++) {
      const f = show.fixtures[i];
      // House/tour plots and Classic layouts deliberately share named IDs.
      const next = start && /^(venue-|fix-)/.test(f.id) ? f.id : fresh('fixture/' + i, patched);
      patched.add(next);
      if (start) fixtures.set(f.id, next);
      f.id = next;
    }
    if (start && fixtures.size) {
      // Template references must use the same IDs as the finished patch.
      show.cues = show.cues.map((cue) => remapCue(cue, fixtures));
      for (const piece of show.set ?? []) {
        if (piece.fixtureId) piece.fixtureId = fixtures.get(piece.fixtureId)!;
        if (piece.hung) piece.hung = piece.hung.map((ref) => fixtures.get(ref)!);
      }
    }
    function bindStack(cues: Cue[], known: ReturnType<typeof stack>, prefix = '') {
      const created = new Map<string, string>();
      cues.forEach((cue, i) => {
        let layers = known.get(cue.id);
        if (!layers) {
          const next = fresh(prefix + 'cue/' + i, known);
          created.set(cue.id, next);
          cue.id = next;
          known.set(next, layers = new Set<string>());
        }
        for (const [j, layer] of cue.layers.entries()) {
          if (layers.has(layer.id)) continue;
          layer.id = fresh(prefix + 'layer/' + i + '/' + j, layers);
          layers.add(layer.id);
        }
      });
      if (created.size) for (const cue of cues)
        for (const mark of Object.values(cue.marks ?? {}))
          if (mark.from && created.has(mark.from)) mark.from = created.get(mark.from);
    }
    function bind(items: { id: string }[] | undefined, known: Set<string>, kind: string) {
      const created = new Map<string, string>();
      items?.forEach((item, i) => {
        if (known.has(item.id)) return;
        if (start && kind === 'piece' && item.id.startsWith('venue-')) {
          known.add(item.id);
          return;
        }
        const next = fresh(kind + '/' + i, known);
        created.set(item.id, next);
        item.id = next;
        known.add(next);
      });
      return created;
    }
    bindStack(show.cues, main);
    bind(show.set, pieces, 'piece');
    const effects = bind(show.effects, clips, 'effect');
    if (show.projection && effects.size)
      show.projection.clipIds = show.projection.clipIds.map((ref) => effects.get(ref) ?? ref);
    const library = bind(show.library, palettes, 'palette');
    if (library.size) for (const { layer } of allUses(show)) {
      const links = layer.links;
      if (!links) continue;
      for (const key of Object.keys(links) as LibraryKind[]) {
        const ref = links[key]!;
        if (library.has(ref)) links[key] = library.get(ref)!;
      }
    }
    const executors = bind(show.executors, playbacks, 'executor');
    if (executors.size) for (const event of show.take ?? [])
      event.executor = executors.get(event.executor) ?? event.executor;
    for (const x of show.executors ?? []) {
      if (x.sequenceSource) x.sequenceSource = executors.get(x.sequenceSource) ?? x.sequenceSource;
      let known = steps.get(x.id);
      if (!known) steps.set(x.id, known = stack([]));
      bindStack(x.steps, known, 'executor/' + x.id + '/');
    }
  };
}

function planEdits(original: Show, pos: PlanPosition, text: string, map: SongMap | undefined, batch: boolean, revision?: string): ShowPlan {
  checkSelection(original, pos);
  const lines = planSteps(text);
  const bindIds = revision ? revisionIds(original, pos, lines, revision) : undefined;
  if (lines.some(recipeLine) && (batch || !lines.every(recipeLine)))
    throw Error('Review new cue recipes in a separate, single-show draft.');
  let show = structuredClone(original);
  let anchor = show.cues[pos.cue];
  let ref = anchor.layers[pos.layer];
  let focus: Cue | undefined, layer: Layer | undefined, fixture: Fixture | undefined;
  // Resolve the relevant objects as each line runs, then warn against the
  // final draft. Later commands can replace a slot, unlink or enable motion.
  const designGuards:DesignGuard[]=[];
  const checkMotion = new Map<number, { master?: string; playback?: string }>();
  const substitutions = new Map<string, string>();
  const selectedId = original.fixtures[pos.fixture]?.id;
  let replaces = false;
  const steps = lines.map((raw, i) => {
    try {
      // Earlier patch commands can change the ordinal of the original selection.
      const selected = /\bselected\b/i.test(raw)
        ? show.fixtures.findIndex((f) => f.id === selectedId) + 1
        : undefined;
      const line = markLine(raw, selected);
      const start = /^start\s+(\S+)(?:\s+(\S+))?$/i.exec(line);
      if (start) {
        const [, template, id] = start;
        if (i) throw Error('Start a new show on the first line only.');
        if (!Object.hasOwn(templates, template)) throw Error('Choose an available show template.');
        show = createShow(template);
        if (id && !isStudy(template)) throw Error('Choose a Red Rocks study for a fixture package.');
        if (id && isStudy(template)) show = configureStudy(show, template, id);
        bindIds?.(show, i, 0, true);
        anchor = show.cues[0];
        ref = anchor.layers[0];
        replaces = true;
        return { title: 'Replace show', detail: templates[template] + (id ? ' · ' + id : ''), line };
      }
      const cue = show.cues.findIndex((c) => c.id === anchor.id);
      const j = show.cues[cue]?.layers.findIndex((l) => l.id === ref.id) ?? -1;
      const resolved = resolvePaletteName(show, line);
      const firstNew = show.fixtures.length;
      const palette = libraryCommand(show, resolved, cue, j);
      const step: Step | undefined =
        palette ??
        (recipeLine(line) ? addRecipe(show, original, line, cue) : undefined) ??
        levelCommand(show, line, cue) ??
        trackingCommand(show, line, cue, selected) ??
        applyBalanceCommand(show, line, cue) ??
        wallCommand(show, cue, line) ??
        conformCommand(show, line) ??
        showCommand(show, line, replaces ? undefined : map) ??
        productionCommand(show, line, cue) ??
        fxCommand(show, line, cue, replaces ? undefined : map) ??
        applyRigCommand(show, line, substitutions) ??
        applyCueCommand(show, line, cue, j, designGuards);
      if (!step) throw Error('Unknown command. Choose a recipe to see the syntax.');
      bindIds?.(show, i, firstNew);
      const masterEdit =
        palette &&
        /^palette\s+(\d+|last)\s+((?:re)?link\s+executor|move|beam|point|update)\b/i.exec(resolved);
      if (masterEdit) {
        const entry = show.library?.at(masterEdit[1].toLowerCase() === 'last' ? -1 : +masterEdit[1] - 1);
        const direct = /link/i.test(masterEdit[2]);
        const playback = direct ? show.executors?.find((x) => x.slot === step.executor)?.id : undefined;
        if (entry && (!direct || playback)) checkMotion.set(i, { master: entry.id, playback });
      } else if (step.executor && /^executor\s+\d+\s+(?:cue|stack|motion\s+off)\b/i.test(line)) {
        const playback = show.executors?.find((x) => x.slot === step.executor);
        if (playback) checkMotion.set(i, { playback: playback.id });
      }
      if (!palette) {
        const count = detachEdits(show);
        if (count) step.detail += ' · detach ' + count + ' palette link' + (count === 1 ? '' : 's');
      }
      if (step.cueIndex !== undefined) {
        focus = show.cues[step.cueIndex];
        layer = step.layerIndex === undefined ? undefined : focus?.layers[step.layerIndex];
      }
      if (step.fixtureIndex !== undefined) fixture = show.fixtures[step.fixtureIndex];
      return { ...step, line };
    } catch (e) {
      throw Error('Step ' + (i + 1) + ' · ' + (e instanceof Error ? e.message : 'Check the command.'));
    }
  });
  detachEdits(show);
  for(const verify of designGuards) verify(show);
  // Store the reviewed authorship on the draft itself. The same plan feeds
  // previews, the rehearsal shelf and set lists as well as the main editor.
  if (!batch) recordEdits(replaces ? { cues: [] } : original, show, 'assistant');
  validateShow(show);
  guardWall(original, show);
  if (!replaces) {
    guardProtectedTracking(original, show, substitutions);
    guardProgram(original, show);
  }
  if (checkMotion.size) {
    const inactive = (show.executors ?? [])
      .filter((x) => !x.motion)
      .map((x) => resolveSequence(x, show.executors!))
      .map((x) => ({
        id: x.id,
        slot: x.slot,
        links: x.steps.map(motionPaletteLinks),
      }));
    for (const [i, { master, playback }] of checkMotion) {
      const slots = inactive
        .filter(
          (x) =>
            (!playback || playback === x.id) &&
            x.links.some((ids) => (master ? ids.has(master) : ids.size > 0)),
        )
        .map((x) => x.slot);
      if (slots.length)
        steps[i].detail +=
          ' · Motion off on slot' +
          (slots.length === 1 ? ' ' : 's ') +
          slots.join(', ') +
          '. Linked aim and beam controls are inactive.';
    }
  }
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0] || 'Review the proposed patch.');
  const diff = changes(original, show);
  if (!diff.length) throw new UnchangedPlan('These steps leave the show unchanged.');
  const last = steps.at(-1);
  if (last?.title === 'Move in black' && 'cueIndex' in last) {
    const entry = diff.find((e) => e.type === 'cue' && e.cue === last.cueIndex);
    if (entry) last.previewTime = entry.previewTime;
  }
  const index = Math.max(
    0,
    show.cues.findIndex((c) => c.id === (focus ?? anchor).id),
  );
  const indexLayer = Math.max(
    0,
    show.cues[index].layers.findIndex((l) => l.id === (layer ?? ref).id),
  );
  return {
    show,
    steps,
    changes: diff,
    replaces,
    checks: preflight(show, patch),
    universes: patch.universes.length,
    pixels: patch.pixels,
    position: {
      cue: index,
      layer: indexLayer,
      fixture: fixture ? show.fixtures.findIndex((f) => f.id === fixture?.id) : -1,
    },
  };
}

const clean = (s: string, len = 48) => s.replace(/[\x00-\x1f\u007f\u0085\u2028\u2029]+/g, ' ').slice(0, len);

// Deliberately omit IDs, fixture addresses, notes, circuit data, media, and filenames.
export function planContext(show: Show, pos: PlanPosition, draft = '', brief = '') {
  checkSelection(show, pos);
  if (wantsWall(brief))
    return wallContext(draft.trim() ? buildPlan(show, pos, draft).show : show, pos.cue, brief);
  const first = show.cues[pos.cue],
    focus = show.fixtures[pos.fixture];
  const previous = draft.trim() ? '\nPrevious draft:\n' + planSteps(draft).join('\n') : '';
  const rows = [
    'Timing edits: conform 2-4 shift -80ms or conform 2=13.5 3=22.75 (seconds). Cue 1 fixed. Optional suffix "with fx lyrics markers take" follows cue timing for chosen lanes only.',
    'All numbers start at 1. Current cue ' +
      (pos.cue + 1) +
      ' layer ' +
      (pos.layer + 1) +
      (focus ? ', selected fixture ' + (pos.fixture + 1) : '') +
      '.',
    'Show ' +
      show.bpm +
      ' BPM, ' +
      number(show.duration) +
      ' s, master ' +
      number(show.master * 100) +
      '%, ' +
      show.cues.length +
      ' cues, ' +
      show.fixtures.length +
      ' fixtures, venue ' +
      [show.venue.width, show.venue.height, show.venue.depth].join('x') +
      ' m.',
  ];
  const intent = (brief + '\n' + draft).replace(/"[^"\n]*"/g, '').replace(
    /^(?:show name|cue \S+ (?:note|rename|layer \S+ rename|add layer \S+)) [^;\n]+$/gim, '');
  if (/\b(?:paths?|phrases?|choreography|keyframes?|motion keys?|focus marks?)\b/i.test(intent)) {
    // Motion has its own constrained grammar. Avoid enumerating unrelated
    // fixture groups, other cues and editor notes on a single-track request.
    const paths = focus ? (['pan', 'tilt', 'zoom'] as const).flatMap(axis => {
      const move = instruction(first, focus.id, axis);
      if (!move?.keys) return [];
      return ['Fixture ' + (pos.fixture + 1) + ' tracked ' + axis + ' · ' + describeMove(move, axis)];
    }) : [];
    if (paths.length) paths.push('Fixture key times are cue-relative seconds. Scalar tracking replaces an entire path.');
    const compact = [...rows.slice(1), ...paths, ...motionContext(show, pos, intent)].join('\n') + previous;
    if (compact.length > 6000)
      throw Error('Select fewer motion tracks or apply the previous steps first.');
    return compact;
  }
  const groups = roles
    .map((role) => {
      const list = show.fixtures.flatMap((f, i) => (f.group === role ? [i + 1] : []));
      if (!list.length) return '';
      const ranges: string[] = [];
      for (let k = 0; k < list.length && ranges.length < 5; k++) {
        const start = list[k];
        while (list[k + 1] === list[k] + 1) k++;
        ranges.push(start === list[k] ? String(start) : start + '-' + list[k]);
      }
      return role + ' (' + list.length + '): ' + ranges.join(',') + (ranges.length === 5 ? '…' : '');
    })
    .filter(Boolean);
  const frameInfo = (frame: Layer['framing']) =>
    frame
      ? ' frame cuts ' +
        frame.cuts.map((n) => number(n * 100)).join(' ') +
        ', frame angles ' +
        frame.angles.map(number).join(' ') +
        ', frame rotate ' +
        number(frame.rotation)
      : '';
  rows.push('Fixture groups ' + groups.join(' / '));
  rows.push(equipmentBrief(inventory(show.fixtures),focus));
  const saved = [
    ...cueKeys.filter((k) => fieldKept(first, k)),
    ...layerKeys.filter((k) => fieldKept(first.layers[pos.layer], k)).map((k) => 'layer.' + k),
  ];
  if (saved.length) rows.push('Preserve on current cue and selected layer: ' + saved.join(', ') + '.');
  rows.push(...trackingContext(show,pos.cue,pos.fixture));
  if (focus && first.transition?.individual && Object.hasOwn(first.transition.individual, focus.id)) {
    const windows = first.transition.individual[focus.id];
    rows.push(
      'Current cue fade ' +
        number(first.fade) +
        ' s. Selected fixture timing ' +
        detailLanes
          .filter((k) => windows[k])
          .map((k) => k + ' ' + windowText(windows[k]))
          .join(', '),
    );
  }
  if (focus)
    rows.push(
      'Selected ' +
        clean(focus.name) +
        ' ' +
        (focus.personality?.catalog ?? focus.kind) +
        ' ' +
        focus.group +
        frameInfo(focus.framing),
    );
  const arcInfo = (cue: Cue) => {
    const a = arcOf(cue);
    return `arc ${a.palette} ${a.shape} level ${a.level} motion ${a.motion} width ${a.width}${a.locked ? ' locked' : ''}`;
  };
  const layerInfo = (l: Layer, i: number) =>
    'Layer ' +
    (i + 1) +
    ' ' +
    clean(l.name, 30) +
    ' ' +
    (l.mask ? 'selection' : l.target) +
    ' ' +
    l.effect +
    (l.movement ? ' ' + l.movement : '') +
    ' ' +
    l.colors.join(' ') +
    ' ' +
    number(l.level * 100) +
    '% speed ' +
    number(l.speed) +
    (l.focusDistance===undefined?'':' lens focus '+pct(l.focusDistance)) +
    (l.keepColor ? ' keep color' : ' follow arc') +
    frameInfo(l.framing);
  rows.push(
    'Current ' + clean(first.name) + ' at ' + number(first.time) + ' s',
    'Current ' + arcInfo(first),
    layerInfo(first.layers[pos.layer], pos.layer),
  );
  if (rows.join('\n').length + previous.length > 5880)
    throw Error('This draft is too long for a follow-up. Edit the steps directly or apply them first.');
  function push(line: string) {
    if (rows.join('\n').length + previous.length + line.length + 1 > 6000) return false;
    rows.push(line);
    return true;
  }
  push(levelContext(show, pos.cue));
  push(recipeContext(show,pos.cue));
  if (first.marks) {
    for (const { label, after } of markReview(show).get(pos.cue)?.slice(0, 8) ?? [])
      if (!push('Current cue ' + label + ' · ' + after)) break;
  }
  const parts = partBrief(first.transition, show.fixtures);
  if (parts) {
    push(
      'Current cue parts ' +
        first.transition!.parts!.length +
        ' · base ' +
        number(first.fade) +
        ' s · complete ' +
        number(cueDuration(first)) +
        ' s',
    );
    for (const p of parts) {
      const scope = p.patch ? 'fixtures ' + p.patch : p.count + ' fixtures';
      if (
        !push(
          'Part ' +
            p.number +
            ' ' +
            clean(p.name) +
            ' · ' +
            scope +
            ' · ' +
            p.lanes.join(',') +
            ' · ' +
            number(p.delay) +
            ' s delay · ' +
            number(p.duration) +
            ' s fade · ' +
            p.ease,
        )
      )
        break;
    }
  }
  const available = zones.filter((zone) => show.fixtures.some((f) => inZone(f, zone)));
  if (available.length) push('Balance zones: ' + available.join(', '));
  if (first.balance) {
    const settings = available.flatMap((zone) => {
      const v = first.balance?.[zone];
      return v
        ? [
            zone +
              ' gain ' +
              number(v.gain * 100) +
              ' saturation ' +
              number(v.saturation * 100) +
              ' hue ' +
              number(v.hue),
          ]
        : [];
    });
    if (settings.length) push('Current balance: ' + settings.join(' / '));
  }
  if (show.library?.length) {
    push('Shared palettes: ' + show.library.length + '. Use palette NUMBER or last.');
    for (const [i, entry] of show.library.slice(0, 16).entries())
      push(
        'Palette ' +
          (i + 1) +
          ' ' +
          entry.kind +
          ' ' +
          clean(entry.name, 32) +
          frameInfo(entry.values.framing),
      );
  }
  if (show.executors?.length) {
    push(`Desk: ${show.executors.length} programmed slots. Use absolute slot numbers.`);
    for (const e of show.executors.slice(0, 8))
      push(
        `Executor ${e.slot} ${clean(e.name, 22)} · ${resolveSequence(e, show.executors).steps.length} steps ` +
          (e.sequenceSource ? 'linked to executor ' + show.executors.find((x) => x.id === e.sequenceSource)?.slot + ' (edit steps there) ' : '') +
          `${e.mode} ${e.beat} beats ${number(e.level * 100)}% ` +
          (e.trackingPriority === undefined ? e.blend : 'tracking priority ' + e.trackingPriority +
            (e.priorityClass ? ' '+e.priorityClass : '') + (e.assertAll ? ' assert all' : '')),
      );
  }
  if (show.set?.length) {
    push(`Set: ${show.set.length} pieces. Metres from front left, Y up, Z back.`);
    for (const [index, p] of show.set.slice(0, 10).entries())
      push(
        `Piece ${index + 1} ${p.kind} ${p.kind === 'mesh' ? '' : clean(p.name, 20)} at ${[p.x, p.y, p.z].map(number).join(' ')} size ${[p.width, p.height, p.depth].map(number).join(' ')} ${p.color}${p.fixtureId ? ' fixture offsets' : ''}${p.hung ? ' carries ' + p.hung.length + ' fixtures' : ''}`,
      );
  }
  if (show.effects?.length) {
    push('Visual FX only, ' + show.effects.length + ' clips.');
    for (const [n, c] of show.effects.slice(0, 16).entries())
      push(
        'FX ' +
          (n + 1) +
          ' ' +
          c.kind +
          ' at ' +
          number(c.start) +
          ' s for ' +
          number(c.duration) +
          ' s ' +
          number(c.intensity * 100) +
          '% ' +
          c.color +
          (c.kind === 'laser' ? ' ' + c.pattern + ' ' + (c.phrasing ?? 'flow') +
            ' count ' + c.count + ' rays ' + (c.rays ?? laserControls.rays) + ' spectrum ' + number(100 * (c.spectrum ?? laserControls.spectrum)) + '%' +
            ' opening ' + number(100 * (c.opening ?? laserControls.opening)) + '% incline ' + number(100 * (c.incline ?? laserControls.incline)) +
            '% speed ' + number(c.speed) : '') +
          (c.enabled ? '' : ' muted'),
      );
  }
  for (let i = 0; i < show.cues.length; i++) {
    const c = show.cues[i],
      tag = section(c);
    if (
      !push(
        'Cue ' +
          (i + 1) +
          ' ' +
          clean(c.name, 32) +
          (tag !== c.name && Object.values<string>(sceneNames).includes(tag)
            ? ' (' + clean(tag, 18) + ')'
            : '') +
          ' ' +
          number(c.time) +
          's ' +
          c.layers.length +
          ' layers' +
          (c.trigger ? ' · Stack ' + triggerLabel(c.trigger) : '') +
          (c.arc ? ' · ' + arcInfo(c) : ''),
      )
    )
      break;
  }
  first.layers.forEach((layer, i) => {
    if (i !== pos.layer) push(layerInfo(layer, i));
  });
  return rows.join('\n') + previous;
}

export async function suggestPlan(
  brief: string,
  show: Show,
  pos: PlanPosition,
  draft: string,
  signal: AbortSignal,
) {
  const request = paletteBrief(brief.trim(), show);
  if (!request || request.length > 1600) throw Error('Describe the changes in 1 to 1,600 characters.');
  signal.throwIfAborted();
  if (wantsWall(request) || (draft.trim() && planSteps(draft).every(line => /^wall\s/i.test(line)))) {
    checkSelection(show, pos);
    const current = draft.trim() ? buildPlan(show, pos, draft) : undefined;
    const priorShot = current?.steps.at(-1)?.line.match(/^wall\s+(\d+)\s/i);
    const steps = await suggestWall(current?.show ?? show, current?.position.cue ?? pos.cue, request, signal,
      priorShot ? Number(priorShot[1]) - 1 : undefined);
    return planSteps([draft, steps].join('\n')).join('\n');
  }
  if (
    isPositionRequest(request) ||
    (/^set \S+ (?:hang|link|member|detach)\b/im.test(draft) &&
      /^(?:move|slide|shift|nudge|raise|lift|lower|position|rotate|widen|tilt) (?:it|that|fixture \d+)\b/i.test(
        request,
      ))
  ) {
    const current = draft.trim() ? buildPlan(show, pos, draft).show : show;
    const steps = await suggestSet(current, setFocus(current, draft), request, signal);
    signal.throwIfAborted();
    return planSteps([draft, ...steps].join('\n')).join('\n');
  }
  const context = planContext(show, pos, draft, request);
  return requestCommands(request, context, signal);
}

/** A panel revision is relative to the displayed draft. The model never
 * chooses another destination, another fixture, or a second operation. */
export async function suggestMark(
  brief: string,
  show: Show,
  target: number,
  scope: string,
  draft: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!brief.trim() || brief.length > 1600) throw Error('Describe the mark in 1 to 1,600 characters.');
  if (!/^[a-z0-9,-]+$/.test(scope) || scope.length > maxCommand - 24)
    throw Error('Choose a group or a shorter patch range for the assistant.');
  const prior = draft.trim();
  if (prior && (planSteps(prior).length !== 1 || /[\n\r]/.test(prior)))
    throw Error('Use one previous mark step.');
  checkSelection(show, { cue: target, layer: 0, fixture: -1 });
  const fixtures = markFixtures(show, scope);
  const cue = show.cues[target];
  const slots = assessMarks(show, target, fixtures, {
    mode: 'early',
    delay: 0,
    duration: 0,
    settle: 0,
    lanes: ['pan', 'tilt'],
  });
  const available = slots.filter((p) => p.status === 'ready').map((p) => p.margin);
  const chapter = section(cue);
  const rows = [
    'Mark v1',
    'Destination ' + (target + 1) + ' fixtures ' + scope,
    `Show ${show.bpm} BPM, ${show.duration} s, ${show.cues.length} cues, ${show.fixtures.length} fixtures, venue summary omitted.`,
    'Reveal at ' +
      number(cue.time) +
      ' s' +
      (Object.values<string>(sceneNames).includes(chapter) ? ' · ' + chapter : ''),
    available.length +
      ' of ' +
      fixtures.length +
      ' selected heads have a dark interval.' +
      (available.length
        ? ' Shortest interval ' + number(Math.min(...available)) + ' s including delay and settle.'
        : ''),
  ];
  // This panel needs only the selected marks. Keep unrelated cue names,
  // media, fixture metadata, operator notes and IDs out of the request.
  if (cue.marks) {
    const ids = new Set(fixtures.map((i) => show.fixtures[i].id));
    const marks = Object.fromEntries(Object.entries(cue.marks).filter(([id]) => ids.has(id)));
    const cues = show.cues.map((c, i) => ({ ...c, marks: i === target ? marks : undefined }));
    for (const { label, after } of markReview({ ...show, cues })
      .get(target)
      ?.slice(0, 12) ?? [])
      rows.push('Current cue ' + label + ' · ' + after);
  }
  const previous = prior ? '\nPrevious draft:\n' + prior : '';
  const context = rows.join('\n').slice(0, 6000 - previous.length) + previous;
  const line = await requestCommands(brief.trim(), context, signal);
  const prefix = 'cue ' + (target + 1) + ' mark ';
  if (line.includes('\n') || !line.startsWith(prefix + scope + ' '))
    throw Error('The model changed the selected mark target.');
  const suffix = line.slice(prefix.length);
  guardProgram(show, editMarks(show, [target], suffix));
  return suffix;
}

async function requestCommands(request: string, context: string, signal: AbortSignal) {
  const reply = await localRequest('direct', { task: 'plan', brief: request, context }, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(reply?.commands) ||
    !reply.commands.length ||
    !reply.commands.every((c: unknown) => typeof c === 'string' && c.trim().length > 0 && !/[\r\n]/.test(c))
  )
    throw Error('No plan returned. Check the selected model and the Studio launcher.');
  return planSteps(reply.commands.join('\n')).join('\n');
}
