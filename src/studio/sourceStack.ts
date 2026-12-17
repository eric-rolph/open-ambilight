import { agentLabel } from './agentInspect';
import { isHousePath } from './aerial';
import { followsArcColor, visibleColors } from './arcColor';
import { arcLevel, arcPalettes, arcShapes } from './arcLook';
import { attributeSource } from './attributeSource';
import { inZone, balanceZones, type BalanceZone } from './balance';
import { beamControls, beamDefault } from './beamControl';
import { callNumber } from './callNumbers';
import { resolveChoreography } from './choreography';
import { battenSign } from './fixtureAxis';
import { focusPathAim, pathMover, sampleFocusPath } from './focusPath';
import { goboSlots, isWheel, wheelSelector, catalogGobo } from './goboSlots';
import { lens, movementPriority, pointAim } from './heads';
import type { LibraryKind } from './library';
import { blends, effects, groups, moves, patterns, type Cue, type Fixture, type Layer, type Show } from './model';
import { isNative } from './nativeFrame';
import { pixelInput, pixelKind, pixelOn, pixelTitle, pixelColors, patterns as pixelPatterns } from './pixelLook';
import { fieldSource } from './programFields';
import { cuePreserves, layerPreserves } from './programming';
import { recipeSamples, type Lane, type Value } from './recipeDesk';
import { SpeedMasters } from './speedMasters';
import { attributeLabel, validAttribute, preserveTrackingInterval, type Attribute, type Trace } from './tracking';

export type SourceAttribute = Attribute | 'iris' | 'frost' | 'focusDistance';
export type SourceStack = ReturnType<typeof sourceStack>;
type Row = { title: string; detail: string };
const round = (x: number) => +x.toFixed(4);
const pct = (x: number) => round(100 * x) + '%';
const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' · ');
const label = (text: string, limit?: number) => agentLabel(text.replace(/[\p{Cc}\p{Cf}<>]/gu, ' '), limit).trim().replace(/[\uD800-\uDBFF]…$/, '…');
function display(lane: Lane, value: Value) {
  if (isWheel(lane)) return catalogGobo(lane, value)?.label ?? 'Unknown slot';
  if (lane === 'gobo') return patterns[value as NonNullable<Fixture['gobo']>];
  if (typeof value === 'string') return value;
  return lane === 'pan' || lane === 'tilt' || lane === 'zoom' ? round(value) + '°' : pct(value);
}
function policy(item: Layer | Cue, key: string, keep: Set<string>) {
  return { field: key, author: fieldSource(item, key), kept: keep.has(key),
    released: item.program?.released?.includes(key) ?? false };
}
function byline(p: ReturnType<typeof policy>) {
  return join(p.author ? p.author[0].toUpperCase() + p.author.slice(1) : 'Author unknown',
    p.kept ? 'Kept' : p.released && 'Unlocked');
}

function stored(show: Show, index: number, fixture: Fixture, attr: SourceAttribute) {
  if (!validAttribute(attr)) return { tracking: undefined, transfers: [] };
  const { source, fallback, parent, effective, protected: locked, next, nextLane, transfers } =
    attributeSource(show, index, fixture, attr, false, label);
  function describe(t?: Trace) {
    if (!t) return;
    return {
      cue: t.index + 1, call: callNumber(show.cues[t.index], t.index), kind: t.kind, owner: t.owner,
      value: t.value, released: t.value === null, protected: !!t.protected,
      kept: preserveTrackingInterval(t, true), inherited: t.index !== index,
    };
  }
  return {
    transfers,
    tracking: {
      source: describe(source), fallback, parent: describe(parent), effective: describe(effective),
      protected: locked, next: next === undefined ? undefined : next + 1,
      nextCall: next === undefined ? undefined : callNumber(show.cues[next], next), nextLane,
    },
  };
}

function sampledRecipes(show: Show, cue: Cue, fixture: Fixture, lane: Lane, cell: number | undefined,
  age: number, clock: SpeedMasters, keep: Set<string>) {
  return recipeSamples(show, cue, fixture.id, lane, cell, age, clock).map((s) => {
    const { group, world, filter, part } = s.recipe;
    const { n, scope, name, master } = s.preset;
    const { from, to, mix } = s.step;
    return {
      line: s.line, cell: s.cell, group, world, filter, part, preset: n, name: label(name), scope,
      step: to + 1, from: from + 1, steps: s.steps.length, mix, ref: s.steps[to].ref,
      fromRef: s.steps[from].ref, fromValue: s.steps[from].value, toValue: s.steps[to].value,
      value: s.value, cycles: s.cycles, phase: s.phase, bpm: s.bpm, savedBpm: s.saved, master,
      timing: s.timing, ...policy(cue, 'recipes', keep),
    };
  });
}

function home(f: Fixture, lane: Lane) {
  if (isNative(lane)) return { title: 'Motor home', detail: lane === 'moduleturn' ? 'Centered module' : 'Open blade' };
  if (isWheel(lane)) {
    const mode = f.personality;
    const channel = mode?.channels[wheelSelector(mode, lane)];
    const slot = channel && goboSlots(f, lane).find(s => s.byte === channel.value);
    return { title: 'Patched wheel', detail: mode && channel ? join(label(mode.mode), label(channel.name),
      slot?.label ?? (channel.value === undefined ? 'Default' : 'Patched value ' + channel.value)) : 'Check fixture mode' };
  }
  if (lane === 'level' || lane === 'color') return { title: 'No matching layer', detail: 'No layer supplies this input.' };
  if (lane === 'pan' || lane === 'tilt') return { title: 'Fixture aim', detail: display(lane, f[lane]) };
  const mode = f.personality;
  const control = mode?.catalog && beamControls(mode).find(m => m.key === lane);
  const patched = control && mode!.channels[control.slot].value ? beamDefault(mode!, control) : undefined;
  const value = lane === 'zoom' ? lens(f) : f[lane] ?? patched ??
    (lane === 'iris' ? 1 : lane === 'gobo' ? 'open' : lane === 'focusDistance' && (!mode || mode.catalog) ? 0.5 : 0);
  return { title: 'Fixture default', detail: display(lane, value) };
}

function layerInputs(show: Show, index: number, fixture: Fixture, lane: Lane, age: number,
  feed: boolean, kept: Set<string>) {
  const cue = show.cues[index];
  const beat = age * show.bpm / 60;
  const light = lane === 'color' || lane === 'level';
  const motion = lane === 'pan' || lane === 'tilt';
  const pace = (cue.arc?.motion ?? 100) / 100;
  const candidates = cue.layers.map((layer, i) => ({ layer, number: i + 1 })).filter(({ layer: l }) =>
    l.enabled && (l.mask ? l.mask.includes(fixture.id) : l.target === 'all' || l.target === fixture.group));
  // Authored order is top first. targetPose iterates bottom first, replacing equal priorities.
  let best = 0;
  let chosen: Layer | undefined;
  if (motion && fixture.optic !== 'hybrid') {
    for (const { layer } of candidates) {
      const priority = layer.level && movementPriority(layer, !layer.focusPath?.active || pathMover(fixture));
      if (priority > best) { best = priority; chosen = layer; }
    }
  }
  const selected = candidates.filter(({ layer: l }) => {
    if (light) return !feed || l.liveOverlay;
    if (motion) return l === chosen;
    if (!l.level || fixture.optic === 'hybrid' || isNative(lane) || isWheel(lane)) return false;
    return l[lane] !== undefined || ((lane === 'zoom' || lane === 'iris' || lane === 'frost') &&
      l.choreography?.keys.some(k => k[lane] !== undefined));
  });
  const inputs = light ? selected : selected.slice(0, 1);
  const layers = inputs.slice(0, 24).map(({ layer: l, number }) => {
    const keep = layerPreserves(l);
    const arc = !!(lane === 'color' && cue.arc && followsArcColor(cue, l));
    const actualBeat = beat * (lane === 'level' || lane === 'iris' || lane === 'frost' ? 1 : pace);
    const score = l.choreography && resolveChoreography({ ...l, colors: visibleColors(cue, l) }, actualBeat);
    const at = score && score.progress * l.choreography!.beats;
    const keys = score && {
      ...policy(l, 'choreography', keep), beat: at!, key: l.choreography!.keys.findLastIndex(k => k.at <= at!) + 1,
      beats: l.choreography!.beats, loop: l.choreography!.loop, gain: score.level,
    };
    const base = score?.layer ?? l;
    const house = motion && isHousePath(l.movement);
    const path = motion && !house && l.focusPath?.active && pathMover(fixture);
    const point = motion && !house && l.point;
    const land = path && index > 0 && cue.transition?.landPosition && age < cue.fade &&
      cue.transition.parts?.some(p => p.lanes.includes('position') && p.fixtures.includes(fixture.id));
    const pathAge = land ? cue.fade : age;
    const target = path ? sampleFocusPath(l.focusPath!, pathAge) : point;
    const aim = path ? focusPathAim(fixture, show.venue, l.focusPath!, pathAge)
      : point ? pointAim(fixture, show.venue, point) : undefined;
    const anchor = target ? {
      x: target.x, y: target.y, depth: target.depth, pan: aim?.pan, tilt: aim?.tilt,
      reachable: !!aim, age: path ? pathAge : undefined, landing: !!land,
      mark: path ? l.focusPath!.keys.findLastIndex(k => k.time <= pathAge) + 1 : undefined,
    } : undefined;
    const field = motion ? (path ? 'focusPath' : point ? 'point' : l.movement && l.movement !== 'auto' ? 'movement' : 'effect')
      : lane === 'color' ? 'colors' : lane;
    const kind: LibraryKind = motion ? (point && !path ? 'point' : 'move') : light ? lane : 'beam';
    function linked(key: LibraryKind) {
      const id = l.links?.[key];
      const item = id && show.library?.find(p => p.id === id && p.kind === key);
      if (item) return { kind: key, name: label(item.name), number: show.library!.indexOf(item) + 1 };
    }
    const value = motion ? path ? 'Focus path' : point ? 'Focus point' :
      field === 'movement' ? moves[l.movement!] : 'Auto · ' + effects[l.effect]
      : lane === 'color' ? (score?.layer.colors ?? visibleColors(cue, l)).join(' ')
      : lane === 'level' ? pct(l.level) : display(lane, base[lane as 'zoom'|'iris'|'frost'|'gobo'|'focusDistance']!);
    return {
      number, name: label(l.name), target: l.mask ? l.mask.length + ' selected' :
        l.target === 'all' ? 'All fixtures' : groups[l.target], value,
      ...policy(l, field, keep), stackKept: kept.has('layers'), keys, arc, anchor,
      linked: linked(kind), group: linked('group'), keepColor: !!l.keepColor,
      blend: l.blend, effect: l.effect, signal: l.signal, amount: l.amount,
      overlay: !!l.liveOverlay, previewOnly: house,
      overriddenByFocus: !!((path || point) && Object.hasOwn(cue.focus, fixture.id)),
    };
  });
  return {
    layers, omittedLayers: inputs.length - layers.length,
    suppressedByFeed: feed ? candidates.length - selected.length : 0,
  };
}

/** Stored cue inputs, before fades, live arbitration and output limits. Only
 * copy display data from the validated show. Rows are plain text for the UI. */
export function sourceStack(show: Show, index: number, fixture: Fixture, attr: SourceAttribute,
  age: number, speedMasters = new SpeedMasters()) {
  const cue = show.cues[index];
  const keep = cuePreserves(cue);
  const cell = attr.startsWith('cell:') ? +attr.split(':')[1] : undefined;
  const lane = (cell ? attr.split(':')[2] : attr) as Lane;
  const light = lane === 'level' || lane === 'color';
  const motion = lane === 'pan' || lane === 'tilt';
  const { tracking, transfers } = stored(show, index, fixture, attr);
  const recipes = sampledRecipes(show, cue, fixture, lane, cell, age, speedMasters, keep);
  // RecipeRuntime overwrites the same tracked lane. applyTracking resolves a
  // cell after this merge, so its stored value can still beat a fixture recipe.
  const recipe = recipes.find(r => r.cell === cell) ??
    (cell && tracking?.source?.value == null ? recipes.find(r => !r.cell) : undefined);
  const value = recipe?.value ?? tracking?.effective?.value ?? undefined;
  const bank = light && pixelInput(fixture);
  const feed = bank && (pixelOn(cue, bank) ?? pixelOn(cue, pixelKind(bank)));
  // A surface suppresses the layers' pixel images, but its palette may still
  // borrow a bed's swatches. Resolve that link before detaching the colors.
  const swatches = feed ? pixelColors(cue, feed) : undefined;
  const borrowed = swatches && cue.layers.find(l => l.colors === swatches);
  const pixels = feed ? {
    ...policy(cue, feed === cue.pixels ? 'pixels' : 'pixelTracks', keep),
    target: feed.target, pattern: feed.pattern, level: feed.level, palette: feed.palette,
    speed: feed.speed, response: feed.response, detail: feed.detail, colors: [...swatches!],
    arc: feed.palette === 'source' && !!cue.arc && cue.arc.palette !== 'source',
    borrowed: borrowed ? {number: cue.layers.indexOf(borrowed) + 1, name: label(borrowed.name),
      ...policy(borrowed, 'colors', layerPreserves(borrowed))} : undefined,
  } : undefined;
  const beat = age * show.bpm / 60;
  const inputs = layerInputs(show, index, fixture, lane, age, !!feed, keep);
  const axis = lane === 'tilt' && battenSign(fixture) ? 'pan' : lane;
  const focus = motion && fixture.optic !== 'hybrid' && Object.hasOwn(cue.focus, fixture.id)
    ? { axis, value: cue.focus[fixture.id][axis as 'pan' | 'tilt'], ...policy(cue, 'focus', keep) } : undefined;
  const arc = cue.arc && (light || motion || lane === 'zoom') ? {
    locked: !!cue.arc.locked, level: cue.arc.level, shape: cue.arc.shape,
    gain: arcLevel(cue.arc, beat, ((show.cues[index + 1]?.time ?? show.duration) - cue.time) * show.bpm / 60),
    width: cue.arc.width, motion: cue.arc.motion, palette: cue.arc.palette,
    fields: (light ? ['level', 'shape', 'palette', 'width'] : [motion ? 'motion' : 'width'])
      .map(k => policy(cue, 'arc.' + k, keep)),
  } : undefined;
  const grades = light && cue.balance ? (Object.keys(cue.balance) as BalanceZone[]).flatMap(zone => {
    const g = cue.balance![zone];
    return g && inZone(fixture, zone) ? [{zone, gain: g.gain, hue: g.hue, saturation: g.saturation}] : [];
  }) : [];
  const balance = grades.length ? { ...policy(cue, 'balance', keep), grades } : undefined;
  const base = pixels ? 'Pixel feed' : focus ? 'Cue focus' : inputs.layers[0]?.anchor?.reachable === false ? 'Fixture aim' :
    inputs.layers.length ? (motion ? 'Movement layer' : light ? 'Layer mix' : 'Beam layer') : home(fixture, axis).title;
  const title = recipe ? (cell && !recipe.cell ? 'Fixture recipe' : 'Recipe') :
    tracking?.effective ? tracking.parent ? 'Fixture tracking' : 'Tracked target' : base;

  const rows: Row[] = [];
  let omittedRows = inputs.omittedLayers;
  let budget = 10 * 1024 - 2;
  const encoder = new TextEncoder();
  function row(title: string, detail: string) {
    const item = {title, detail};
    const bytes = encoder.encode(JSON.stringify(item)).length + 1;
    if (bytes > budget) { omittedRows++; return; }
    budget -= bytes;
    rows.push(item);
  }
  function recipeRow(r: typeof recipes[number]) {
    const scope = r.cell ? 'Cell ' + r.cell : cell ? 'Fixture' : 'Recipe';
    const step = r.steps === 1 ? 'One step' : 'Step ' + (r.mix < 1 ? r.from + ' → ' : '') +
      r.step + ' of ' + r.steps + (r.mix < 1 ? ' at ' + pct(r.mix) : '');
    row(scope + ' · Preset ' + r.preset, join(display(lane, r.value), r.name, step,
      r.ref !== undefined && 'Linked to preset ' + r.ref, 'Group ' + r.group, byline(r),
      r !== recipe && 'Overridden'));
    if (r.steps > 1 || r.timing) row('Recipe timing', join(r.steps > 1 && round(r.bpm) + ' BPM',
      !!r.master && 'Speed master ' + r.master, r.steps > 1 && round(r.phase) + '° phase',
      r.timing && (r.timing.source === 'part' ? 'Part ' + r.part : 'Spread') +
        ' · Delay ' + round(r.timing.delay) + ' s · Fade ' + round(r.timing.duration) + ' s · ' + r.timing.ease));
  }
  if (recipe) recipeRow(recipe);
  if (tracking) {
    for (const t of [tracking.source, tracking.parent]) {
      if (!t) continue;
      const scope = t === tracking.parent ? 'Fixture' : cell ? 'Cell ' + cell : 'Tracking';
      row(scope + ' · Cue ' + t.call, join(t.value === null ? 'Release' : display(lane, t.value),
        t.kind === 'move' ? !t.released && 'Move' : t.kind === 'restore' ? 'Restore' : 'Block',
        t.owner === 'operator' ? 'Operator' : 'Assistant', t.protected ? 'Protected' : t.kept && 'Kept',
        t.inherited && 'Tracked forward', !!recipe && !t.released && 'Overridden by recipe'));
    }
    if (tracking.fallback && !recipe?.cell) row('Cell ' + cell, 'Inherits fixture ' + tracking.fallback);
    if (tracking.nextLane) row('Next instruction', 'Cue ' + tracking.nextCall + ' · ' + attributeLabel(tracking.nextLane));
    // Only send bounded, redacted text to the assistant. Never copy raw fixture history.
    for (const group of transfers) {
      const title = 'Transfer · ' + attributeLabel(group.attribute) + ' · Cue ' +
        callNumber(show.cues[group.index], group.index);
      for (const step of group.steps) row(title, join(step.route, label(step.detail, 512)));
    }
  }
  for (const r of recipes) if (r !== recipe) recipeRow(r);
  if (value !== undefined) row('Underlying look', base);
  if (focus) row('Cue focus', join(display(axis, focus.value), byline(focus)));
  if (axis !== lane) row('Mounted batten', 'Tilt drives world pan');
  if (pixels) row(pixelTitle(pixels.target), join(pixelPatterns[pixels.pattern], arcPalettes[pixels.palette],
    pixels.level + '%', lane === 'color' && pixels.colors.join(' '), byline(pixels),
    inputs.suppressedByFeed > 0 && 'Replaces ' + inputs.suppressedByFeed +
      (inputs.suppressedByFeed === 1 ? ' layer' : ' layers')));
  if (pixels?.borrowed && lane === 'color') row('Pixel colors', join('Layer ' + pixels.borrowed.number,
    pixels.borrowed.name, byline(pixels.borrowed)));
  if (!focus && !pixels && (!inputs.layers.length || motion)) {
    const fallback = home(fixture, axis);
    row(fallback.title, fallback.detail);
  }
  if (arc) {
    const p = arc.fields.find(p => p.field === 'arc.' + (light ? 'level' : motion ? 'motion' : 'width'))!;
    row('Song arc', join(light ? arcShapes[arc.shape] + ' · Gain ' + pct(arc.gain)
        : motion ? 'Motion ' + arc.motion + '%' : 'Width ' + arc.width + '%',
      byline(p), arc.locked && 'Arc locked'));
    if (pixels?.arc || inputs.layers.some(l => l.arc)) row('Arc palette', join(arcPalettes[arc.palette],
      byline(arc.fields.find(p => p.field === 'arc.palette')!)));
  }
  if (balance) for (const g of balance.grades) row('Balance · ' + balanceZones[g.zone],
    join('Gain ' + pct(g.gain), 'Saturation ' + pct(g.saturation), 'Hue ' + g.hue + '°', byline(balance)));
  for (const l of inputs.layers) {
    const k = l.keys;
    row('Layer ' + l.number + ' · ' + l.name, join(l.value, l.group?.name ?? l.target,
      light && effects[l.effect], light && blends[l.blend],
      l.arc && 'Arc palette', lane === 'color' && l.keepColor && 'Keep color',
      l.linked && (l.arc ? 'Replaces ' : 'Linked to ') + l.linked.name, byline(l),
      l.stackKept && 'Stack kept', l.overlay && 'Live overlay', l.previewOnly && 'Preview only',
      l.overriddenByFocus ? 'Cue focus takes priority' : l.anchor && join(
        !!l.anchor.mark && 'Mark ' + l.anchor.mark, l.anchor.landing && 'Arrival phase',
        l.anchor.reachable ? 'Anchor at ' + round(l.anchor.pan!) + '° pan, ' + round(l.anchor.tilt!) + '° tilt'
          : 'Out of reach · Uses fixture aim'),
      k && 'Key ' + k.key + ' · Beat ' + round(k.beat) + ' of ' + k.beats +
        (lane === 'level' ? ' · Gain ' + pct(k.gain) : '') + ' · ' + byline(k)));
  }
  return {
    cue: index + 1, call: callNumber(cue, index), age, attr, cell, title, value, tracking, recipes,
    recipe, pixels, focus, arc, balance, ...inputs, rows, omittedRows,
  };
}
