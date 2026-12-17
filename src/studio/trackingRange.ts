import type { Cue, Fixture } from './model';
import { matchingDetent, isWheel } from './goboSlots';
import { transferSignature } from './transferHistory';
import {
  cellAttribute, editTrackingBatch, trackingIssue, instruction, trackLabel, validAttribute, type Edit, type Instruction,
} from './tracking';

type RangeEdit = Omit<Edit, 'owner' | 'id' | 'keys'> & {
  owner?: Edit['owner'];
  fixture: number; // zero-based editor focus
  fixtures: string; // one-based patch numbers in explicit fan order
  cells?: string;
  end?: number;
};
const maxTargets = 8192;

function numbers(text: string, limit: number, label: string) {
  const values = new Set<number>();
  for (const token of text.split(',')) {
    const m = /^\s*([1-9]\d*)\s*(?:[-–]\s*([1-9]\d*))?\s*$/.exec(token);
    if (!m) throw Error('Enter ' + label + ' numbers or ranges like 1-8, 12.');
    const a = +m[1], b = +(m[2] ?? m[1]);
    if (Math.max(a, b) > limit) throw Error('Choose ' + label + ' numbers from 1 to ' + limit + '.');
    const step = a <= b ? 1 : -1;
    for (let n = a; ; n += step) {
      if (values.has(n)) throw Error('Repeated ' + label + ' ' + n + '.');
      values.add(n);
      if (values.size > maxTargets) throw Error('Choose up to 8,192 targets per range edit.');
      if (n === b) break;
    }
  }
  return [...values];
}

/** Equal entry values alone do not mean the two paths have the same output. */
export function sameTrackedValue(a?: Instruction, b?: Instruction) {
  return a === b || !!a && !!b && a.value === b.value && (
    a.keys === b.keys || !!a.keys && !!b.keys && a.keys.length === b.keys.length &&
    a.keys.every((k, i) => k.time === b.keys![i].time && k.value === b.keys![i].value)
  );
}

export function sameInstruction(a?: Instruction, b?: Instruction) {
  return a === b || !!a && !!b && sameTrackedValue(a, b) && a.kind === b.kind &&
    a.owner === b.owner && a.protected === b.protected &&
    (a.transfers === b.transfers || transferSignature(a) === transferSignature(b));
}

/** Build an atomic draft. Expansion produces ordinary sparse moves so
 * tracking, AI protection, export and playback use the same source of truth. */
export function editTrackingRange(cues: Cue[], fixtures: Fixture[], request: RangeEdit) {
  if (Object.hasOwn(request, 'keys')) throw Error('Edit keyframes on a single fixture before applying a range.');
  const { index, attr, value, operation, protect, end } = request;
  if (!validAttribute(attr)) throw Error('Choose a valid tracking attribute or one-based cell.');
  if (request.cells !== undefined && !attr.startsWith('cell:'))
    throw Error('Choose cell level or color to edit a range of emitters.');
  if (!Number.isInteger(index) || !cues[index]) throw Error('Select a fixture and cue.');
  const source = fixtures[request.fixture];
  const targets = numbers(request.fixtures, fixtures.length, 'fixture');
  if (!source || !targets.includes(request.fixture + 1))
    throw Error('Include the selected fixture ' + (request.fixture + 1) + ' in the range.');
  const cell = attr.startsWith('cell:') ? +attr.split(':')[1] : 0;
  const cells = cell ? numbers(request.cells ?? String(cell), source.ledCount, 'cell') : [0];
  if (!cells.includes(cell)) throw Error('Include the selected cell ' + cell + ' in the range.');
  const count = targets.length * cells.length;
  if (count > maxTargets) throw Error('Choose up to 8,192 targets per range edit.');
  const field = attr.endsWith('level') ? 'level' : 'color';
  const write = operation === 'track' || operation === 'only';
  if (end !== undefined && (!write || typeof value !== 'number' || !Number.isFinite(end) || count < 2))
    throw Error('To fan a value, enter an end value and choose at least two targets.');

  const edits: Edit[] = [];
  for (const n of targets) {
    const f = fixtures[n - 1];
    for (const c of cells) {
      const key = c ? cellAttribute(c, field) : attr;
      const target = 'Fixture ' + n + (c ? ' · Cell ' + c : '') + ' · ';
      let next = write ? value : undefined;
      if (write && isWheel(key) && typeof next === 'string' && f !== source) {
        const slot = matchingDetent(source, f, key, next);
        if (!slot) throw Error(target + 'Choose the same product with a matching wheel and drive.');
        next = slot;
      }
      if (end !== undefined && typeof next === 'number') {
        const i = edits.length;
        if (i) next = i === count - 1 ? end : +(next + (end - next) * i / (count - 1)).toFixed(6);
      }
      if (operation === 'clear') {
        if (!instruction(cues[index], f.id, key)) throw Error(target + 'No instruction here to clear.');
      } else {
        if (operation === 'block') {
          let prior: Instruction | undefined;
          for (let i = index; i >= 0 && !prior; i--) prior = instruction(cues[i], f.id, key);
          if (!prior) throw Error(target + 'Track a value before blocking it.');
          next = prior.value ?? undefined;
        }
        const issue = trackingIssue(f, key, next);
        if (issue) throw Error(target + issue);
      }
      edits.push({ index, id: f.id, attr: key, value: next, operation, owner: request.owner ?? 'operator', protect });
    }
  }
  const result = editTrackingBatch(cues, edits);
  let changed = 0, restores = 0;
  const samples = [];
  for (const [i, e] of edits.entries()) {
    const current = instruction(result[index], e.id, e.attr);
    const restored = !sameInstruction(instruction(cues[index + 1], e.id, e.attr), instruction(result[index + 1], e.id, e.attr));
    if (restored) restores++;
    if (restored || !sameInstruction(current, instruction(cues[index], e.id, e.attr))) changed++;
    if (i === 0 || i === count - 1 || (count > 2 && i === Math.floor((count - 1) / 2))) {
      const target = 'F' + targets[Math.floor(i / cells.length)] + (cell ? ' · C' + cells[i % cells.length] : '');
      const label = !current ? 'Cleared' : current.value === null ? 'Released' : trackLabel(current, e.attr);
      samples.push(target + ' ' + label);
    }
  }
  return { cues: result, changed, count, restores, samples };
}
