import {
  groups,
  kinds,
  mergeRig,
  patterns,
  resolveMask,
  validateRig,
  type Cue,
  type Fixture,
  type Show,
  type Venue,
} from './model';
import { autoPatch, buildPatch, MAX_UNIVERSE } from './patch';
import { checkMeasuredMode } from './fixtureRates';
import { applyPersonality, type Personality } from './personalities';
import { fixture } from './presets';
import { editFrame, readFrameClause, type Revision } from './revision';
import { touringChart, touringModes } from './touring';
import { trimFixtureTiming } from './fixtureTimingRefs';
import { parseModeLine, enforceLimits, type ModeLimits } from './modeLimits';
import { reviewMode } from './modeReview';
import { cadReplacements } from './cadReplacements';
import { checkAccentPatch } from './cadAccents';
import { rowAttributes } from './tracking';

type Group = Fixture['group'];
type Change = { title: string; detail: string; fixtureIndex?: number; destructive?: boolean };
const modes = new Map(touringModes().map((p) => [p.catalog!, p]));
const lower = (value: string) => value.toLowerCase();
const asPercent = (value: string) => value.replace(/%$/, '') + '%';
const unit = (value: string, label: string, min: number, max: number, integer = false) => {
  const n = Number(value);
  if (
    !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isInteger(n))
  )
    throw Error(
      label + ' must be ' + (integer ? 'a whole number ' : '') + 'between ' + min + ' and ' + max + '.',
    );
  return n;
};
const percent = (value: string, min = 0) => unit(value.replace(/%$/, ''), 'Percentage', min, 100) / 100;
function args(values: string[], length: number, usage: string) {
  if (values.length !== length) throw Error('Expected ' + usage + '.');
}
function group(text: string): Group {
  const name = lower(text);
  if (!Object.hasOwn(groups, name))
    throw Error('Choose a group from ' + Object.keys(groups).join(', ') + '.');
  return name as Group;
}
function select(show: Show, selector: string) {
  const all = show.fixtures;
  const byId = new Map(all.map((f, i) => [f.id, i]));
  const indices = /^\d/.test(selector)
    ? resolveMask(selector, all).map((id) => byId.get(id)!)
    : all.flatMap((f, i) => (selector === 'all' || f.group === selector ? [i] : []));
  if (!indices.length)
    throw Error('No fixtures match ' + selector + '. Use fixture numbers, ranges, a group or all.');
  return indices;
}

// Stage candidate objects only. The plan can be discarded at any point without changing the source show.
function verify(show: Show, fixtures: Fixture[], venue = show.venue, cues = show.cues) {
  if (fixtures.some((f) => f.dmxUniverse > MAX_UNIVERSE))
    throw Error('The selection exceeds universe ' + MAX_UNIVERSE + '.');
  validateRig(fixtures, venue);
  const ids = new Set(fixtures.map((f) => f.id));
  for (const cue of cues)
    for (const layer of cue.layers)
      if (layer.mask?.some((id) => !ids.has(id)))
        throw Error('Missing fixtures in the mask for ' + layer.name + '.');
  if (fixtures.length) {
    const patch = buildPatch(fixtures);
    if (!patch.valid) throw Error(patch.errors[0]);
  }
}
function append(existing: Fixture[], added: Fixture[]) {
  if (!existing.length) return autoPatch(added);
  const patch = buildPatch(existing);
  if (!patch.valid) throw Error(patch.errors[0]);
  const last = patch.rows.reduce((end, r) => Math.max(end, (r.endUniverse - 1) * 512 + r.endChannel), 0);
  return autoPatch(added, 1 + Math.floor(last / 512), 1 + (last % 512));
}
const lerp = (a: number, b: number, i: number, count: number) =>
  count === 1 ? (a + b) / 2 : a + ((b - a) * i) / (count - 1);
const heights: Record<Group, number> = {
  truss: 0.12,
  wings: 0.4,
  center: 0.48,
  floor: 0.92,
  rim: 0.7,
  ambient: 0.26,
};
function add(show: Show, values: string[]): Change {
  if (values.length !== 3 && values.length !== 4) throw Error('Use add COUNT KIND GROUP [PIXELS].');
  const n = unit(values[0], 'Fixture count', 1, 8192, true);
  const key = lower(values[1]);
  const mode = modes.get(key);
  if (!mode && !Object.hasOwn(kinds, key))
    throw Error('Unknown fixture kind or factory profile ' + key + '.');
  const target = group(values[2]);
  const kind = mode ? 'spot' : (key as Fixture['kind']);
  const single = kind === 'spot' || kind === 'moving_head';
  if (values.length === 4 && single) throw Error('The fixture mode already sets its pixel count.');
  const pixels =
    mode?.cells ??
    (values.length === 4
      ? unit(values[3], 'Pixels', 1, 250000, true)
      : single
        ? 1
        : kind === 'matrix'
          ? 256
          : 24);
  const first = show.fixtures.length;
  if (first + n > 8192 || n * pixels + show.fixtures.reduce((total, f) => total + f.ledCount, 0) > 250000)
    throw Error('Keep the show within 8,192 fixtures and 250,000 pixels.');
  const label = mode?.name ?? kinds[kind];
  const columns = Math.min(24, n),
    rows = Math.ceil(n / columns);
  const list = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / columns),
      count = Math.min(columns, n - row * columns);
    const x = lerp(0.08, 0.92, i % columns, count);
    const y = rows === 1 ? heights[target] : lerp(0.12, 0.88, row, rows);
    const tower = target === 'wings' && n > 1 && n <= 24;
    const long = !single || !!(mode && touringChart(mode)?.stripOptic);
    const f = fixture(
      kind,
      target,
      tower ? (i % 2 ? 0.91 : 0.09) : x,
      tower ? lerp(0.18, 0.82, Math.floor(i / 2), Math.ceil(n / 2)) : y,
      target === 'rim' ? 0.88 : target === 'floor' ? 0.35 : 0.6,
      {
        name: label + ' ' + (first + i + 1),
        ledCount: pixels,
        width: Math.min(long ? 0.3 : 0.045, 0.78 / (tower ? 6 : count)),
        height: Math.max(0.001, Math.min(single ? 0.05 : 0.14, 0.7 / rows)),
        watts: 0,
        cable: 0,
      },
    );
    return mode ? applyPersonality(f, mode) : f;
  });
  const placed = append(show.fixtures, list);
  const fixtures = [...show.fixtures, ...placed];
  verify(show, fixtures);
  show.fixtures = fixtures;
  const f = placed[0];
  return {
    title: 'Add ' + n + ' × ' + label,
    detail:
      groups[target] +
      ' · ' +
      pixels +
      (pixels === 1 ? ' pixel each · starts U' : ' pixels each · starts U') +
      f.dmxUniverse +
      '.' +
      f.dmxChannel +
      (mode ? ' · ' + mode.mode + ' · muted' : ''),
    fixtureIndex: first,
  };
}

function remove(show: Show, indices: number[]): Change {
  const removed = new Set(indices.map((i) => show.fixtures[i].id));
  const fixtures = show.fixtures.filter((f) => !removed.has(f.id));
  const ids = new Set(fixtures.map((f) => f.id));
  let refs = 0;
  const cues = show.cues.map((cue) =>
    trimFixtureTiming(
      {
        ...cue,
        focus: Object.fromEntries(
          Object.entries(cue.focus).filter(([id]) => {
            if (!removed.has(id)) return true;
            refs++;
            return false;
          }),
        ),
        layers: cue.layers.map((layer) => {
          if (!layer.mask?.length) return layer;
          const mask = layer.mask.filter((id) => !removed.has(id));
          if (!mask.length)
            throw Error(
              'Removal would empty the fixture mask for ' +
                layer.name +
                ' in ' +
                cue.name +
                '. Retarget that layer first.',
            );
          refs += layer.mask.length - mask.length;
          return { ...layer, mask };
        }),
      },
      ids,
    ),
  );
  for (const cue of show.cues) {
    for (const id of Object.keys(cue.marks ?? {})) if (removed.has(id)) refs++;
    for (const id of Object.keys(cue.tracking ?? {})) if (removed.has(id)) refs++;
    for (const id of Object.keys(cue.transition?.individual ?? {})) if (removed.has(id)) refs++;
    for (const part of cue.transition?.parts ?? [])
      for (const id of part.fixtures) if (removed.has(id)) refs++;
  }
  verify(show, fixtures, show.venue, cues);
  // Stored playback masks must stay empty if all members disappear.
  // Keep the stricter timeline mask guard above for direct cue edits.
  if (show.executors || show.take || show.library || show.desk || !fixtures.length) {
    const trimmed = mergeRig(show, fixtures);
    show.scenic = trimmed.scenic;
    if (show.desk) show.desk = trimmed.desk;
    if (show.executors) show.executors = trimmed.executors;
    if (show.take) show.take = trimmed.take;
    if (show.library) show.library = trimmed.library;
  }
  show.fixtures = fixtures;
  show.cues = cues;
  return {
    title: 'Remove ' + indices.length + (indices.length === 1 ? ' fixture' : ' fixtures'),
    detail:
      'Keep remaining addresses' +
      (refs ? ' · remove ' + refs + ' cue reference' + (refs === 1 ? '' : 's') : ''),
  };
}

const opticalChannels = new Map([
  ['wheel', 'Color wheel'],
  ['gobo', 'Fixed gobo'],
  ['indexed-gobo', 'Indexed gobo'],
  ['gobo2', 'Rotating gobo 2'],
  ['prism', 'Prism'],
  ['linear-prism', 'Linear prism'],
  ['prism1', 'Prism 1'],
  ['prism2', 'Prism 2'],
  ['cto', 'CTO'],
  ['ctc', 'CTC'],
  ['iris', 'Iris'],
  ['frost', 'Frost'],
  ['frost1', 'Frost 1'],
  ['frost2', 'Frost 2'],
]);
function setOptic(f: Fixture, control: string, choice: string) {
  const p = f.personality;
  const options = p && touringChart(p)?.options?.[control];
  if (!p || !options || !choice)
    throw Error('Choose a supported ' + control + ' position on a factory profile.');
  // Match chart labels or numbered gobo positions only. A raw DMX byte is never an option.
  const value = control === 'CTO' && /^0%?$/.test(choice) ? 'off' : lower(choice).replace(/%$/, '');
  const entry = Object.entries(options).find(([, label]) => {
    const [slot, name] = lower(label).split(' · ');
    return (
      value === lower(label).replace(/%$/, '') ||
      (control === 'CTC' && value.replace(/\s*k?$/, '') === label.split(' ')[0]) ||
      value === name ||
      (control.endsWith('gobo') && value === slot.replace(/^gobo /, ''))
    );
  });
  if (!entry) throw Error('Choose ' + control + ' from ' + Object.values(options).join(', ') + '.');
  const copy = structuredClone(p);
  copy.channels.find((c) => c.name === control)!.value = Number(entry[0]);
  f.personality = copy;
  if (control === 'Iris') delete f.iris;
  if (control === 'Frost' || control === 'Frost 1') delete f.frost;
}

function overlay(original: Fixture[], indices: number[], edits: Fixture[]) {
  const fixtures = original.slice();
  indices.forEach((index, i) => (fixtures[index] = edits[i]));
  return fixtures;
}
function swap(show: Show, indices: number[], p: Personality): Change {
  const edits = indices.map((i) => applyPersonality(show.fixtures[i], p));
  let fixtures = overlay(show.fixtures, indices, edits);
  validateRig(fixtures, show.venue);
  let repacked = false;
  if (!buildPatch(fixtures).valid) {
    // A larger footprint may overlap another selected unit. Only repack the requested selection.
    const first = edits[0];
    const placed = autoPatch(edits, first.dmxUniverse, first.dmxChannel);
    fixtures = overlay(show.fixtures, indices, placed);
    repacked = true;
  }
  verify(show, fixtures);
  checkAccentPatch(show, new Map(fixtures.map(f => [f.id, f])));
  mergeRig(show, fixtures);
  show.fixtures = fixtures;
  return {
    title: 'Swap ' + indices.length + ' × ' + p.name,
    detail:
      p.mode + ' · reset profile settings to factory defaults · muted · ' + (repacked ? 'repatch selected fixtures only' : 'keep existing addresses'),
    fixtureIndex: indices[0],
    destructive: true,
  };
}

// The CAD review validates an isolated copy. Retain the working draft's cue,
// layer and playback references wherever no detent or route changed.
function translatedStack(stack: Cue[], reviewed: Cue[], choices: ReadonlyMap<string, string>) {
  let result = stack;
  stack.forEach((cue, i) => {
    if (!cue.tracking) return;
    let tracking = cue.tracking;
    for (const [id, row] of Object.entries(cue.tracking)) {
      if (!choices.has(id)) continue;
      const mapped = reviewed[i].tracking![id];
      for (const attr of rowAttributes(row)) {
        if (row[attr]?.value === mapped[attr]?.value && !row[attr]?.transfers) continue;
        if (tracking === cue.tracking) tracking = { ...tracking };
        if (tracking[id] === row) tracking[id] = { ...row };
        Object.assign(tracking[id], { [attr]: mapped[attr] });
      }
    }
    if (tracking === cue.tracking) return;
    if (result === stack) result = stack.slice();
    result[i] = { ...cue, tracking };
  });
  return result;
}

function substitute(show: Show, indices: number[], mode: Personality, limits: ModeLimits, substitutions?: Map<string, string>): Change {
  const key = mode.catalog!;
  const changed = indices.filter((i) => show.fixtures[i].personality?.catalog !== key);
  if (!changed.length) throw Error('The selected fixtures already use this mode.');
  const choices = new Map(changed.map((i) => [show.fixtures[i].id, key]));
  let reviewed: Show;
  if (limits.keepFine || limits.maxSlots!==undefined) {
    let accepted:Show|undefined;
    const report=reviewMode(show,indices,key,draft=>{accepted=draft;});
    enforceLimits(report,limits);
    if (!accepted || report.status!=='ready') throw Error(report.reason);
    reviewed=accepted;
  } else reviewed=cadReplacements(show,choices);
  const fixtures = overlay(show.fixtures, changed, changed.map((i) => reviewed.fixtures[i]));
  const cues = translatedStack(show.cues, reviewed.cues, choices);
  let executors = show.executors;
  if (executors) {
    for (const [i, x] of executors.entries()) {
      const steps = translatedStack(x.steps, reviewed.executors![i].steps, choices);
      if (steps === x.steps) continue;
      if (executors === show.executors) executors = executors.slice();
      executors[i] = { ...x, steps };
    }
  }
  show.fixtures = fixtures;
  show.cues = cues;
  if (executors) show.executors = executors;
  if (substitutions) for (const [id, catalog] of choices) substitutions.set(id, catalog);
  const kept = indices.length - changed.length;
  return {
    title: 'Substitute ' + changed.length + ' × ' + mode.name,
    detail: mode.mode + ' · replacements muted · keep existing addresses' +
      (limits.maxSlots?' · limit '+limits.maxSlots+' slots':'') + (limits.keepFine?' · keep fine controls':'') + (kept ? ' · ' + kept + ' unchanged' : ''),
    fixtureIndex: changed[0],
    destructive: true,
  };
}

const adjustments = {
  pan: [-180, 180],
  tilt: [-90, 90],
  zoom: [2, 60],
  rotation: [-180, 180],
  watts: [0, 100000],
  cable: [0, 100000],
} as const;

function edit(fixtures: Fixture[], action: string, values: string[], text: string) {
  const n = fixtures.length;
  if (action === 'frame' || action === 'framing' || action === 'blade') {
    const revision: Revision = {};
    for (const clause of (action + ' ' + lower(text)).split(/\s*,\s*(?:and\s+)?|\s+and\s+/)) {
      if (!readFrameClause(clause, revision)) throw Error('Use frame and blade controls only.');
    }
    for (const f of fixtures) {
      if (f.kind !== 'moving_head' && f.kind !== 'spot') throw Error(f.name + ' is not a beam fixture.');
      f.framing = editFrame(f.framing, revision.framing!);
    }
    return 'Framing · ' + action + ' ' + text;
  }
  if (
    action === 'aperture' ||
    action === 'diffusion' ||
    ((action === 'iris' || action === 'frost') && /^\d+(?:\.\d+)?%$/.test(text))
  ) {
    const field = action === 'iris' || action === 'aperture' ? 'iris' : 'frost';
    args(values, 1, action + ' PERCENT');
    const level = percent(values[0]);
    for (const f of fixtures) {
      if (f.kind !== 'moving_head' && f.kind !== 'spot') throw Error(f.name + ' is not a beam fixture.');
      f[field] = level;
    }
    return (field === 'iris' ? 'Iris diameter' : 'Frost') + ' · ' + asPercent(text);
  }
  const optic = opticalChannels.get(action);
  if (optic) {
    for (const f of fixtures) setOptic(f, optic, text);
    return 'Stationary ' + optic + ' · ' + text;
  }
  if (Object.hasOwn(adjustments, action)) {
    const field = action as keyof typeof adjustments;
    args(values, 1, action + ' VALUE');
    const [min, max] = adjustments[field];
    const value = unit(values[0], action, min, max);
    for (const f of fixtures) {
      if (['pan', 'tilt', 'zoom'].includes(field)) {
        const lens = f.kind === 'spot' || f.kind === 'moving_head' || !!f.optic;
        if (!lens || (f.personality && !f.personality.channels.some((c) => c.role === field)))
          throw Error(f.name + ' has no ' + field + ' control.');
      }
      f[field] = value;
    }
    return field + ' · ' + value + (field === 'watts' ? ' W' : field === 'cable' ? ' m' : '°');
  }
  switch (action) {
    case 'group': {
      args(values, 1, 'group GROUP');
      const g = group(values[0]);
      fixtures.forEach((f) => (f.group = g));
      return groups[g];
    }
    case 'size':
    case 'position': {
      const size = action === 'size';
      args(values, size ? 2 : 3, size ? 'size WIDTH HEIGHT' : 'position X Y DEPTH');
      const [a, b, c] = values.map((v) => percent(v, size ? 0.1 : 0));
      fixtures.forEach((f) => Object.assign(f, size ? { width: a, height: b } : { x: a, y: b, depth: c }));
      return action + ' · ' + values.map(asPercent).join(' × ');
    }
    case 'spread':
    case 'distribute': {
      args(
        values,
        action === 'spread' ? 2 : 3,
        action === 'spread' ? 'spread START END' : 'distribute AXIS START END',
      );
      const axis = action === 'spread' ? 'x' : lower(values.shift()!);
      if (axis !== 'x' && axis !== 'y' && axis !== 'depth') throw Error('Choose x, y or depth.');
      const [a, b] = values.map((v) => percent(v));
      fixtures.forEach((f, i) => (f[axis] = lerp(a, b, i, n)));
      return 'Distribute ' + axis + ' · ' + values.map(asPercent).join(' → ');
    }
    case 'grid': {
      if (values.length !== 1 && values.length !== 5)
        throw Error('Use grid COLUMNS [LEFT TOP RIGHT BOTTOM].');
      const columns = unit(values[0], 'Grid columns', 1, n, true),
        rows = Math.ceil(n / columns);
      const [left, top, right, bottom] =
        values.length === 5 ? values.slice(1).map((v) => percent(v)) : [0.1, 0.1, 0.9, 0.9];
      if (left >= right || top >= bottom) throw Error('Grid needs ascending horizontal and vertical bounds.');
      fixtures.forEach((f, i) => {
        f.x = lerp(left, right, i % columns, columns);
        f.y = lerp(top, bottom, Math.floor(i / columns), rows);
      });
      return 'Grid · ' + columns + ' × ' + rows;
    }
    case 'name':
    case 'circuit': {
      if (!text) throw Error('Enter a ' + action + ' label.');
      fixtures.forEach((f, i) => (f[action] = text + (action === 'name' && n > 1 ? ' ' + (i + 1) : '')));
      return action + ' · ' + text + (action === 'name' && n > 1 ? ' 1–' + n : '');
    }
    case 'focus': {
      args(values, 1, 'focus PERCENT');
      const distance = percent(values[0]);
      fixtures.forEach((f) => {
        if (
          f.personality
            ? !f.personality.channels.some((c) => c.role === 'focus')
            : f.kind !== 'moving_head' && f.kind !== 'spot'
        )
          throw Error(f.name + ' has no lens focus control.');
        f.focusDistance = distance;
      });
      return 'Lens focus · ' + asPercent(text);
    }
    case 'pattern': {
      const key = lower(text);
      if (!Object.hasOwn(patterns, key))
        throw Error('Choose a visual pattern from ' + Object.keys(patterns).join(', ') + '.');
      fixtures.forEach((f) => {
        if (f.kind !== 'spot' && f.kind !== 'moving_head' && !f.optic)
          throw Error(f.name + ' has no beam preview.');
        f.gobo = key as keyof typeof patterns;
      });
      return 'Preview pattern · ' + patterns[key as keyof typeof patterns];
    }
    case 'optic': {
      const value = lower(text);
      if (value !== 'none' && value !== 'hybrid' && value !== 'batten')
        throw Error('Choose batten, hybrid or none.');
      fixtures.forEach((f) => {
        if (f.kind !== 'strip' || f.personality) throw Error('Only generic strips accept a preview optic.');
        checkMeasuredMode(f, { ...f, optic: value === 'none' ? undefined : value });
        if (value === 'none') delete f.optic;
        else f.optic = value;
      });
      return 'Strip preview · ' + value;
    }
    default:
      throw Error('Unknown fixture action ' + action + '.');
  }
}

/** Applies exactly one command to a working show. Wiring and transport activation stay outside this grammar. */
const fixtureStep = /^fixtures\s+([\d,\s-]*\d|[a-z_]+)\s+([a-z0-9_-]+)(?:\s+(.+))?$/i;
export function resetsFixtureMode(line: string) {
  return fixtureStep.exec(line.trim())?.[2].toLowerCase() === 'swap';
}

export function applyRigCommand(show: Show, line: string, substitutions?: Map<string, string>): Change | undefined {
  const input = line.trim();
  const command = lower(input.split(/\s+/, 1)[0]);
  if (!['venue', 'add', 'fixtures'].includes(command) || /^add\s+(?:cues?|layers?)\b/i.test(input))
    return undefined;
  if (line.length > 4096 || /[\u0000-\u0008\u000a-\u001f\u007f\u2028\u2029;]/.test(line))
    throw Error('Use a single rig command of up to 4,096 characters.');
  const values = input.split(/\s+/).slice(1);
  if (command === 'venue') {
    if (values.length !== 3 && values.length !== 4)
      throw Error('Use venue WIDTH HEIGHT DEPTH [stage|rock|black].');
    const [width, height, depth] = values
      .slice(0, 3)
      .map((v) => unit(v, 'Venue dimension in metres', 1, 1000));
    const venue: Venue = { ...show.venue, width, height, depth };
    if (values.length === 4) {
      const backdrop = lower(values[3]);
      if (backdrop !== 'stage' && backdrop !== 'rock' && backdrop !== 'black')
        throw Error('Choose stage, rock or black.');
      venue.backdrop = backdrop;
    }
    verify(show, show.fixtures, venue);
    show.venue = venue;
    return {
      title: 'Resize venue',
      detail: [width, height, depth].join(' × ') + ' m' + (venue.backdrop ? ' · ' + venue.backdrop : ''),
    };
  }
  if (command === 'add') return add(show, values);
  const match = fixtureStep.exec(input);
  if (!match) throw Error('Use fixtures SELECTION ACTION, with a group or fixture numbers.');
  const [, selector, verb, text = ''] = match;
  const action = lower(verb),
    indices = select(show, lower(selector)),
    params = text ? text.split(/\s+/) : [];
  if (action === 'remove') {
    args(params, 0, 'remove with no extra arguments');
    return remove(show, indices);
  }
  if (action === 'substitute') {
    const choice=parseModeLine(input);
    if (!choice) throw Error('Use substitute KEY [slots N] [fine].');
    const mode = modes.get(choice.key);
    if (!mode) throw Error('Choose a factory profile ID for the substitution.');
    return substitute(show, indices, mode, choice, substitutions);
  }
  if (action === 'swap') {
    const mode = modes.get(lower(text));
    if (!mode) throw Error('Choose a factory profile ID for the swap.');
    return swap(show, indices, mode);
  }
  let edits = indices.map((i) => ({ ...show.fixtures[i] }));
  let detail: string;
  if (action === 'patch') {
    if (lower(text) === 'auto') {
      const selected = new Set(indices);
      edits = append(
        show.fixtures.filter((_, i) => !selected.has(i)),
        edits,
      );
    } else {
      args(params, 2, 'patch UNIVERSE CHANNEL or patch auto');
      const u = unit(params[0], 'Universe', 1, MAX_UNIVERSE, true);
      const c = unit(params[1], 'Channel', 1, 512, true);
      edits = autoPatch(edits, u, c);
      if (edits[0].dmxUniverse !== u || edits[0].dmxChannel !== c)
        throw Error('The first fixture or pixel does not fit at that start address.');
    }
    detail = 'Patch selected fixtures from U' + edits[0].dmxUniverse + '.' + edits[0].dmxChannel;
  } else detail = edit(edits, action, params, text);
  const fixtures = overlay(show.fixtures, indices, edits);
  verify(show, fixtures);
  // A preview optic can change which channels a strip exposes. Address,
  // position and value edits leave the fixture identity and capabilities intact.
  if (action === 'optic') mergeRig(show, fixtures);
  show.fixtures = fixtures;
  return {
    title: 'Edit ' + indices.length + ' fixture' + (indices.length === 1 ? '' : 's') + ' · ' + selector,
    detail,
    fixtureIndex: indices[0],
  };
}
