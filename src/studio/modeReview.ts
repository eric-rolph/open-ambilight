import { agentLabel } from './agentInspect';
import { activeBlades } from './bladeCalibration';
import { accentLabels } from './cadAccents';
import { cadCandidate, cadReplacements } from './cadReplacements';
import { customChannels, wireRoles } from './controlPatch';
import { capabilities, equipment } from './equipment';
import { hasRates } from './fixtureRates';
import { catalogGobo, goboSlots, goboWheels, isWheel, wheelNames } from './goboSlots';
import type { Cue, Fixture, Show } from './model';
import { nativeMap } from './nativeFrame';
import { buildPatch, type PatchRow } from './patch';
import { factory } from './patchCommands';
import { applyPersonality, type Personality } from './personalities';
import { activePhotometry } from './photometry';
import { pixelInput, pixelKind, pixelLooks } from './pixelLook';
import { fixture } from './presets';
import { activeFit } from './prismPreview';
import { cook, modelKey, type Recipe } from './recipeDesk';
import { touringChart } from './touring';

/** Travel is the full motor span in degrees. Zoom is [narrow, wide] in degrees.
 * roles counts effective encoded bytes, including held and inactive channels. */
export type ModeSummary = {
  key: string | null;
  label: string;
  source: 'factory' | 'custom' | 'generic';
  legacy: boolean;
  cells: number;
  channels: number;
  controls: string[];
  color: string;
  pan: number | null;
  tilt: number | null;
  zoom: number[] | null;
  detents: Record<string, number>;
  roles: Record<string, number>;
  fine: string[];
};
export type ModeGroup = {
  source: ModeSummary;
  count: number;
  fixtures: number[];
  lost: string[];
  gained: string[];
  fineLost: string[];
  fineGained: string[];
  detentsLost: string[];
  detentsGained: string[];
};
export type ModeRow = {
  fixture: number;
  name: string;
  source: string;
  beforeMuted: boolean;
  muted: boolean;
  changed: boolean;
  before: string;
  after: string | null;
  neighbors: number[];
  omittedNeighbors: number;
  calibration: string[];
  issues: string[];
};
export type ModeReview = {
  status: 'ready' | 'blocked' | 'unchanged' | 'unavailable';
  reason: string;
  target: ModeSummary | null;
  selected: number;
  changed: number;
  muted: number;
  beforeChannels: number;
  afterChannels: number | null;
  universesBefore: number;
  universesAfter: number | null;
  conflicts: number;
  fineLost: string[];
  program: ReturnType<typeof programImpact>;
  groups: ModeGroup[];
  omittedGroups: number;
  rows: ModeRow[];
  omittedRows: number;
  warnings: string[];
};

const modes = new Map(factory.map((p) => [p.catalog!, p]));
const text = (s: string, limit = 72) => agentLabel(s.replace(/[\x00-\x1f\x7f]/g, ' '), limit);
const specimen = (p: Personality) => applyPersonality(fixture('moving_head', 'truss'), p);

function describe(f: Fixture): ModeSummary {
  const p = f.personality, info = equipment(f);
  const roles: Record<string, number> = {}, fine = new Set<string>();
  // Reuse the encoder's resolved wheel, framing and beam drives. Counting
  // roles in the raw chart misses drives mapped over older held bytes.
  if (p) {
    const row = buildPatch([{ ...f, dmxUniverse: 1, dmxChannel: 1 }]).rows[0];
    // validateRig permits some stale strip geometries that the encoder
    // rejects. Their declared roles are still useful in a blocked review.
    if (!row.custom || !row.spans.length) {
      for (const ch of p.channels) roles[ch.role] = (roles[ch.role] ?? 0) + 1;
    } else {
      for (const ch of customChannels(row)) {
        roles[ch.role] = (roles[ch.role] ?? 0) + 1;
        if (ch.part === 'fine' && ch.control) fine.add(ch.control);
        else if (ch.role.endsWith('Fine')) fine.add(ch.role.slice(0, -4));
      }
    }
  } else {
    for (const role of wireRoles[f.profile]) {
      roles[role] = f.ledCount;
      if (role.endsWith('Fine')) fine.add(role.slice(0, -4));
    }
  }
  const detents: Record<string, number> = {};
  for (const wheel of goboWheels) {
    const count = goboSlots(f, wheel).length;
    if (count) detents[wheel] = count;
  }
  const key = p?.catalog && modes.has(p.catalog) ? p.catalog : null;
  return {
    key,
    label: p ? text(p.manufacturer + ' ' + p.name + ' · ' + p.mode, 108)
      : 'Generic ' + ({ head: 'moving head', dimmer: 'dimmer', rgb: 'RGB', rgbw: 'RGBW' })[f.profile],
    source: key ? 'factory' : p ? 'custom' : 'generic',
    legacy: !!(p && key && touringChart(p) !== touringChart(modes.get(key)!)),
    cells: info.cells,
    channels: p?.channels.length ?? f.ledCount * wireRoles[f.profile].length,
    controls: [
      ...capabilities.filter((k) => info.controls[k]),
      ...Object.keys(accentLabels).filter((k) => roles[k]),
      ...(nativeMap(p) ? ['nativeBlades'] : []),
    ],
    color: info.color,
    pan: info.controls.pan ? p?.panRange ?? 360 : null,
    tilt: info.controls.tilt ? p?.tiltRange ?? 180 : null,
    zoom: info.range ? [...info.range] : null,
    roles, fine: [...fine], detents,
  };
}

export { describe as describeFixtureMode, compare as compareFixtureModes };

export function summaryOfMode(p: Personality): ModeSummary {
  return describe(specimen(p));
}

function missingSlots(from: Fixture, to: Fixture) {
  const p = from.personality, q = to.personality;
  const same = p && q && p.manufacturer === q.manufacturer && p.name === q.name;
  return goboWheels.flatMap((wheel) => {
    const other = same ? goboSlots(to, wheel) : [];
    const missing = goboSlots(from, wheel).filter((x) =>
      !other.some((y) => x.byte === y.byte && x.label === y.label));
    return missing.length ? [wheelNames[wheel] + ' · ' + missing.length] : [];
  });
}

function compare(f: Fixture, sample: Fixture | null, target: ModeSummary | null, source = describe(f)): ModeGroup {
  // A chart key can outlive revisions of its optics. Substitution skips
  // an identical key and therefore cannot upgrade such a saved map.
  if (source.key && target?.key === source.key) { sample = null; target = null; }
  const minus = (a: string[], b: string[]) => a.filter((k) => !b.includes(k));
  return {
    source, count: 0, fixtures: [],
    lost: target ? minus(source.controls, target.controls) : [],
    gained: target ? minus(target.controls, source.controls) : [],
    fineLost: target ? minus(source.fine, target.fine) : [],
    fineGained: target ? minus(target.fine, source.fine) : [],
    detentsLost: sample ? missingSlots(f, sample) : [],
    detentsGained: sample ? missingSlots(sample, f) : [],
  };
}

function calibration(f: Fixture, next?: Fixture) {
  const notes: string[] = [];
  if (hasRates(f)) notes.push('Motor timing');
  const state = (active: unknown, restored: unknown) =>
    active ? '' : restored ? ' · reactivated' : ' · inactive';
  if (f.bladeFit) notes.push('Blade travel' + state(activeBlades(f), next && activeBlades(next)));
  if (f.prismFit) notes.push('Prism fit' + state(activeFit(f), next && activeFit(next)));
  if (f.photometry) notes.push('Photometry' + state(activePhotometry(f), next && activePhotometry(next)));
  if (f.accessory) notes.push('Accessory · ' + text(f.accessory.name, 40));
  return notes;
}

function carriedSettings(f: Fixture, next: Fixture, number: number, settings: string[]) {
  const old = f.personality, home = old?.catalog && modes.get(old.catalog);
  if (!old || !home || !next.personality || settings.length >= 8) return;
  const options = touringChart(old)?.options;
  for (const ch of old.channels) {
    if (ch.value === undefined || !options?.[ch.name]) continue;
    const matches = (other: typeof ch) => ch.name === other.name && ch.role === other.role;
    if (home.channels.find(matches)?.value === ch.value ||
        next.personality.channels.find(matches)?.value !== ch.value) continue;
    settings.push('Fixture ' + number + ' · ' + ch.name + ' ' + ch.value + ' · ' + text(options[ch.name][ch.value]));
    if (settings.length >= 8) break;
  }
}

type WheelSpan = {
  fixture:number; playback?:number; wheel:string; first:number; last:number;
  value:string; after?:string; owner:string; protected:boolean;
};

// A release ends inheritance just like a new position. Walk backwards once so
// empty cues still count even when the layer is dark, masked or muted.
function wheelCoverage(show:Show, ids:Set<string>, proposal?:Show) {
  const numbers=new Map(show.fixtures.map((f,i)=>[f.id,i+1]));
  const spans:WheelSpan[]=[];
  let total=0, inherited=0, translated=0;
  function stack(cues:Cue[], next:Cue[]|undefined, playback?:number) {
    const end=new Map<string,number>();
    for (let i=cues.length-1;i>=0;i--) {
      for (const [id,values] of Object.entries(cues[i].tracking??{})) {
        if (!ids.has(id)) continue;
        for (const wheel of goboWheels) {
          const move=values[wheel];
          if (!move) continue;
          const fixture=numbers.get(id)!, lane=fixture+'/'+wheel;
          const last=end.get(lane)??cues.length;
          end.set(lane,i);
          if (move.value===null) continue;
          const after=next?.[i].tracking?.[id]?.[wheel]?.value;
          total++;
          inherited+=last-i-1;
          if (after && after!==move.value) translated++;
          const span={fixture,playback,wheel,first:i+1,last,owner:move.owner,protected:!!move.protected,
            value:catalogGobo(wheel,move.value)?.value??'[unknown]',after:catalogGobo(wheel,after)?.value};
          if (spans.length<12 || (span.protected && !spans.at(-1)!.protected)) {
            spans.push(span);
            spans.sort((a,b)=>Number(b.protected)-Number(a.protected)||(a.playback??0)-(b.playback??0)||
              a.first-b.first||a.fixture-b.fixture);
            if (spans.length>12) spans.pop();
          }
        }
      }
    }
  }
  stack(show.cues,proposal?.cues);
  show.executors?.forEach((x,i)=>{
    if (x.trackingPriority!==undefined) stack(x.steps,proposal?.executors?.[i].steps,x.slot);
  });
  return {total,inherited,translated,spans};
}

/** Stored references, even on muted fixtures. Count a linked stack's steps
 * once but include all playbacks and recorded events that recall it. */
function programImpact(show: Show, fixtures: Fixture[], sample: Fixture | null, proposal?: Show) {
  const ids = new Set(fixtures.map((f) => f.id));
  const roles = new Set(fixtures.map((f) => f.group));
  const banks = new Set<string>();
  for (const f of fixtures) {
    const bank = pixelInput(f);
    if (bank) { banks.add(bank); banks.add(pixelKind(bank)); }
  }
  const models = new Set(fixtures.map(modelKey));
  if (sample) models.add(modelKey(sample));
  const groups = new Set(show.desk?.groups.filter((g) => g.points.some((p) => ids.has(p.id))).map((g) => g.n));
  const presets = new Set(show.desk?.presets.filter((p) =>
    p.members?.some((m) => ids.has(m.id)) || p.models?.some((m) => models.has(m))).map((p) => p.n));
  // Group membership alone is insufficient. Each recipe can narrow its
  // group by model, direct selection, world, cell and interleave.
  const current = new Map(show.fixtures.map((f) => [f.id, f]));
  const projected = sample && new Map(current);
  if (projected && sample) for (const f of fixtures)
    if (f.personality?.catalog !== sample.personality?.catalog)
      projected.set(f.id, { ...sample, id: f.id, group: f.group });
  function includesMember(r: Recipe) {
    if (!groups.has(r.group) || !show.desk) return false;
    const matches = (patch: Map<string, Fixture>) =>
      cook(show.desk!, r, patch).members.some((m) => ids.has(m.id));
    if (matches(current)) return true;
    // A mode can also introduce a member. The complete replacement already
    // rejects invalid recipes; a failed projected cook has no new members.
    try { return !!projected && matches(projected); }
    catch { return false; }
  }
  const impact = {
    cues: 0, playbacks: 0, steps: 0, takeEvents: 0, moves: 0, protected: 0, recipes: 0,
    wheels: 0, asserts: 0, parts: 0, timings: 0, marks: 0, focus: 0, layers: 0, pixels: 0, presets: 0, groups: groups.size,
    coverage: wheelCoverage(show,ids,proposal), examples: [] as string[], settings: [] as string[],
  };
  function count(cue: Cue, where: string, trackingOnly = false) {
    let moves = 0, locks = 0, wheels = 0;
    for (const [id, values] of Object.entries(cue.tracking ?? {})) {
      if (!ids.has(id)) continue;
      for (const [key, move] of Object.entries(values)) {
        moves++;
        if (move?.protected) locks++;
        if (isWheel(key)) wheels++;
      }
    }
    const mentions = (row: object | undefined) => Object.keys(row ?? {}).filter((id) => ids.has(id)).length;
    const marks = mentions(cue.marks), focus = mentions(cue.focus);
    const partRefs = cue.transition?.parts?.filter((p) => p.fixtures.some((id) => ids.has(id))) ?? [];
    const timings = mentions(cue.transition?.individual);
    const a = cue.assert;
    const asserted = a === 'all' || !!(mentions(a?.fixtures) || partRefs.some((p) => a?.parts?.includes(p.number)));
    const layers = trackingOnly ? 0 : cue.layers.filter((l) =>
      l.mask ? l.mask.some((id) => ids.has(id)) : l.target === 'all' || roles.has(l.target)).length;
    const pixels = pixelLooks(cue).filter((p) => banks.has(p.target)).length;
    const recipes = (cue.recipes ?? []).filter(includesMember);
    recipes.forEach((r) => presets.add(r.preset));
    if (!moves && !marks && !focus && !layers && !pixels && !recipes.length && !partRefs.length &&
        !timings && !asserted) return false;
    impact.asserts += Number(asserted);
    impact.parts += partRefs.length;
    impact.timings += timings;
    impact.moves += moves;
    impact.protected += locks;
    impact.wheels += wheels;
    impact.marks += marks;
    impact.focus += focus;
    impact.layers += layers;
    impact.pixels += pixels;
    impact.recipes += recipes.length;
    if (impact.examples.length < (where.startsWith('Cue ') ? 7 : 10)) {
      const parts = [where];
      const add = (n: number, noun: string) => {
        if (n) parts.push(n + ' ' + noun + (n === 1 ? '' : 's'));
      };
      add(moves, 'move');
      if (locks) parts.push(locks + ' protected');
      add(wheels, 'wheel move');
      if (recipes.length) parts.push('group ' + recipes[0].group + ', preset ' + recipes[0].preset);
      if (asserted) parts.push('Assert');
      add(partRefs.length, 'part');
      add(timings, 'individual timing');
      add(marks, 'mark');
      add(focus, 'focus point');
      add(pixels, 'pixel look');
      add(layers, 'layer');
      impact.examples.push(parts.join(' · '));
    }
    return true;
  }
  show.cues.forEach((cue, i) => {
    if (count(cue, 'Cue ' + (i + 1))) impact.cues++;
  });
  const linked = new Set<string>();
  for (const x of show.executors ?? []) {
    x.steps.forEach((cue, i) => {
      if (count(cue, 'Playback ' + x.slot + ' step ' + (i + 1), x.trackingPriority !== undefined)) {
        impact.steps++;
        linked.add(x.id);
      }
    });
  }
  for (const x of show.executors ?? [])
    if (x.sequenceSource && linked.has(x.sequenceSource)) linked.add(x.id);
  impact.presets = presets.size;
  impact.playbacks = linked.size;
  impact.takeEvents = (show.take ?? []).filter((e) =>
    e.target ? ids.has(e.target.fixture) : linked.has(e.executor)).length;
  return impact;
}

function span(row: PatchRow) {
  const format = (u: number, c: number) => u + '.' + String(c).padStart(3, '0');
  const start = format(row.fixture.dmxUniverse, row.fixture.dmxChannel);
  if (!row.spans.length) return start + ' · does not fit';
  return row.channels === 1 ? start : start + '–' + format(row.endUniverse, row.endChannel);
}

// Each proposal uses the existing starts. Inspect every intersecting span,
// including pixel strips continuing from earlier universes and muted units.
function neighborsOf(rows: PatchRow[]) {
  type Interval = { fixture: number; start: number; end: number };
  const byUniverse = new Map<number, Interval[]>();
  rows.forEach((r, i) => {
    const width = r.channels / (r.fixture.personality ? 1 : r.fixture.ledCount);
    for (const s of r.spans) {
      const bucket = byUniverse.get(s.universe) ?? [];
      bucket.push({ fixture: i + 1, start: s.channel, end: s.channel + s.count * width });
      byUniverse.set(s.universe, bucket);
    }
  });
  return (row: PatchRow, number: number) => {
    const hits = new Set<number>();
    const width = row.channels / (row.fixture.personality ? 1 : row.fixture.ledCount);
    for (const s of row.spans) {
      for (const other of byUniverse.get(s.universe) ?? []) {
        if (other.fixture !== number && other.start < s.channel + s.count * width && other.end > s.channel)
          hits.add(other.fixture);
      }
    }
    return [...hits];
  };
}

function bounded(report: ModeReview) {
  const encoder = new TextEncoder();
  while (encoder.encode(JSON.stringify(report)).length > 39_500) {
    if (report.rows.length > 4) {
      report.rows.pop();
      report.omittedRows++;
    } else if (report.groups.length > 1) {
      report.groups.pop();
      report.omittedGroups++;
    } else break;
  }
  return report;
}

/** Zero-based selection in, one-based operator numbers out. Patch totals
 * include every fixture, even if only one fixture changes mode. Channel
 * totals, programming and conflicts refer to the selection. On a blocked
 * proposal the projected addresses are hypothetical, never a partial edit. */
export function reviewMode(
  show: Show, indices: number[], key: string, onReady?: (muted: Show) => void,
): ModeReview {
  if (!Array.isArray(indices) || !indices.length || new Set(indices).size !== indices.length ||
      [...indices].some((i) => !Number.isInteger(i) || i < 0 || i >= show.fixtures.length))
    throw new RangeError('Select one or more distinct fixtures from the current patch.');
  const order = [...indices].sort((a, b) => a - b);
  const selected = order.map((i) => show.fixtures[i]);
  const p = modes.get(key);
  const sample = p ? specimen(p) : null;
  const target = sample && describe(sample);
  const changing = new Set(selected.filter((f) => p && f.personality?.catalog !== key).map((f) => f.id));
  let proposal: Show | undefined;
  let status: ModeReview['status'] = 'unavailable';
  let reason = 'Unknown factory mode. Select a listed factory key.';
  if (p) {
    // This is deliberately the same complete transaction as the command.
    // Patch math alone cannot detect failed wheel or recipe translations.
    try {
      proposal = cadReplacements(show, new Map([...changing].map((id) => [id, key])));
      status = changing.size ? 'ready' : 'unchanged';
      reason = changing.size ? 'Whole-show review passed. Changed fixtures start muted at their current addresses.'
        : 'All selected fixtures already use this mode.';
    } catch (e) {
      status = 'blocked';
      reason = e instanceof Error ? text(e.message, 300) : 'The replacement failed whole-show review.';
      if (reason === '[hidden]') reason = 'Review the flagged fixtures, patch and cue dependencies.';
    }
  }

  const before = buildPatch(show.fixtures);
  const after = sample && buildPatch(proposal?.fixtures ?? show.fixtures.map((f) => changing.has(f.id)
    ? { ...sample, id: f.id, dmxUniverse: f.dmxUniverse, dmxChannel: f.dmxChannel }
    : f));
  const neighbors = after && !after.valid ? neighborsOf(after.rows) : null;
  const program = programImpact(show, selected, sample, proposal);
  const groups = new Map<string, ModeGroup>();
  const rows: ModeRow[] = [];
  const warnings = new Set<string>();
  let conflicts = 0, beforeChannels = 0, afterChannels = 0;
  for (const i of order) {
    const f = show.fixtures[i], number = i + 1, changed = changing.has(f.id);
    const current = before.rows[i], proposed = after?.rows[i];
    beforeChannels += current.channels;
    afterChannels += proposed?.channels ?? 0;
    // Keep distinct custom maps separate even if their display names match.
    const groupKey = JSON.stringify([
      modelKey(f), f.personality?.catalog, f.kind, f.optic, f.pixelFeed,
      f.personality?.catalog && touringChart(f.personality)?.note,
      !f.personality?.catalog && f.personality && [f.personality.cells, f.personality.panRange,
        f.personality.tiltRange, f.personality.channels],
    ]);
    let group = groups.get(groupKey);
    if (!group) {
      group = compare(f, sample, target);
      groups.set(groupKey, group);
      const a = group.source;
      if (a.legacy && !changed) warnings.add('The saved chart is an earlier revision. Matching keys keep the saved map.');
      if (target && changed) {
        if (group.fineLost.length) warnings.add('Reduced resolution · ' + group.fineLost.join(', '));
        if (a.cells !== target.cells) warnings.add('Cell count changes from ' + a.cells + ' to ' + target.cells + '.');
        if (a.color !== target.color) warnings.add('Color system changes from ' + a.color + ' to ' + target.color + '.');
        for (const axis of ['pan', 'tilt'] as const)
          if (a[axis] !== null && target[axis] !== null && a[axis] > target[axis])
            warnings.add('Reduced ' + axis + ' travel · ' + a[axis] + '° to ' + target[axis] + '°.');
        if (a.zoom && target.zoom && (a.zoom[0] < target.zoom[0] || a.zoom[1] > target.zoom[1]))
          warnings.add('Current zoom range exceeds the proposed optics.');
      }
    }
    group.count++;
    if (group.fixtures.length < 12) group.fixtures.push(number);
    const issues: string[] = [];
    if (p && changed && !proposal) {
      try {
        cadCandidate(f, p);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Check this fixture in Patch.';
        issues.push(text(msg.startsWith(f.name + ' · ') ? msg.slice(f.name.length + 3) : msg, 180));
      }
    }
    if (proposed?.errors.length) {
      conflicts++;
      issues.push(...proposed.errors.slice(0, 2).map((s) => text(s, 120)));
    }
    const next = changed ? proposal?.fixtures[i] : undefined;
    if (next) carriedSettings(f, next, number, program.settings);
    const notes = calibration(f, next);
    if (notes.some((note) => note.endsWith(' · reactivated')))
      warnings.add('Review previously inactive measurements that become active on the replacement.');
    rows.push({
      fixture: number, name: text(f.name), source: group.source.label, changed,
      beforeMuted: !f.enabled, muted: changed || !f.enabled,
      before: span(current), after: proposed ? span(proposed) : null,
      neighbors: [], omittedNeighbors: 0,
      calibration: notes, issues,
    });
  }
  if (conflicts) warnings.add('Patch conflict. Check neighboring fixtures and the universe boundary. No addresses move.');
  if (status === 'blocked') warnings.add('Projected totals are for review only. No partial substitution is available.');
  if (changing.size) warnings.add('Confirm the physical mode and review output before unmuting changed fixtures.');
  const risk = (g: ModeGroup) => g.lost.length + g.detentsLost.length + g.fineLost.length +
    Number(g.source.key !== key) + Number(g.source.source === 'custom');
  const sorted = [...groups.values()].sort((a, b) => risk(b) - risk(a));
  rows.sort((a, b) => b.issues.length - a.issues.length || Number(b.changed) - Number(a.changed) ||
    b.calibration.length - a.calibration.length);
  // Only expand visible collision detail. Even a badly overlapping patch
  // should not require an all-pairs pass to report its first few issues.
  const visible = rows.slice(0, 24);
  if (after && neighbors) {
    for (const row of visible) {
      const proposed = after.rows[row.fixture - 1];
      if (!proposed.errors.length) continue;
      const list = neighbors(proposed, row.fixture);
      row.neighbors = list.slice(0, 12);
      row.omittedNeighbors = list.length - row.neighbors.length;
    }
  }
  const report = bounded({
    status, reason, target, selected: selected.length, changed: changing.size, muted: changing.size,
    beforeChannels, afterChannels: after ? afterChannels : null,
    universesBefore: before.universes.length,
    universesAfter: after && after.rows.every((r) => r.spans.length) ? after.universes.length : null,
    fineLost: [...new Set(sorted.flatMap(g=>g.fineLost))],
    conflicts, program, groups: sorted.slice(0, 8), omittedGroups: Math.max(0, sorted.length - 8),
    rows: visible, omittedRows: rows.length - visible.length, warnings: [...warnings].slice(-12),
  });
  // Keep the isolated, validated draft local to the caller. It is never
  // attached to the report sent over the worker or MCP boundary.
  if (status === 'ready' && proposal) onReady?.(proposal);
  return report;
}
