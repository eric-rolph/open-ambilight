import { audienceRevision, defaultRecords } from './audienceRecords';
import { type Show } from './model';
import { fxKinds } from './fx';
import { getClock, atCode, rateName } from './syncClock';

export const dispositions = ['Needs review', 'Revise preview', 'Omit from brief', 'Discussed'] as const;
export type Direction = { owner: string; note: string; status: (typeof dispositions)[number] };
export const blankDirection = (): Direction => ({ owner: '', note: '', status: 'Needs review' });
export type Directions = Map<string, Direction>;
export const reviewTeams = ['All', 'Laser', 'Pyro', 'Other FX'] as const;
type Team = (typeof reviewTeams)[number];
export const boundary =
  'Simulation only. No device instructions, firing data, exposure assessment or clearance.';
const line = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ');
export const specialistRevision = (show: Show) =>
  audienceRevision(show, show.audienceRecords ?? defaultRecords());

export function specialistRows(show: Show) {
  const clock = getClock(show);
  const rows = (show.effects ?? [])
    .map((clip, index) => {
      const { kind, start, duration, id, enabled, intensity, name } = clip;
      const cue = show.cues.findLastIndex((c) => c.time <= start);
      const team =
        kind === 'laser'
          ? 'Laser'
          : kind === 'flame' || kind === 'spark' || kind === 'firework'
            ? 'Pyro'
            : 'Other FX';
      return {
        id,
        index,
        team,
        kind: fxKinds[kind],
        name: line(name),
        start,
        end: start + duration,
        visible: enabled && intensity > 0,
        overlaps: 0,
        when: atCode(clock, start) + ' – ' + atCode(clock, start + duration),
        cue: cue < 0 ? 'Before cue 1' : cue + 1 + ' · ' + line(show.cues[cue].name),
      };
    })
    .sort((a, b) => a.start - b.start || a.index - b.index);
  // Sorted half-open intervals. Count temporal overlaps only, including fades.
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i];
    if (!a.visible) continue;
    for (let j = i + 1; j < rows.length && rows[j].start < a.end - 1e-9; j++) {
      const b = rows[j];
      if (b.visible) {
        a.overlaps++;
        b.overlaps++;
      }
    }
  }
  return rows;
}
const format = 'open-ambilight/rehearsal-notes/1';
function checkEntry(d: Direction) {
  if (
    !d ||
    typeof d !== 'object' ||
    Object.keys(d).sort().join() !== 'note,owner,status' ||
    typeof d.owner !== 'string' ||
    d.owner.length > 100 ||
    line(d.owner) !== d.owner ||
    typeof d.note !== 'string' ||
    d.note.length > 400 ||
    line(d.note) !== d.note ||
    !dispositions.includes(d.status)
  )
    throw Error('Check the owner, note and review state.');
  if (d.status === 'Discussed' && (!d.owner.trim() || !d.note.trim()))
    throw Error('Add an owner and discussion note before marking a clip discussed.');
}
// A project-bound notes file for editorial review. No effect parameters or playback clock.
export function saveDirections(show: Show, revision: string, notes: Directions) {
  if (!/^[a-f0-9]{64}$/.test(revision)) throw Error('Wait for the production revision.');
  const ids = new Set((show.effects ?? []).map((c) => c.id));
  const entries = Array.from(notes, ([id, d]) => {
    if (!ids.has(id)) throw Error('Unknown effect.');
    checkEntry(d);
    return [id, d];
  });
  return JSON.stringify({ format, revision, entries }, null, 2);
}

export function readDirections(show: Show, revision: string, text: string): Directions {
  const packet = JSON.parse(text);
  const rows = show.effects ?? [];
  if (
    packet?.format !== format ||
    Object.keys(packet).sort().join() !== 'entries,format,revision' ||
    !Array.isArray(packet.entries) ||
    packet.entries.length > rows.length
  )
    throw Error('Choose a Studio rehearsal notes file.');
  if (!/^[a-f0-9]{64}$/.test(revision) || packet.revision !== revision)
    throw Error(
      'Different production revision. Review changes with the specialist before transferring notes.',
    );
  const ids = new Set(rows.map((c) => c.id));
  const notes: Directions = new Map();
  for (const pair of packet.entries) {
    if (!Array.isArray(pair) || pair.length !== 2 || !ids.has(pair[0]) || notes.has(pair[0]))
      throw Error('Missing, duplicate or unfamiliar effect ID.');
    checkEntry(pair[1]);
    notes.set(pair[0], pair[1]);
  }
  return notes;
}

function scopedRows(show: Show, team: Team) {
  if (!reviewTeams.includes(team)) throw Error('Select a review team.');
  return specialistRows(show).filter((r) => team === 'All' || r.team === team);
}

export function teamDirections(show: Show, revision: string, notes: Directions, team: Team) {
  const selected: Directions = new Map();
  for (const { id } of scopedRows(show, team)) {
    const d = notes.get(id);
    if (d) selected.set(id, d);
  }
  return saveDirections(show, revision, selected);
}

export type MergeChoice = 'local' | 'incoming';
const equal = (a: Direction, b: Direction) => a.status === b.status && a.owner === b.owner && a.note === b.note;

/** Preview all incoming records against one snapshot. Each clip is atomic:
 * never associate a discussion status with another person's note. */
export function mergeDirections(show: Show, revision: string, local: Directions, text: string, team: Team) {
  const incoming = readDirections(show, revision, text);
  const before = structuredClone(local);
  const changes: {
    row: ReturnType<typeof specialistRows>[number]; current: Direction; value: Direction; conflict: boolean;
  }[] = [];
  let skipped = incoming.size, unchanged = 0;
  for (const row of scopedRows(show, team)) {
    const value = incoming.get(row.id);
    if (!value) continue;
    skipped--;
    const current = before.get(row.id) ?? blankDirection();
    if (equal(value, current) || equal(value, blankDirection())) {
      unchanged++;
      continue;
    }
    changes.push({ row, current, value, conflict: !equal(current, blankDirection()) });
  }
  const conflicts = changes.filter((c) => c.conflict).length;
  return {
    changes, conflicts, unchanged, skipped,
    apply(choices: ReadonlyMap<string, MergeChoice>) {
      if (local.size !== before.size || [...before].some(([id, d]) => !local.has(id) || !equal(local.get(id)!, d)))
        throw Error('Local notes changed. Reopen the merge preview.');
      const next = new Map(local);
      for (const { row, conflict, value } of changes) {
        const choice = conflict ? choices.get(row.id) : 'incoming';
        if (choice === 'incoming') next.set(row.id, value);
        else if (choice !== 'local') throw Error('Resolve every conflict before applying.');
      }
      return next;
    },
  };
}

export function reviewBrief(show: Show, revision: string, notes: Directions) {
  saveDirections(show, revision, notes);
  const rows = specialistRows(show);
  const clock = getClock(show);
  const lines = [
    'REHEARSAL DISCUSSION   /   ' + line(show.name),
    boundary,
    'Revision ' + revision,
    'Timeline windows · ' + rateName(clock.rate) + ' fps · starting ' + atCode(clock, 0),
    'Only the preview is described. Cue holds and live changes may change timing.',
    'Overlaps count other visible preview clips, including omissions. They say nothing about physical conflicts.',
  ];
  for (const team of ['Laser', 'Pyro', 'Other FX']) {
    const group = rows.filter((r) => r.team === team);
    lines.push('', team.toUpperCase() + '   /   ' + group.length + ' clips');
    for (const r of group) {
      const d = notes.get(r.id) ?? blankDirection();
      if (d.status === 'Omit from brief') {
        lines.push('FX ' + (r.index + 1) + ' omitted from discussion. Preview unchanged.');
        continue;
      }
      lines.push(
        'FX ' +
          (r.index + 1) +
          '   ' +
          r.kind +
          '   ' +
          r.name +
          '   ' +
          (r.visible ? r.when : 'Muted or zero level'),
        '   Cue ' +
          r.cue +
          '   /   ' +
          r.overlaps +
          ' overlaps   /   ' +
          d.status +
          '   /   ' +
          (d.owner.trim() || 'Unassigned'),
        '   ' + (d.note.trim() || 'No notes'),
      );
    }
  }
  return lines.join('\n') + '\n';
}
