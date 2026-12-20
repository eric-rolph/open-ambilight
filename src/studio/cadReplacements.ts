import { activeBlades } from './bladeCalibration';
import { cadAccentChanges } from './cadAccents';
import { callNumber } from './callNumbers';
import { capabilities, capabilityNames, equipment, inventory, layerUnits } from './equipment';
import { battenSign } from './fixtureAxis';
import { rateAxes } from './fixtureRates';
import { goboSlots, goboWheels, matchingDetent, wheelNames } from './goboSlots';
import { validateShow, type Cue, type Fixture, type Show } from './model';
import { nativeMap } from './nativeFrame';
import { buildPatch } from './patch';
import { factory } from './patchCommands';
import { applyPersonality, validatePersonality, type Personality } from './personalities';
import { activePhotometry } from './photometry';
import { activeFit } from './prismPreview';
import { cook, pointKey } from './recipeDesk';
import { attributeLabel, rowAttributes, trackingBounds, trackingIssue, instructionIssue, type Attribute, type Instruction } from './tracking';
import { touringChart } from './touring';
import { serializeTourShow } from './tourShow';
import { apertureTransferIssue, remapTransfer, withTransfer } from './transferHistory';

const modes = new Map(factory.map((p) => [p.catalog!, p]));
const sameProduct = (f: Fixture, p: Personality) =>
  f.personality?.manufacturer === p.manufacturer && f.personality.name === p.name;

/** Only transfer an edited home position if its role, documented meaning and
 * byte survive the change. Never copy a channel by its old patch offset. */
function carrySettings(f: Fixture, target: Personality) {
  const old = f.personality;
  if (!old) return;
  const home = modes.get(old.catalog!)!;
  const controls = touringChart(old)?.options;
  const replacements = touringChart(target)?.options;
  for (const ch of old.channels) {
    if (ch.value === undefined || !controls?.[ch.name]) continue;
    const matches = (c: typeof ch) => c.name === ch.name && c.role === ch.role;
    if (home.channels.find(matches)?.value === ch.value) continue;
    const next = target.channels.find(matches);
    if (
      !sameProduct(f, target) ||
      !next ||
      controls[ch.name][ch.value] !== replacements?.[ch.name]?.[ch.value]
    )
      throw Error(f.name + ' · Review the edited ' + ch.name + ' setting in Patch before replacing this mode.');
    next.value = ch.value;
  }
}

type MotorAxis = 'pan' | 'tilt';

/** Home and recorded focus are in world space. A rolled batten instead uses
 * its tilt motor to drive world pan. Check the unclipped request so a motor
 * stop cannot silently become the new focus point. */
export function cadPoseIssue(from: Fixture, to: Fixture, axis: MotorAxis, value: number): string | undefined {
  function motor(f: Fixture) {
    const sign = battenSign(f);
    if (sign && axis === 'tilt') return;
    const key = sign ? 'tilt' : axis;
    if (rateAxes(f)[key]) return key;
  }
  const key = motor(to);
  if (!key) return motor(from) ? attributeLabel(axis) + ' control would be lost.' : undefined;
  const [, limit] = trackingBounds(to, key);
  if (Math.abs(value) > limit)
    return attributeLabel(axis) + ' at ' + value + '° exceeds the ' + key + ' motor limit of ±' + limit + '°.';
}

function checkPose(from: Fixture, to: Fixture, pose: Pick<Fixture, MotorAxis>, where: string) {
  for (const axis of ['pan', 'tilt'] as const) {
    const issue = cadPoseIssue(from, to, axis, pose[axis]);
    if (issue) throw Error(where + ' · ' + from.name + ' · ' + issue + ' Review focus or keep this mode.');
  }
}

function replacement(f: Fixture, p: Personality, adaptive: boolean): Fixture {
  const fail = (reason: string) => Error(f.name + ' · ' + reason + ' Choose a compatible mode in Patch.');
  if (f.personality && !modes.has(f.personality.catalog!))
    throw fail('A custom channel map requires individual review.');
  // Only the replacement survives in the proposed patch. Verify the source
  // independently before trusting its catalog key, detents or home bytes.
  if (f.personality) {
    try {
      validatePersonality(f.personality);
    } catch (e) {
      throw fail(e instanceof Error ? e.message : 'Review the source channel map.');
    }
  }
  if (p.cells !== f.ledCount) throw fail('Keep the same number of cells.');
  const next = applyPersonality(f, p);
  if (next.kind !== f.kind || (f.optic && next.optic !== f.optic))
    throw fail('The fixture type or optical layout would change.');
  if (activeBlades(f) || activeFit(f) || activePhotometry(f))
    throw fail('Review the mode-specific calibration in Equipment first.');
  const a = equipment(f), b = equipment(next);
  if (adaptive) {
    for (const k of ['pan', 'tilt', 'color', 'pixels'] as const)
      if (a.controls[k] && !b.controls[k]) throw fail(capabilityNames[k] + ' control would be lost.');
  } else {
    for (const key of capabilities)
      if (a.controls[key] && !b.controls[key]) throw fail(capabilityNames[key] + ' control would be lost.');
    if (a.range && b.range && (a.range[0] < b.range[0] || a.range[1] > b.range[1]))
      throw fail('The replacement cannot cover the current zoom range.');
    if (nativeMap(f.personality) && !sameProduct(f, p))
      throw fail('Native blade travel requires the same product.');
    if (!sameProduct(f, p) && goboWheels.some((wheel) => goboSlots(f, wheel).length))
      throw fail('Wheel detents require the same product.');
  }
  if (a.color === 'RGBW' && b.color !== 'RGBW') throw fail('The white emitter would be lost.');
  checkPose(f, next, f, 'Home');
  carrySettings(f, next.personality!);
  return next;
}

function candidate(f: Fixture, p: Personality) {
  return replacement(f, p, false);
}

/** For inspecting a possible transfer only. Never a stand-alone patch approval. */
export function adaptationCandidate(f: Fixture, key: string): Fixture {
  const p = modes.get(key);
  if (!p || !f.personality?.catalog || f.personality.catalog === key || f.ledCount !== 1)
    throw Error('Choose a different factory mode on a single-cell fixture.');
  return { ...replacement(f, p, true), matchedPreview: true };
}

// Keep the exact operator-specific settings when comparing a proposed mode
// against the complete planning profile embedded in a returned drawing.
export { candidate as cadCandidate };

/** Local candidates must fit their current address. A drawing can also
 * readdress the unit, so its profile evidence may ignore that old start.
 * Submission always checks the complete revised patch and cue dependencies. */
export function cadAlternatives(f: Fixture, ignoreAddress = false): { key: string; label: string }[] {
  const options: { key: string; label: string; same: boolean }[] = [];
  for (const [key, p] of modes) {
    if (key === f.personality?.catalog || p.cells !== f.ledCount) continue;
    if (!ignoreAddress && f.dmxChannel + p.channels.length > 513) continue;
    try {
      candidate(f, p);
    } catch {
      continue;
    }
    const same = sameProduct(f, p);
    const reduced = same && f.personality!.channels.some((ch) =>
      (ch.role.endsWith('Fine') || ch.role === 'nativeTrim' || ch.name === 'Iris fine') &&
      !p.channels.some((other) => other.role === ch.role && other.name === ch.name),
    );
    const label = p.manufacturer + ' ' + p.name + ' · ' + p.mode +
      (reduced ? ' · Review reduced channel resolution' : '');
    options.push({ key, label, same });
  }
  return options
    .sort((a, b) => Number(b.same) - Number(a.same) || a.label.localeCompare(b.label, 'en', { numeric: true }))
    .map(({ key, label }) => ({ key, label }));
}

/** For diagnostics only. A blocked mode still needs a geometry and channel
 * map to explain losses. Never transfer measured motor data to this model. */
export function projectCadModes(show: Show, id: string, key: string, choices: ReadonlyMap<string, string>) {
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  for (const [unit, mode] of new Map(choices).set(id, key)) {
    const f = patch.get(unit), p = modes.get(mode);
    if (f && p && mode !== f.personality?.catalog)
      patch.set(unit, applyPersonality({ ...f, panRate: undefined, tiltRate: undefined, settleSeconds: undefined, zoomRate: undefined }, p));
  }
  return patch;
}

type Rig = Map<string, Fixture>;

function replace(after: Rig, id: string, key: string) {
  const f = after.get(id);
  if (!f) throw Error('Unknown fixture ID ' + id + '. Refresh the CAD revision.');
  const p = modes.get(key);
  if (!p) throw Error(f.name + ' · Unknown factory mode ' + key + '. Select a listed mode.');
  if (key !== f.personality?.catalog) after.set(id, candidate(f, p));
}

function checkPatch(after: Rig) {
  const patch = buildPatch(Array.from(after.values()));
  if (!patch.valid)
    throw Error(
      'CAD replacement patch conflict · ' + patch.errors[0] +
        ' Review the address in Patch or use a smaller mode.',
    );
  return patch;
}

type CookedMembers = ReturnType<typeof cook>['members'];
export function cadRecipeChanged(prior: CookedMembers, current: CookedMembers) {
  return prior.length !== current.length || prior.some((m, i) => {
    const next = current[i];
    return pointKey(m) !== pointKey(next) || m.delay !== next.delay || m.fade !== next.fade || m.phase !== next.phase;
  });
}

/** No writes, even to the source cue. A detached playback may still share
 * a cue or instruction with the main stack. Translate from the original
 * token once and defer the writes until all dependencies pass. */
function reviewProgram(show: Show, before: Rig, after: Rig) {
  const changes: { stack: Cue[]; index: number; cue: Cue }[] = [];
  const changed = Array.from(before.values()).filter((f) => f !== after.get(f.id));
  let receivers: ReturnType<typeof inventory> | undefined;
  function checkAccents(f: Fixture, item: Parameters<typeof cadAccentChanges>[2], where: string) {
    const issue = cadAccentChanges(f, after.get(f.id)!, item).find((row) => row.blocked);
    if (issue) throw Error([where, f.name, issue.detail, issue.blocked].join(' · '));
  }
  for (const f of changed) if (f.strobe) checkAccents(f, f, 'Fixture default');
  function checkAttribute(id: string, where: string, attr: Attribute, value?: unknown, move?: Instruction) {
    const to = after.get(id)!;
    if (to === before.get(id)) return;
    const issue = (move ? instructionIssue(to, attr, move) : trackingIssue(to, attr, value)) ??
      apertureTransferIssue(before.get(id)!.personality, to.personality, attr, value);
    if (issue) throw Error(where + ' · ' + to.name + ' · ' + attributeLabel(attr) + ' · ' + issue);
  }
  function review(stack: Cue[], index: number, where: string, playback?: number, trackingOnly = false) {
    const cue = stack[index];
    if (!trackingOnly) for (const layer of cue.layers) {
      if (!layer.strobe && layer.panSpin === undefined && layer.tiltSpin === undefined) continue;
      // Include dormant instructions, even when a replacement is muted for review.
      receivers ??= inventory(changed.map((f) => ({ ...f, enabled: true })));
      for (const { f } of layerUnits(receivers, layer)) checkAccents(f, layer, where + ' · ' + layer.name);
    }
    let tracking = cue.tracking;
    for (const [id, pose] of Object.entries(cue.focus)) {
      const from = before.get(id)!, to = after.get(id)!;
      if (from !== to) checkPose(from, to, pose, where + ' focus');
    }
    if (cue.assert && cue.assert !== 'all')
      for (const [id, attrs] of Object.entries(cue.assert.fixtures ?? {}))
        if (attrs !== 'all')
          for (const attr of attrs) checkAttribute(id, where + ' Assert', attr);
    for (const [id, row] of Object.entries(cue.tracking ?? {})) {
      const from = before.get(id)!, to = after.get(id)!;
      if (from === to) continue;
      const mapped = { ...row };
      for (const wheel of goboWheels) {
        const move = row[wheel];
        if (!move) continue;
        const value = matchingDetent(from, to, wheel, move.value);
        if (value === undefined)
          throw Error(where + ' · ' + from.name + ' · ' + wheelNames[wheel] +
            ' has no verified equivalent. Keep the source mode or review Cue tracking.');
        mapped[wheel] = { ...move, value };
      }
      for (const attr of rowAttributes(mapped)) {
        const original = row[attr]!, value = mapped[attr]!.value;
        checkAttribute(id, where, attr, value, mapped[attr]);
        const remap = remapTransfer(original, from, to, attr, cue, index, playback, value);
        if (remap) Object.assign(mapped, { [attr]: remap });
        if (original !== mapped[attr]) {
          if (tracking === cue.tracking) tracking = { ...tracking };
          tracking![id] = mapped;
        }
      }
    }
    // Losing just one member can silently redistribute timing, even when
    // both the old and the new recipe still validate.
    for (const recipe of cue.recipes ?? []) {
      const { members: prior, p, steps } = cook(show.desk!, recipe, before);
      const message = where + ' · Review group ' + recipe.group + ' and preset ' + recipe.preset +
        ' (' + p.attr + ') before changing which fixtures receive this recipe.';
      let current: typeof prior;
      try {
        current = cook(show.desk!, recipe, after).members;
      } catch {
        throw Error(message);
      }
      if (cadRecipeChanged(prior, current)) throw Error(message);
      if (p.attr === 'iris' || p.attr === 'frost')
        for (const m of prior) for (const step of steps)
          checkAttribute(m.id, where, p.attr, step.value);
    }
    if (tracking !== cue.tracking) changes.push({ stack, index, cue: { ...cue, tracking } });
  }
  show.cues.forEach((cue, i) => review(show.cues, i, 'Cue ' + callNumber(cue, i)));
  for (const x of show.executors ?? [])
    x.steps.forEach((_, i) => review(x.steps, i, 'Playback ' + x.slot + ' step ' + (i + 1), x.slot, x.trackingPriority !== undefined));
  show.take?.forEach(({ target, action }, i) => {
    if (target && target.attr !== 'all')
      checkAttribute(target.fixture, 'Take event ' + (i + 1) + ' ' + action, target.attr);
  });
  return changes;
}

/** The MVR stage may share every cue with the live show. Copy only changed
 * rows. A simultaneous mode change will record both edits in reviewProgram. */
export function readdressTransfers(source: Show, next: Show, required: ReadonlyMap<string, string>) {
  const before = new Map(source.fixtures.map(f => [f.id, f]));
  const moved = new Map<string, Fixture>();
  for (const f of next.fixtures) {
    const from = before.get(f.id);
    if (from?.personality?.catalog && !required.has(f.id) &&
        (f.dmxUniverse !== from.dmxUniverse || f.dmxChannel !== from.dmxChannel)) moved.set(f.id, f);
  }
  if (!moved.size) return false;
  function update(stack: Cue[], slot?: number) {
    let result = stack;
    stack.forEach((cue, index) => {
      let tracking = cue.tracking;
      for (const [id, row] of Object.entries(cue.tracking ?? {})) {
        const to = moved.get(id);
        if (!to) continue;
        for (const attr of rowAttributes(row)) {
          const move = row[attr]!;
          if (move.transfers?.at(-1)?.to.id !== id) continue;
          const changed = withTransfer(move, before.get(id)!, to, attr, cue, index, slot, move.value);
          if (tracking === cue.tracking) tracking = { ...tracking };
          if (tracking![id] === row) tracking![id] = { ...row };
          Object.assign(tracking![id], { [attr]: changed });
        }
      }
      if (tracking === cue.tracking) return;
      if (result === stack) result = stack.slice();
      result[index] = { ...cue, tracking };
    });
    return result;
  }
  const cues = update(next.cues);
  let changed = next.cues !== cues;
  next.cues = cues;
  if (next.executors) {
    const executors = next.executors.map(x => {
      const steps = update(x.steps, x.slot);
      if (steps === x.steps) return x;
      changed = true;
      return { ...x, steps };
    });
    if (changed) next.executors = executors;
  }
  return changed;
}

/** Scoped to one open selector. Validate the staged patch lazily. Once a
 * mode fits, another factory mode with the same start and cell count can
 * use every slot up to the next occupied span without rebuilding all peers.
 * Programming is still checked for each individual mode. */
export function cadProgramReviewer(show: Show, id: string, choices: ReadonlyMap<string, string>) {
  const before = new Map(show.fixtures.map((f) => [f.id, f]));
  const staged = new Map(before);
  let ready = false, capacity = 0;
  return (key: string): string => {
    try {
      if (!ready) {
        if (before.size !== show.fixtures.length) throw Error('Duplicate fixture ID. Review the patch before replacing modes.');
        for (const [unit, mode] of choices) if (unit !== id) replace(staged, unit, mode);
        ready = true;
      }
      const after = new Map(staged);
      replace(after, id, key);
      const f = after.get(id)!;
      if (f.personality!.channels.length > capacity) {
        const patch = checkPatch(after);
        let end = 513;
        for (const row of patch.rows) {
          if (row.id === id) continue;
          for (const span of row.spans)
            if (span.universe === f.dmxUniverse && span.channel > f.dmxChannel)
              end = Math.min(end, span.channel);
        }
        capacity = end - f.dmxChannel;
      }
      reviewProgram(show, before, after);
      return '';
    } catch (e) {
      return e instanceof Error ? e.message : 'Review the mode and its programming in Patch.';
    }
  };
}

export function cadProgramPreflight(show: Show, id: string, key: string, choices: ReadonlyMap<string, string>) {
  return cadProgramReviewer(show, id, choices)(key);
}

/** Operate on an isolated proposal. Keep even muted units in the patch and
 * never repack another fixture to accommodate a larger footprint. */
export function cadReplacements(source: Show, choices: ReadonlyMap<string, string>): Show {
  const next = validateShow(structuredClone(source));
  const before = new Map(next.fixtures.map((f) => [f.id, f]));
  const after = new Map(before);
  for (const [id, key] of choices) replace(after, id, key);
  return finalizeCadPatch(next, before, after);
}

/** Validate the entire patch including all references after any cue moves. */
export function finalizeCadPatch(next: Show, before: Rig, after: Rig): Show {
  checkPatch(after);
  if (next.fixtures.every(f => after.get(f.id) === f)) return next;
  const changes = reviewProgram(next, before, after);
  next.fixtures = Array.from(after.values());
  for (const { stack, index, cue } of changes) stack[index] = cue;
  validateShow(next);
  serializeTourShow(next);
  return next;
}
