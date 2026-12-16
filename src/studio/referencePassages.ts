import type { Show } from './model';
import { recordEdits } from './programFields';
import type { Placement, Study } from './referenceScore';
import { readStudy, saveStudy } from './referenceFormat';
import { maxScoreSize } from './referenceTrack';

/** Cue identifiers are in source-frame order. Keep the original score available
 * for recovery even when an operator later deletes or retimes its cues. */
export type ReferencePassage = Placement & { ids: string[]; score: string; film?: string };

const endOf = (p: Placement) => +(p.start + p.length).toFixed(5);
const compact = (study: Study) => JSON.stringify({ format: 'open-ambilight/reference/1', study });
const known = new Map<string, number>();
function frameCount(score: string) {
  const cached = known.get(score);
  if (cached !== undefined) return cached;
  const clean = readStudy(score);
  // Only store the canonical score written here. In particular, no file URLs,
  // transport, provider data or arbitrary passthrough keys travel with a show.
  if (compact(clean) !== score) throw Error('Invalid saved Reference score.');
  if (known.size >= 4) known.delete(known.keys().next().value!);
  known.set(score, clean.frames.length);
  return clean.frames.length;
}

export function validatePassages(list: ReferencePassage[]) {
  const invalid = () => {
    throw Error('Invalid saved Reference passage.');
  };
  if (!Array.isArray(list) || list.length > 512) invalid();
  let end = 0;
  for (const p of list) {
    if (
      !p ||
      Object.keys(p).some((k) => !['start', 'length', 'ids', 'film', 'score'].includes(k)) ||
      !Number.isFinite(p.start) ||
      p.start < end ||
      !Number.isFinite(p.length) ||
      p.length < 0.05 ||
      endOf(p) > 86400 ||
      (p.film !== undefined && (typeof p.film !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(p.film))) ||
      !Array.isArray(p.ids) ||
      p.ids.length > 16 ||
      new Set(p.ids).size !== p.ids.length ||
      p.ids.some((id) => typeof id !== 'string' || !id.trim() || id.length > 128) ||
      typeof p.score !== 'string' ||
      p.score.length > maxScoreSize ||
      p.ids.length !== frameCount(p.score)
    )
      invalid();
    end = endOf(p);
  }
}
export function cuesInside(show: Show, place: Placement) {
  const end = endOf(place);
  return show.cues.filter((c) => c.time >= place.start && c.time < end);
}
export function overlaps(a: Placement, b: Placement) {
  return a.start < endOf(b) && b.start < endOf(a);
}

/** Draft exports must carry exactly the same programming sources as Apply.
 * Keep the uncommitted score and prior undo states free of side effects. */
export function recordedPassage(source: Show, draft: Show) {
  const next = structuredClone(draft);
  recordEdits(source, next, 'operator');
  return next;
}

/** Call after compiling the native cues, once per apply or export. */
export function embedPassage(
  show: Show,
  study: Study,
  place: Placement,
  film?: string,
  include = true,
): Show {
  const list = (show.referencePassages ?? []).filter((p) => !overlaps(place, p));
  if (include) {
    const score = compact(readStudy(saveStudy(study)));
    list.push({
      start: place.start,
      length: place.length,
      ids: cuesInside(show, place).map((c) => c.id),
      score,
      ...(film ? { film } : {}),
    });
    list.sort((a, b) => a.start - b.start);
    validatePassages(list);
  }
  const result = { ...show };
  if (list.length) result.referencePassages = list;
  else delete result.referencePassages;
  return result;
}
