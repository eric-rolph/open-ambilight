import { arcPalettes, artistReason } from './arcLook';
import { arcOf } from './arcPlan';
import { applyArtistOptics } from './artistOptics';
import { applyArtistPixels } from './artistPixels';
import { goboWheels } from './goboSlots';
import { instruction } from './tracking';
import type { Show } from './model';
import { patterns, type PixelKind, type PixelPattern } from './pixelLook';
import { maxCommand, planSteps } from './planSteps';
import { inserts } from './productionDirection';
import type { OpticalIntent } from './productionOptics';
import type { Proposal } from './productionScore';

export type Design = {
  surface?: PixelKind;
  replace?: boolean;
  pattern?: PixelPattern;
  backing?: Proposal['backing'];
  pixelLevel?: number;
  optic?: Exclude<OpticalIntent, 'inherit'>;
};

export function parseDesign(text: string) {
  if (/[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(text)) throw Error('Keep a design on one line.');
  const words = text.toLowerCase().trim().split(/\s+/);
  const result: Design = {};
  if (words[0] === 'matrix' || words[0] === 'strip') {
    result.surface = words.shift() as PixelKind;
    if (words.at(0) === 'replace') {
      words.shift();
      result.replace = true;
    }
  }
  const seen = new Set<string>();
  while (words.length) {
    const key = words.shift()!,
      value = words.shift();
    if (!value || seen.has(key)) throw Error('Give each design control one value.');
    seen.add(key);
    if (key === 'optic') {
      if (value === 'inherit' || !Object.hasOwn(inserts, value))
        throw Error('Choose texture, fan, halo or clear for the optic.');
      result.optic = value as Design['optic'];
      continue;
    }
    if (!result.surface) throw Error('Choose matrix or strip before the pixel controls.');
    if (key === 'pattern' && Object.hasOwn(patterns, value)) result.pattern = value as PixelPattern;
    else if (
      key === 'backing' &&
      (['follow', 'contrast'].includes(value) || Object.hasOwn(arcPalettes, value))
    )
      result.backing = value as Design['backing'];
    else if (key === 'pixels' && /^(?:[1-9]\d?|100)$/.test(value)) result.pixelLevel = +value;
    else throw Error('Choose a known pattern, backing palette or pixel level from 1 to 100.');
  }
  if (result.surface && !result.pattern && !result.backing && !result.pixelLevel)
    throw Error('Choose at least one pixel control for the surface.');
  return result;
}

export function designText(d: Design) {
  const text = [
    d.surface,
    d.replace && 'replace',
    d.pattern && 'pattern ' + d.pattern,
    d.backing && 'backing ' + d.backing,
    d.pixelLevel !== undefined && 'pixels ' + d.pixelLevel,
    d.optic && 'optic ' + d.optic,
  ]
    .filter(Boolean)
    .join(' ');
  parseDesign(text);
  return text;
}

function unpack(selected: number[], text: string) {
  if (
    selected.some((i) => !Number.isInteger(i) || i < 0 || i >= 512) ||
    new Set(selected).size !== selected.length
  )
    throw Error('Choose distinct cue numbers from 1 to 512.');
  if (/[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(text)) throw Error('Keep a design on one line.');
  const artist = /^artist\s+/i.test(text);
  const entries = text
    .replace(/^artist\s+/i, '')
    .split('|')
    .map(parseDesign);
  if (!selected.length || (entries.length !== 1 && entries.length !== selected.length))
    throw Error('Give one design for the range or one per cue separated by |.');
  const requests = new Map(selected.map((i, j) => [i, { ...entries[entries.length === 1 ? 0 : j] }]));
  return { artist, requests };
}

/** Only explicit cue numbers can be edited without resolving a selector
 * against all of the earlier commands in the draft. */
export function readDesignStep(line: string) {
  if (/[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(line) || line.length > maxCommand) return;
  const m = /^cues?\s+(\d+)(?:-(\d+))?\s+design\s+(.+)$/i.exec(line.trim());
  if (!m) return;
  const start = +m[1],
    end = +(m[2] ?? m[1]);
  if (!Number.isSafeInteger(end) || start < 1 || end < start || end > 512) return;
  try {
    return unpack(
      Array.from({ length: end - start + 1 }, (_, j) => start - 1 + j),
      m[3],
    );
  } catch {
    return;
  }
}

// Under the command length limit, never separate neighboring optics. A
// restore on the next cue would reserve the wheel for the second command.
export function designSteps(requests: ReadonlyMap<number, Design>, artist = true) {
  const lines: string[] = [];
  type Entry = [number, Design];
  function line(run: Entry[]) {
    const first = run[0][0] + 1,
      last = run[run.length - 1][0] + 1;
    const values = run.map(([, d]) => designText(d));
    return (
      'cue ' +
      first +
      (last === first ? '' : '-' + last) +
      ' design ' +
      (artist ? 'artist ' : '') +
      (values.every((v) => v === values[0]) ? values[0] : values.join(' | '))
    );
  }
  function batches(entries: Entry[], mode: 'both' | 'pixels' | 'optics') {
    for (let j = 0; j < entries.length;) {
      const start = j++;
      while (j < entries.length && entries[j][0] === entries[j - 1][0] + 1) j++;
      const run = entries.slice(start, j),
        combined = line(run);
      if (combined.length <= maxCommand) lines.push(combined);
      else if (mode === 'both') {
        batches(
          run.flatMap(([i, d]): Entry[] => (d.optic ? [[i, { optic: d.optic }]] : [])),
          'optics',
        );
        batches(
          run.filter(([, d]) => d.surface).map(([i, { optic, ...pixel }]) => [i, pixel]),
          'pixels',
        );
      } else {
        const chunks: string[] = [];
        for (let k = 0; k < run.length;) {
          const a = k++;
          while (k < run.length && line(run.slice(a, k + 1)).length <= maxCommand) k++;
          chunks.push(line(run.slice(a, k)));
        }
        // Work backwards for long optical runs. Each earlier chunk now
        // sees the next move in place and restores only unused lanes.
        lines.push(...(mode === 'optics' ? chunks.reverse() : chunks));
      }
    }
  }
  for (const i of requests.keys())
    if (!Number.isSafeInteger(i) || i < 0 || i >= 512) throw Error('Choose valid cue numbers.');
  batches(
    [...requests].sort(([a], [b]) => a - b),
    'both',
  );
  return lines.length ? planSteps(lines.join('\n')) : lines;
}

export function applyDesigns(show: Show, requests: ReadonlyMap<number, Design>, artist: boolean) {
  const optics = new Map<number, OpticalIntent>();
  let next = { ...show, cues: show.cues.slice() };
  for (const [i, design] of requests) {
    const cue = next.cues[i];
    if (!Number.isInteger(i) || !cue || cue.arc?.locked || cue.arc?.level === 0)
      throw Error('Choose an existing, unlocked cue outside blackouts. Check cue ' + (i + 1) + '.');
    const { surface, replace, optic, ...edits } = design;
    if (surface) next = applyArtistPixels(next, i, surface, edits, !!replace);
    if (optic) optics.set(i, optic);
  }
  const result = optics.size ? applyArtistOptics(next, optics) : { show: next, reviews: [] };
  // A provenance marker must not change the optical defaults of a bare cue.
  if (artist)
    for (const i of requests.keys()) {
      const cue = result.show.cues[i];
      if (cue === show.cues[i]) continue;
      result.show.cues[i] = { ...cue, arc: { ...arcOf(cue), reason: artistReason } };
    }
  return result;
}

export type DesignGuard = (final: Show) => void;

// Bind the preview to the actual cue IDs and wheel instructions, including
// the following cue. A later delete or move must not strand an insert.
function designGuard(before: Show, after: Show, requests: ReadonlyMap<number, Design>): DesignGuard {
  const slots = new Map<number, string | undefined>();
  const wheels: { i: number; fixture: string; lane: (typeof goboWheels)[number]; value: string }[] = [];
  const check = new Set<number>();
  for (const [i, d] of requests) {
    slots.set(i, after.cues[i].id);
    if (!d.optic) continue;
    slots.set(i + 1, after.cues[i + 1]?.id);
    check.add(i);
    if (after.cues[i + 1]) check.add(i + 1);
  }
  for (const i of check)
    for (const [fixture, row] of Object.entries(after.cues[i].tracking ?? {}))
      for (const lane of goboWheels) {
        const move = row[lane];
        if (!move || move === instruction(before.cues[i], fixture, lane)) continue;
        if (JSON.stringify(move) !== JSON.stringify(instruction(before.cues[i], fixture, lane)))
          wheels.push({ i, fixture, lane, value: JSON.stringify(move) });
      }
  return (final) => {
    for (const [i, id] of slots)
      if (final.cues[i]?.id !== id)
        throw Error(
          'Cue ' +
            (i + 1) +
            ' moved or disappeared. Edit the timeline before programming pixels, optics and restores.',
        );
    for (const { i, fixture, lane, value } of wheels)
      if (JSON.stringify(instruction(final.cues[i], fixture, lane)) !== value)
        throw Error(
          'A later step changed the wheel or restore at cue ' + (i + 1) + '. Revise the design step first.',
        );
  };
}

export function applyDesignCommand(show: Show, selected: number[], text: string, guards?: DesignGuard[]) {
  const { requests, artist } = unpack(selected, text);
  const { show: next, reviews } = applyDesigns(show, requests, artist);
  guards?.push(designGuard(show, next, requests));
  show.cues = next.cues;
  const count = [...requests.values()].filter((d) => d.surface).length;
  const applied = reviews.reduce((n, r) => n + r.applied, 0);
  const kept = reviews.reduce((n, r) => n + r.kept, 0);
  const restores = reviews.flatMap((r) => (r.restore ? [r.restore] : []));
  const detail = [
    count && count + ' pixel cues',
    applied && applied + ' optical edits',
    kept && kept + ' held',
    restores.length && 'Restore at cue ' + restores.join(', '),
  ]
    .filter(Boolean)
    .join(' · ');
  return { title: 'Design pixels and optics', detail, cueIndex: selected[0] };
}
