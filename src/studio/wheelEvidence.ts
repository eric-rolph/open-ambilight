import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { AudioAnalysisFrame } from '../types';
import { customChannels } from './controlPatch';
import { ShowEngine } from './engine';
import {
  goboSlots, goboWheels, isWheel, previewWheels, projectedMasks, splitWheel, wheelMotion, wheelNames, wheelWord,
  type GoboMask, type GoboWheel,
} from './goboSlots';
import type { Aim } from './heads';
import { planMarks } from './marks';
import type { Fixture, Show } from './model';
import { recordingAnalysis, recordingHash, recordingLength } from './nightfallRecording';
import { buildPatch, encodeDmx, type PatchRow } from './patch';
import { cook, RecipeRuntime } from './recipeDesk';
import { renderScoreSample } from './scoreSample';
import { preserveTrackingInterval, trackedSource, trackingIssue } from './tracking';
import { cueDuration } from './transition';
import { isVl, vlNames } from './vlOptics';
import { readWheels } from './wheelReadback';

export type WheelSlot = {
  value: string;
  label: string;
  /** Selector at rest. On banked drives the spin selector differs. */
  byte: number;
  slot: string;
  macro: boolean;
  mask?: string;
  rotation?: number;
};

export type WheelMenu = {
  key: GoboWheel;
  name: string;
  /** One-based slot in this fixture mode. */
  selector: number;
  role: string;
  /** Number of motion bytes following the selector. */
  drive: 0 | 1 | 2;
  stepped: boolean;
  slots: WheelSlot[];
};

export type WheelOrigin = {
  cue: number;
  owner: 'operator' | 'assistant';
  kind: 'block' | 'move' | 'restore';
  protected: boolean;
  protectedOnRegeneration: boolean;
  inherited: boolean;
  /** A release is a real instruction, not a missing origin. */
  value: string | null;
};

export type WheelByte = {
  slot: number; role: string; universe: number; channel: number; value: number;
};

export type WheelRecipe = { cue: number; preset: number; group: number; part: number; value: string };

export type WheelReading = WheelMenu & {
  recipe?: WheelRecipe;
  origin?: WheelOrigin;
  patched?: string;
  /** Active recipe, then tracking instruction, then fixture patch default. */
  requested?: string;
  /** Main stack target after fade and mark evaluation, before encoding. */
  resolved?: string;
  /** Decoded from the actual in-memory selector and motion slots. */
  readback?: string;
  status: 'matched' | 'held' | 'different' | 'unknown' | 'disabled';
  reason: string;
  bytes: WheelByte[];
};

export type WheelSnapshot = {
  fixture: number; id: string; name: string; cue: number; enabled: boolean; catalog?: string;
  /** Whether any source RGB component is nonzero. No physical measurement. */
  lit: boolean;
  preview?: string;
  visibleMask?: string;
  previewOrigin?: WheelOrigin;
  previewRecipe?: WheelRecipe;
  /** Projection in matched mode, independent of the active rehearsal view. Angles in radians. */
  projectedMasks: readonly GoboMask[];
  matchedPreview: boolean;
  wheels: WheelReading[];
};

export type WheelChange = {
  key: GoboWheel | 'gobo';
  status: 'changed' | 'rerouted' | 'preview' | 'unchanged' | 'added' | 'removed' | 'incompatible';
  /** Only like-for-like channels at the same address are counted. */
  changedBytes: number;
  reason: string;
};

export type WheelComparison = {
  time: number;
  audio: 'neutral' | 'measured' | 'provided';
  before: WheelSnapshot | null;
  after: WheelSnapshot | null;
  changes: WheelChange[];
  scope: string;
};

function menuFor(row: PatchRow, channels: ReturnType<typeof customChannels>, previews = previewWheels(row.fixture)): WheelMenu[] {
  const custom = row.custom;
  if (!custom?.wheels) return [];
  const names = isVl(custom.mode.catalog) ? vlNames : wheelNames;
  const result: WheelMenu[] = [];
  for (const [index, { key, drive, banked }] of custom.wheels) {
    const channel = channels[index];
    const slots = goboSlots(row.fixture, key).map(({ value, label, byte }) => {
      const slot = value.slice(value.indexOf(':') + 1);
      const mask = key === 'prism1' || key === 'prism2' ? undefined : previews[key]?.slots.get(value);
      return { slot, value, label, byte, macro: slot.startsWith('macro'),
        ...(mask && { mask: mask.gobo, rotation: mask.rotation }) };
    });
    result.push({ key, name: names[key], selector: channel.slot, role: channel.role, drive, stepped: banked, slots });
  }
  return result;
}

/** Use the compiled mapping, including drive slots that older charts labelled off. */
export function wheelMenu(f: Fixture): WheelMenu[] {
  if (!f.personality?.catalog || f.kind !== 'moving_head') return [];
  const [row] = buildPatch([f]).rows;
  return row.custom?.wheels && row.spans.length ? menuFor(row, customChannels(row)) : [];
}

function originAt(show: Show, index: number, id: string, key: GoboWheel | 'gobo'): WheelOrigin | undefined {
  const source = trackedSource(show.cues, index, id, key);
  if (!source) return;
  return {
    cue: source.index + 1, inherited: source.index !== index, owner: source.owner, kind: source.kind,
    protected: !!source.protected, protectedOnRegeneration: preserveTrackingInterval(source, true),
    value: source.value as string | null,
  };
}

/** Recipe pools override tracked values only for eligible group members.
 * Use the same sampler as playback for phasing, stepping and scratch exclusions. */
function recipeSources(show: Show, index: number, age: number, engine: ShowEngine, ids: ReadonlySet<string>) {
  const cue = show.cues[index];
  const result = new Map<string, Map<GoboWheel | 'gobo', WheelRecipe>>();
  if (!show.desk || !cue.recipes) return result;
  const values = new RecipeRuntime().sample(show, cue, age, show.bpm, engine.speedMasters).tracking;
  if (!values) return result;
  const patch = new Map(show.fixtures.map(f => [f.id, f]));
  for (const line of cue.recipes) {
    const { p, members } = cook(show.desk, line, patch);
    const key = p.attr;
    if (key !== 'gobo' && !isWheel(key)) continue;
    for (const { id } of members) {
      if (!ids.has(id)) continue;
      const value = values.get(id)?.[key];
      if (typeof value !== 'string') continue;
      let row = result.get(id);
      if (!row) result.set(id, (row = new Map()));
      row.set(key, { cue: index + 1, group: line.group, preset: line.preset, part: line.part, value });
    }
  }
  return result;
}

// Match by encoded resolution: 8-bit spin speeds can share a byte. A zero
// index on non-banked drives and the unqualified position are identical.
function equivalent(w: WheelMenu, target: string, actual: string): boolean {
  if (target === actual) return true;
  if (w.stepped || !w.drive || splitWheel(target) !== splitWheel(actual)) return false;
  const a = wheelMotion(target), b = wheelMotion(actual);
  const left = a ? wheelWord(a) : 0, right = b ? wheelWord(b) : 0;
  return w.drive === 1 ? (left >> 8) === (right >> 8) : left === right;
}

/** Each side seeks, compiles its patch and encodes the full frame just once. */
function sample(show: Show, ids: ReadonlySet<string>, time: number, audio: AudioAnalysisFrame) {
  const ordinals = new Map<string, number>();
  show.fixtures.forEach(({ id }, i) => { if (ids.has(id)) ordinals.set(id, i); });
  const snapshots = new Map<string, WheelSnapshot>();
  if (!ordinals.size) return snapshots;
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0] ?? 'Check the patch.');
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const { frame, index, age } = renderScoreSample(engine, show, time, audio);
  const recipes = recipeSources(show, index, age, engine, ids);
  const marks = new Map<string, number>();
  for (const m of planMarks(show)) {
    if (m.status === 'ready' && m.mark.lanes.includes('gobo') && m.dark <= index && index < m.target)
      marks.set(m.id, m.target + 1);
  }
  const inFade = index > 0 && age < cueDuration(show.cues[index]);
  const wire = encodeDmx(patch, frame.rgb, false, engine.outputAim);
  for (const [id, ordinal] of ordinals) {
    snapshots.set(id, snapshot(show, ordinal, patch.rows[ordinal], time, index, inFade, frame, engine, wire,
      recipes.get(id), marks.get(id)));
  }
  return snapshots;
}

function snapshot(
  show: Show, ordinal: number, row: PatchRow, time: number, index: number, inFade: boolean,
  frame: ReturnType<ShowEngine['render']>, engine: ShowEngine, wire: Uint8Array,
  recipes?: Map<GoboWheel | 'gobo', WheelRecipe>, mark?: number,
): WheelSnapshot {
  const { fixture: f, id } = row;
  const pose = engine.outputAim.get(id);
  const lit = !!frame.rgb.get(id)?.some(Boolean);
  const previews = row.custom?.wheels && previewWheels(f);
  const snapshot: WheelSnapshot = {
    fixture: ordinal + 1, id, name: f.name, cue: index + 1, enabled: f.enabled, catalog: f.personality?.catalog,
    lit, preview: pose?.gobo, visibleMask: frame.aim.get(id)?.gobo, previewOrigin: originAt(show, index, id, 'gobo'),
    previewRecipe: recipes?.get('gobo'), matchedPreview: !!(show.equipmentPreview || show.outputAimPreview),
    projectedMasks: previews ? projectedMasks(previews, pose ?? {}, time) : [],
    wheels: [],
  };
  const custom = row.custom;
  if (!custom?.wheels || !custom.mode.catalog) return snapshot;
  const channels = customChannels(row);
  const base = row.spans[0].offset;

  for (const menu of menuFor(row, channels, previews)) {
    const { key, selector, drive, slots } = menu;
    const start = selector - 1;
    const origin = originAt(show, index, id, key);
    const defaultByte = custom.mode.channels[start].value ?? 0;
    const patched = slots.find(s => s.byte === defaultByte)?.value;
    const recipe = recipes?.get(key);
    const requested = recipe?.value ?? origin?.value ?? patched;
    const resolved = pose?.[key] ?? patched;
    const decoded: Aim = { pan: 0, tilt: 0 };
    // Decode a single wheel so a warning on a different drive cannot mask this one.
    const warning = readWheels(decoded, wire, base, custom.mode.catalog, new Map([[start, custom.wheels.get(start)!]]));
    const readback = decoded[key];
    const bytes = channels.slice(start, start + 1 + drive).map(({ slot, role, universe, channel }) =>
      ({ slot, role, universe, channel, value: wire[base + slot - 1] }));
    const report = (status: WheelReading['status'], reason: string) => snapshot.wheels.push({
      ...menu, origin, recipe, patched, requested, resolved, readback, bytes, status,
      reason: recipe ? 'Recipe preset ' + recipe.preset + ' is active. ' + reason : reason,
    });
    if (!f.enabled) {
      report('disabled', 'Fixture is muted. Its assigned bytes do not confirm the requested look.');
    } else if (warning || !requested || !resolved || !readback) {
      report('unknown', warning ?? 'The patch or encoded selector has no supported position.');
    } else if (trackingIssue(f, key, requested) || (requested !== resolved && trackingIssue(f, key, resolved))) {
      report('unknown', 'The requested position or motion is unavailable in this mode.');
    } else if (requested !== resolved) {
      const reason = !show.master || !show.levels[f.group] ? 'Master or group is at zero.'
        : mark ? 'A move in black is scheduled for cue ' + mark + '.'
        : inFade ? 'The incoming cue is still fading.' : 'Check cue timing and overrides.';
      report('different', 'The sampled pose differs from the requested target. ' + reason);
    } else if (!equivalent(menu, resolved, readback)) {
      report('different', !lit ? 'The fixture has no light at this sample. Check parking of spins and macros.'
        : 'The decoded selector or drive differs from the programmed target.');
    } else if (!recipe && origin?.value == null) {
      report('held', origin ? 'The release returns to the patch setting.' : 'The patch setting is in use.');
    } else {
      report('matched', resolved === readback ? 'The encoded position and motion match the requested target.'
        : 'The target and the decoded position share the same drive bytes.');
    }
  }
  return snapshot;
}

function changes(before: WheelSnapshot | null, after: WheelSnapshot | null): WheelChange[] {
  const result: WheelChange[] = [];
  if (before?.preview !== after?.preview || before?.previewOrigin?.value !== after?.previewOrigin?.value ||
      before?.previewRecipe?.value !== after?.previewRecipe?.value) {
    result.push({ key:'gobo', status:'preview', changedBytes:0,
      reason:'Generic patterns affect rehearsal only. They never select a fixture wheel.' });
  }
  for (const key of goboWheels) {
    const a = before?.wheels.find(w => w.key === key), b = after?.wheels.find(w => w.key === key);
    if (!a && !b) continue;
    const report = (status: WheelChange['status'], reason: string, changedBytes = 0) =>
      result.push({ key, status, reason, changedBytes });
    if (!a || !b) {
      if (!before || !after) report(b ? 'added' : 'removed', b ? 'New fixture and wheel.' : 'Fixture and wheel removed.');
      else report('incompatible', b ? 'Wheel available only in the new mode.' : 'Wheel unavailable in the new mode.');
    } else if (before?.catalog !== after?.catalog || a.selector !== b.selector || a.drive !== b.drive ||
               a.bytes.some((v,i) => v.role !== b.bytes[i].role)) {
      report('incompatible', 'The fixture modes or wheel assignments differ. Review the position in each mode.');
    } else if (a.bytes.some((v,i) => v.universe !== b.bytes[i].universe || v.channel !== b.bytes[i].channel)) {
      report('rerouted', 'The wheel addresses changed. Check the new patch.');
    } else {
      const count = a.bytes.filter((v,i) => v.value !== b.bytes[i].value).length;
      if (count) report('changed', count + (count === 1 ? ' wheel byte changed.' : ' wheel bytes changed.'), count);
      else report('unchanged', a.requested !== b.requested
        ? 'The request changed but the encoded wheel bytes are identical at this instant.'
        : 'The encoded wheel bytes are identical at this instant.');
    }
  }
  return result;
}

/** Rehearse selected fixtures at the same instant on two independent timelines. */
export function compareWheelRange(before: Show, after: Show, fixtureIds: readonly string[], time: number,
  audio?: AudioAnalysisFrame): WheelComparison[] {
  const ids = new Set(fixtureIds);
  if (!ids.size || ids.size > 256 || ids.size !== fixtureIds.length)
    throw RangeError('Choose 1 to 256 distinct fixtures.');
  if (!Number.isFinite(time) || time < 0 || time >= Math.min(before.duration, after.duration))
    throw RangeError('Choose a time inside both scores.');
  const measured = [before, after].every(s => s.beatSha256 === recordingHash && s.duration === recordingLength);
  const input = audio ?? (measured ? recordingAnalysis(time, 1) : EMPTY_AUDIO_ANALYSIS);
  const left = sample(before, ids, time, input);
  const right = after === before ? left : sample(after, ids, time, input);
  return fixtureIds.map(id => {
    const a = left.get(id) ?? null, b = right.get(id) ?? null;
    if (!a && !b) throw RangeError('Choose a fixture in at least one show.');
    return {
      time, audio: audio ? 'provided' : measured ? 'measured' : 'neutral',
      before: a, after: b, changes: changes(a,b),
      scope: 'Offline score seek. Readback decodes simulated DMX bytes. No live equipment, executors or motor history. ' +
        'Masks and angles are approximations. Changed byte counts include only equivalent slots at the same address.',
    };
  });
}

export function compareWheels(before: Show, after: Show, fixtureId: string, time: number,
  audio?: AudioAnalysisFrame): WheelComparison {
  return compareWheelRange(before, after, [fixtureId], time, audio)[0];
}
