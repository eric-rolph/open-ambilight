import { validateCueStack, type Show, type Fixture } from './model';
import { editTrackingBatch, trackedSources, rowAttributes, type Edit } from './tracking';
import { guardProtectedTracking } from './trackingCommands';
import { maxCommand, maxSteps } from './planSteps';
import { isIntensityOnly } from './patch';

/** One-based Studio fixture ordinal and a normalized intensity. */
export type CueLevel = { fixture: number; value: number };

// Match the encoder. A partial RGB bank or a CMY mix without a master cannot own intensity.
export function levelMode(f: Fixture): 'Direct' | 'RGB' | undefined {
  const p = f.personality;
  if (!Number.isInteger(f.ledCount) || f.ledCount < 1) return;
  if (!p) {
    if (f.profile === 'head' || f.profile === 'dimmer') return f.ledCount === 1 ? 'Direct' : undefined;
    if (f.profile === 'rgb' || f.profile === 'rgbw') return 'RGB';
    return;
  }
  if (!p.cells || p.cells !== f.ledCount) return;
  const direct = new Set<number>(),
    rgb = new Map<number, number>();
  const white = isIntensityOnly(f);
  for (const c of p.channels) {
    const cell = c.cell ?? 0;
    if (!Number.isInteger(cell) || cell < 0 || cell > p.cells) return;
    if (c.role === 'dimmer' || (white && c.role === 'white')) direct.add(cell);
    const bit = c.role === 'red' ? 1 : c.role === 'green' ? 2 : c.role === 'blue' ? 4 : 0;
    if (bit) rgb.set(cell, (rgb.get(cell) ?? 0) | bit);
  }
  if (direct.has(0) || direct.size === p.cells) return 'Direct';
  if (
    rgb.get(0) === 7 ||
    (rgb.size === p.cells && !rgb.has(0) && [...rgb.values()].every((bits) => bits === 7))
  )
    return 'RGB';
}

export function levelBlock(s: Show, index: number) {
  if (!Number.isInteger(index) || !s.cues[index]) throw Error('Choose an existing cue for intensity edits.');
  const active = trackedSources(s.cues, index);
  return (fixture: Fixture): string | undefined => {
    if (!levelMode(fixture)) return 'No complete dimmer or RGB level mapping.';
    const row = active.get(fixture.id);
    if (row?.level?.protected) return 'Protected level. Review the source cue in Tracking.';
    if (row && rowAttributes(row).some((key) => key.startsWith('cell:') && row[key]?.value != null))
      return 'Individual cell overrides are active. Review them in Tracking.';
  };
}

function valid(edit: CueLevel) {
  return (
    edit &&
    Number.isInteger(edit.fixture) &&
    edit.fixture >= 1 &&
    edit.fixture <= 8192 &&
    Number.isFinite(edit.value) &&
    edit.value >= 0 &&
    edit.value <= 1
  );
}

export function applyCueLevels(
  s: Show,
  index: number,
  edits: readonly CueLevel[],
  owner: 'operator' | 'assistant',
): Show {
  if (!Array.isArray(edits) || !edits.length || edits.length > s.fixtures.length)
    throw Error('Choose one intensity per selected fixture.');
  if (owner !== 'operator' && owner !== 'assistant') throw Error('Choose a valid tracking owner.');
  if (new Set(s.fixtures.map((f) => f.id)).size !== s.fixtures.length)
    throw Error('Resolve duplicate fixture IDs before editing cue levels.');
  const block = levelBlock(s, index),
    ids = new Set<string>();
  const batch: Edit[] = [];
  for (const e of edits) {
    if (!valid(e) || !s.fixtures[e.fixture - 1])
      throw Error('Use an existing fixture and intensity from 0 to 100%.');
    const f = s.fixtures[e.fixture - 1];
    if (ids.has(f.id)) throw Error('Duplicate fixture ' + e.fixture + ' in cue levels.');
    ids.add(f.id);
    const reason = block(f);
    if (reason) throw Error('Fixture ' + e.fixture + ' · ' + reason);
    batch.push({ index, id: f.id, attr: 'level', operation: 'only', value: e.value, owner, protect: false });
  }
  const next = { ...s, cues: editTrackingBatch(s.cues, batch) };
  guardProtectedTracking(s, next);
  validateCueStack(next);
  return next;
}

// Preserve all six normalized places from an Eos 0.0001% edit. Never return a partial draft.
export function levelSteps(index: number, edits: readonly CueLevel[]): string[] | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= 512 || !edits.length || edits.length > 8192) return;
  const sorted = [...edits];
  if (sorted.some((e) => !valid(e))) return;
  sorted.sort((a, b) => a.fixture - b.fixture);
  if (sorted.some((e, i) => i > 0 && e.fixture === sorted[i - 1].fixture)) return;
  const prefix = 'cue ' + (index + 1) + ' levels',
    lines: string[] = [];
  let line = prefix;
  for (let i = 0; i < sorted.length; i++) {
    const { fixture: first, value } = sorted[i];
    while (sorted[i + 1]?.fixture === sorted[i].fixture + 1 && sorted[i + 1].value === value) i++;
    const last = sorted[i].fixture;
    const term =
      ' ' + first + (last === first ? '' : '-' + last) + '=' + Math.round(value * 1_000_000) / 10000;
    if (line.length + term.length > maxCommand) {
      lines.push(line);
      if (lines.length >= maxSteps) return;
      line = prefix;
    }
    line += term;
  }
  lines.push(line);
  return lines;
}

export function levelCommand(s: Show, line: string, current: number) {
  const match = /^cue\s+(current|[1-9]\d{0,2})\s+levels\s+(.+)$/i.exec(line);
  if (!match) return;
  const index = match[1].toLowerCase() === 'current' ? current : +match[1] - 1;
  const edits: CueLevel[] = [],
    seen = new Set<number>();
  for (const token of match[2].split(/\s+/)) {
    const term = /^([1-9]\d{0,3})(?:-([1-9]\d{0,3}))?=(\d{1,3}(?:\.\d{1,4})?)%?$/.exec(token);
    if (!term || +term[3] > 100)
      throw Error('Use fixture=percent or first-last=percent, from 0 to 100 with up to four decimals.');
    const first = +term[1],
      last = +(term[2] ?? term[1]),
      value = Math.round(+term[3] * 10000) / 1_000_000;
    if (first > last || last > s.fixtures.length)
      throw Error('Choose an ascending range of existing fixtures.');
    for (let fixture = first; fixture <= last; fixture++) {
      if (seen.has(fixture)) throw Error('Duplicate fixture ' + fixture + ' in cue levels.');
      seen.add(fixture);
      edits.push({ fixture, value });
    }
  }
  s.cues = applyCueLevels(s, index, edits, 'assistant').cues;
  return {
    title: 'Cue-only intensity',
    detail:
      'Cue ' +
      (index + 1) +
      ' · ' +
      edits.length +
      ' fixture' +
      (edits.length === 1 ? '' : 's') +
      (s.cues[index + 1] ? ' · restore at next cue' : ''),
    cueIndex: index,
  };
}

export function levelContext(show: Show, index: number) {
  const block = levelBlock(show, index);
  const available = show.fixtures.flatMap((f, i) => (!block(f) ? [i + 1] : []));
  const spans: string[] = [];
  for (let i = 0; i < available.length; i++) {
    if (spans.length >= 12) {
      spans.push('…');
      break;
    }
    const first = available[i];
    while (available[i + 1] === available[i] + 1) i++;
    spans.push(first === available[i] ? String(first) : first + '-' + available[i]);
  }
  return (
    'Cue-only intensity syntax "cue 12 levels 1-5=65 6=25.1234" (fixture numbers, percent 0–100, up to 4 decimals). Protected levels and cell overrides excluded. Eligible at current cue ' +
    (index + 1) +
    ': ' +
    (spans.join(', ') || 'none') +
    '. Disabled fixtures stay disabled.'
  );
}
