import { cadCandidate } from './cadReplacements';
import { fixtureNumbers, resolveMask, type Show } from './model';
import { factory } from './patchCommands';
import { EvidenceError } from './replayInput';

import { modeLine, type ModeChoice } from './modeLimits';
export type { ModeChoice };

export function modeSelection(show: Show, selection: string) {
  if (!selection || selection.length > 192 || !/^[\d, -]+$/.test(selection))
    throw new EvidenceError('Enter fixture numbers or ranges such as 1, 4-8.');
  let ids: string[];
  try { ids = resolveMask(selection, show.fixtures); }
  catch { throw new EvidenceError('Enter ascending fixture numbers or ranges from 1 to ' + show.fixtures.length + '.'); }
  const wanted = new Set(ids);
  const indices = show.fixtures.flatMap((f,i) => wanted.has(f.id) ? [i] : []);
  const mask = fixtureNumbers(ids, show.fixtures).replaceAll(' ', '');
  if (!indices.length || mask.length > 192) throw new EvidenceError('Use a shorter fixture selection.');
  return { indices, mask };
}

export function modeStep(show: Show, { selection, key, maxSlots, keepFine }: ModeChoice) {
  const { indices, mask } = modeSelection(show, selection);
  if (!factory.some(p => p.catalog === key)) throw new EvidenceError('Choose a listed factory mode.');
  const line = modeLine({selection:mask,key,maxSlots,keepFine});
  return { indices, line, key };
}

// A shortlist only. The entire patch, linked presets and playback programming
// must still be checked by the full review before the mode can be proposed.
export function modeChoices(show: Show, selection: string) {
  const { indices, mask } = modeSelection(show, selection);
  const units = indices.map(i => show.fixtures[i]);
  const options = factory.map(p => {
    const changed = units.filter(f => f.personality?.catalog !== p.catalog);
    const sameProduct = units.every(f => f.personality?.manufacturer === p.manufacturer && f.personality.name === p.name);
    let fit: 'candidate' | 'current' | 'check' = changed.length ? 'candidate' : 'current';
    // Probe one representative. Even two identical models can have different
    // calibrations or edited home values in a particular rig.
    if (changed.length) {
      try { cadCandidate(changed[0],p); }
      catch { fit = 'check'; }
    }
    return { key:p.catalog!, product:p.manufacturer+' '+p.name, mode:p.mode, cells:p.cells,
      channels:p.channels.length, sameProduct, fit, changed:changed.length };
  });
  const rank = { candidate:0, check:1, current:2 };
  options.sort((a,b) => rank[a.fit]-rank[b.fit] || Number(b.sameProduct)-Number(a.sameProduct) ||
    a.product.localeCompare(b.product,'en') || a.channels-b.channels);
  return { selection:mask, selected:units.length, options,
    scope:'Candidate checks the first changing fixture only. Review each intended mode against the entire selection and patch.' };
}

export function verifyModeDraft(before: Show, muted: Show, choice: ModeChoice) {
  const {indices,key} = modeStep(before,choice);
  const ids = new Set(indices);
  let changed = 0;
  const conflict = () => new EvidenceError('The reviewed fixtures or patch changed. Check the current draft again.');
  if (before.fixtures.length !== muted.fixtures.length) throw conflict();
  before.fixtures.forEach((unit,i) => {
    const after = muted.fixtures[i];
    if (after?.id !== unit.id || unit.dmxUniverse !== after.dmxUniverse || unit.dmxChannel !== after.dmxChannel)
      throw conflict();
    if (ids.has(i) && unit.personality?.catalog !== key) {
      if (after.personality?.catalog !== key || after.enabled || after.ledCount !== unit.ledCount) throw conflict();
      changed++;
    } else if (after.enabled !== unit.enabled || after.personality?.catalog !== unit.personality?.catalog) throw conflict();
  });
  if (!changed) throw conflict();
  return indices;
}
