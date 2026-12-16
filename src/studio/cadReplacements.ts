import { activeBlades } from './bladeCalibration';
import { capabilities, capabilityNames, equipment } from './equipment';
import { goboSlots, goboWheels, matchingDetent, wheelNames } from './goboSlots';
import { validateShow, type Cue, type Fixture, type Show } from './model';
import { nativeMap } from './nativeFrame';
import { buildPatch } from './patch';
import { factory } from './patchCommands';
import { applyPersonality, type Personality } from './personalities';
import { activePhotometry } from './photometry';
import { activeFit } from './prismPreview';
import { cook, pointKey } from './recipeDesk';
import { touringChart } from './touring';
import { serializeTourShow } from './tourShow';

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

function candidate(f: Fixture, p: Personality): Fixture {
  const fail = (reason: string) => Error(f.name + ' · ' + reason + ' Choose a compatible mode in Patch.');
  if (f.personality && !modes.has(f.personality.catalog!))
    throw fail('A custom channel map requires individual review.');
  if (p.cells !== f.ledCount) throw fail('Keep the same number of cells.');
  const next = applyPersonality(f, p);
  if (next.kind !== f.kind || (f.optic && next.optic !== f.optic))
    throw fail('The fixture type or optical layout would change.');
  if (activeBlades(f) || activeFit(f) || activePhotometry(f))
    throw fail('Review the mode-specific calibration in Equipment first.');
  const a = equipment(f), b = equipment(next);
  for (const key of capabilities)
    if (a.controls[key] && !b.controls[key]) throw fail(capabilityNames[key] + ' control would be lost.');
  if (a.range && b.range && (a.range[0] < b.range[0] || a.range[1] > b.range[1]))
    throw fail('The replacement cannot cover the current zoom range.');
  if (nativeMap(f.personality) && !sameProduct(f, p))
    throw fail('Native blade travel requires the same product.');
  if (!sameProduct(f, p) && goboWheels.some((wheel) => goboSlots(f, wheel).length))
    throw fail('Wheel detents require the same product.');
  if (a.color === 'RGBW' && b.color !== 'RGBW') throw fail('The white emitter would be lost.');
  carrySettings(f, next.personality!);
  return next;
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

/** Operate on an isolated proposal. Keep even muted units in the patch and
 * never repack another fixture to accommodate a larger footprint. */
export function cadReplacements(source: Show, choices: ReadonlyMap<string, string>): Show {
  const next = validateShow(structuredClone(source));
  const before = new Map(next.fixtures.map((f) => [f.id, f]));
  const after = new Map(before);
  for (const [id, key] of choices) {
    const f = before.get(id);
    if (!f) throw Error('Unknown fixture ID ' + id + '. Refresh the CAD revision.');
    const p = modes.get(key);
    if (!p) throw Error(f.name + ' · Unknown factory mode ' + key + '. Select a listed mode.');
    if (key !== f.personality?.catalog) after.set(id, candidate(f, p));
  }
  next.fixtures = Array.from(after.values());
  const patch = buildPatch(next.fixtures);
  if (!patch.valid)
    throw Error(
      'CAD replacement patch conflict · ' + patch.errors[0] +
        ' Review the address in Patch or use a smaller mode.',
    );
  if (!choices.size) return next;

  function review(cue: Cue, where: string) {
    // Detached playbacks may still share identical instruction objects in
    // memory. Translate each from its source token exactly once.
    const tracking = { ...cue.tracking };
    for (const [id, row] of Object.entries(tracking)) {
      const from = before.get(id)!, to = after.get(id)!;
      if (from === to) continue;
      tracking[id] = { ...row };
      for (const wheel of goboWheels) {
        const move = row[wheel];
        if (!move) continue;
        const value = matchingDetent(from, to, wheel, move.value);
        if (value === undefined)
          throw Error(where + ' · ' + from.name + ' · ' + wheelNames[wheel] +
            ' has no verified equivalent. Keep the source mode or review Cue tracking.');
        tracking[id][wheel] = { ...move, value };
      }
    }
    if (cue.tracking) cue.tracking = tracking;
    // A recipe can still validate after silently losing one member, or gain
    // a new one and redistribute timing to the rest of its selection.
    for (const recipe of cue.recipes ?? []) {
      const prior = cook(next.desk!, recipe, before).members;
      const message = where + ' · Review group ' + recipe.group + ' and preset ' + recipe.preset +
        ' before changing which fixtures receive this recipe.';
      let current: typeof prior;
      try {
        current = cook(next.desk!, recipe, after).members;
      } catch {
        throw Error(message);
      }
      if (prior.length !== current.length || prior.some((m, i) => pointKey(m) !== pointKey(current[i])))
        throw Error(message);
    }
  }
  next.cues.forEach((cue, i) => review(cue, 'Cue ' + (i + 1)));
  for (const x of next.executors ?? [])
    x.steps.forEach((cue, i) => review(cue, 'Playback ' + x.slot + ' step ' + (i + 1)));
  validateShow(next);
  serializeTourShow(next);
  return next;
}
