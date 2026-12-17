import { blends, effects, groups, moves, patterns, type Cue, type Fixture, type Layer, type Show } from './model';
import { lens, movementPriority } from './heads';
import { pathMover } from './focusPath';
import { isHousePath } from './aerial';
import { battenSign } from './fixtureAxis';
import { followsArcColor, visibleColors } from './arcColor';
import { arcPalettes } from './arcLook';
import { pixelInput, pixelKind, pixelOn, pixelTitle, pixelColors, patterns as pixelPatterns } from './pixelLook';
import { fieldKept, fieldSource } from './programFields';
import type { LibraryKind } from './library';
import { goboSlots, isWheel, wheelSelector } from './goboSlots';
import { isNative } from './nativeFrame';
import { instruction, trackingOrigin, type Attribute } from './tracking';
import { playbackOrigin } from './playbackTracking';
import { transferSteps } from './transferHistory';

type Stack = Pick<Show, 'cues' | 'library'>;

function covers(layer: Layer, f: Fixture) {
  return layer.enabled && (layer.mask ? layer.mask.includes(f.id) : layer.target === 'all' || layer.target === f.group);
}

function origin(item: Cue | Layer, field: string) {
  const who = fieldSource(item, field);
  const author = who ? who[0].toUpperCase() + who.slice(1) : 'Author unknown';
  return author + (fieldKept(item, field) ? ' · Kept' : item.program?.released?.includes(field) ? ' · Unlocked' : '');
}

function layerLabel(show: Stack, layer: Layer, key: LibraryKind, recolored = false) {
  const group = layer.links?.group && show.library?.find(p => p.id === layer.links!.group && p.kind === 'group');
  const target = layer.mask ? (group ? group.name + ' mask' : 'Mask') + ' · ' + layer.mask.length + ' selected'
    : layer.target === 'all' ? 'All fixtures' : groups[layer.target];
  const palette = layer.links?.[key];
  const linked = palette && show.library?.find(p => p.id === palette && p.kind === key);
  return [layer.name, target, linked && (recolored ? 'Replaces ' : 'Linked to ') + linked.name].filter(Boolean).join(' · ');
}

function lookSource(show: Stack, index: number, f: Fixture, attr: Attribute) {
  const cue = show.cues[index];
  const contributions: string[] = [];
  let title = 'Layer mix';
  const layers = cue.layers.filter(l => covers(l, f));
  if (isNative(attr)) {
    title = 'Motor home';
    contributions.push(attr === 'moduleturn' ? 'Centered module' : 'Open blade');
  } else if (isWheel(attr)) {
    title = 'Patched wheel';
    const mode = f.personality;
    const channel = mode?.channels[wheelSelector(mode, attr)];
    if (mode && channel) {
      const slot = goboSlots(f, attr).find(s => s.byte === channel.value);
      const label = slot?.label ?? (channel.value === undefined ? 'Default' : 'Patched value ' + channel.value);
      contributions.push([mode.mode, channel.name, label].join(' · '));
    } else contributions.push('Check fixture mode');
  } else if (attr === 'pan' || attr === 'tilt') {
    const axis = attr === 'tilt' && battenSign(f) ? 'pan' : attr;
    const saved = f.optic !== 'hybrid' && Object.hasOwn(cue.focus, f.id);
    title = saved ? 'Cue focus' : 'Fixture aim';
    contributions.push(title + ' · ' + +(saved ? cue.focus[f.id][axis] : f[axis]).toFixed(3) + '°' +
      (saved ? ' · ' + origin(cue, 'focus') : ''));
    if (axis !== attr) contributions.push('Mounted batten · tilt drives world pan');
    // Same priority and tie order as targetPose, traversing from the top.
    let best = 0, chosen: Layer | undefined;
    for (const l of layers) {
      if (!l.level || f.optic === 'hybrid') continue;
      const score = movementPriority(l, !l.focusPath?.active || pathMover(f));
      if (score > best) { best = score; chosen = l; }
    }
    if (chosen) {
      const house = isHousePath(chosen.movement);
      const path = chosen.focusPath?.active && pathMover(f) && !house;
      const point = chosen.point && !house;
      const field = path ? 'focusPath' : point ? 'point'
        : chosen.movement && chosen.movement !== 'auto' ? 'movement' : 'effect';
      const label = path ? 'Focus path' : point ? 'Focus point' : field === 'effect'
        ? 'Auto · ' + effects[chosen.effect] : moves[chosen.movement!];
      const note = house ? 'Preview only' : saved && (path || point) ? 'Cue focus takes priority' : '';
      contributions.push([layerLabel(show, chosen, point ? 'point' : 'move'), label,
        origin(chosen, field), note].filter(Boolean).join(' · '));
    }
  } else if (attr === 'iris' || attr === 'frost') {
    const layer = layers.find(l => l.level && (l[attr] !== undefined ||
      l.choreography?.keys.some(k => k[attr] !== undefined)));
    const keys = layer?.choreography?.keys.some(k => k[attr] !== undefined);
    const pct = (v: number) => +(v * 100).toFixed(2) + '%';
    title = layer ? 'Beam layer' : 'Fixture default';
    if (layer) {
      contributions.push([layerLabel(show, layer, 'beam'), keys ? 'Optical keyframes' : pct(layer[attr]!),
        origin(layer, keys ? 'choreography' : attr)].join(' · '));
    } else contributions.push(pct(f[attr] ?? (attr === 'iris' ? 1 : 0)));
  } else if (attr === 'zoom' || attr === 'gobo') {
    const layer = layers.find(l => l.level && (l[attr] !== undefined ||
      (attr === 'zoom' && l.choreography?.keys.some(k => k.zoom !== undefined))));
    title = layer ? 'Beam layer' : 'Fixture default';
    if (layer) {
      const keys = attr === 'zoom' && layer.choreography?.keys.some(k => k.zoom !== undefined);
      const value = keys ? 'Zoom keyframes' : attr === 'zoom' ? layer.zoom + '°' : patterns[layer.gobo!];
      contributions.push([layerLabel(show, layer, 'beam'), value, origin(layer, keys ? 'choreography' : attr)].join(' · '));
    } else contributions.push(attr === 'zoom' ? lens(f) + '°' : patterns[f.gobo ?? 'open']);
  } else {
    const color = attr === 'color' || attr.endsWith(':color');
    const input = pixelInput(f);
    const feed = input && (pixelOn(cue, input) ?? pixelOn(cue, pixelKind(input)));
    if (feed) {
      title = 'Pixel feed';
      contributions.push([pixelTitle(feed.target), pixelPatterns[feed.pattern],
        arcPalettes[feed.palette], feed.level + '%', origin(cue, feed === cue.pixels ? 'pixels' : 'pixelTracks')].join(' · '));
      if (color) contributions.push(pixelColors(cue, feed).join(' '));
    }
    for (const layer of layers) {
      if (feed && !layer.liveOverlay) continue;
      const arc = color && followsArcColor(cue, layer) && cue.arc;
      const path = arc ? 'Song arc · ' + arcPalettes[arc.palette] + ' · ' + origin(cue, 'arc.palette')
        : origin(layer, color ? 'colors' : 'level');
      contributions.push([layerLabel(show, layer, color ? 'color' : 'level', !!arc), effects[layer.effect], blends[layer.blend],
        color ? visibleColors(cue, layer).join(' ') : Math.round(layer.level * 100) + '%',
        color && layer.keepColor && 'Keep color',
        path, layer.choreography && 'Keyframes'].filter(Boolean).join(' · '));
    }
    if (!contributions.length) title = 'No matching layer';
  }
  return { title, contributions };
}

/** Explain the stored endpoint. A release can be the last instruction while
 * a different lane still supplies the value, especially on multi-cell heads. */
export function attributeSource(
  show: Stack,
  index: number,
  fixture: Fixture,
  attr: Attribute,
  playback = false,
  transferName?: (name: string) => string,
) {
  const { cues } = show;
  const id = fixture.id;
  const trace = trackingOrigin(cues, index, id, attr);
  const { source, fallback, parent, effective } = trace;
  // A release has its own history even when the value comes from a different lane.
  const transfers = [source, parent].flatMap(move => {
    if (!move?.transfers?.length) return [];
    return [{ index: move.index, attribute: move === parent ? fallback! : attr, steps: transferSteps(move, transferName) }];
  });
  const claim = playback ? playbackOrigin(cues, index, id, fallback ?? attr) : undefined;
  const start = Math.max(source?.index ?? 0, parent?.index ?? 0);
  let next: number | undefined;
  let nextLane: Attribute | undefined;
  for (let i = index + 1; i < cues.length; i++) {
    if (instruction(cues[i], id, attr)) nextLane = attr;
    else if (fallback && instruction(cues[i], id, fallback)) nextLane = fallback;
    if (nextLane) {
      next = i;
      break;
    }
  }
  const resolved = playback
    ? { title: effective ? 'Playback target' : 'Unclaimed', contributions: [] }
    : effective
      ? { title: parent ? 'Fixture tracking' : 'Tracked target', contributions: [] }
      : lookSource(show, index, fixture, attr);
  const notes: string[] = [];
  const cue = cues[index];
  if (playback) {
    notes.push('Live → Track shows competing claims, faders and priority.');
  } else if (!effective) {
    if (cue.arc && !isWheel(attr) && !isNative(attr) && attr !== 'gobo' && attr !== 'iris' && attr !== 'frost') {
      const key = attr === 'zoom' ? 'width' : attr === 'pan' || attr === 'tilt' ? 'motion' : 'level';
      notes.push(['Song arc ' + key + ' ' + cue.arc[key] + '%', origin(cue, 'arc.' + key),
        cue.arc.locked && 'Arc locked'].filter(Boolean).join(' · '));
    }
    if (cue.balance && (attr.endsWith('level') || attr.endsWith('color')))
      notes.push('Cue balance · ' + origin(cue, 'balance'));
  }
  if (!fixture.enabled) notes.push('Fixture disabled.');
  if (!playback) notes.push(effective
    ? 'Stored target before fades, masters and live overrides.'
    : 'Inputs for this cue. Motion, blending and live overrides can change the output.');
  return {
    ...trace, ...resolved, claim, start, next, nextLane, notes, transfers,
  };
}
