import { records, reviewDesk, saveDesk, spreadsheet } from './deskExchange';
import { reviewEosTargets, saveEosTargets, scanEosTargets } from './eosTargets';
import type { Show } from './model';

type CombinedCopy = {
  label: string;
  prepare: () => { data: Uint8Array; summary: string; notes: string[] };
};

// Index all lists in one pass. Calling the full matcher once per menu entry
// would parse the entire CSV up to 4,000 times for a large multi-list export.
// scanEosTargets first validates the schema and decides which modes exist.
function eligibility(bytes: Uint8Array, cueCount: number) {
  let section = '';
  const header = new Map<string, number>();
  const timing: number[] = [];
  const byList = new Map<number, { numbered: boolean; detailed: boolean }>();
  for (const row of records(spreadsheet(bytes).text)) {
    const marker = /^(START|END)_([A-Z][A-Z0-9_]*)$/i.exec(row[0].text);
    if (marker && !row.some((cell, i) => i && cell.text)) {
      const tag = marker[2].toUpperCase();
      if (marker[1].toUpperCase() === 'START') {
        if (section) return;
        section = tag;
      } else {
        if (section !== tag) return;
        section = '';
      }
      continue;
    }
    if (section !== 'TARGETS') continue;
    if (!header.size) {
      row.forEach((cell, i) => {
        const field = cell.text.toUpperCase();
        header.set(field, i);
        if (
          field !== 'TIME_DATA' &&
          field !== 'DURATION' &&
          /TIME|DELAY|TRIGGER|DURATION|FADE|TIMING|WAIT|FOLLOW|SMPTE/.test(field)
        )
          timing.push(i);
      });
      continue;
    }
    const value = (key: string) => row[header.get(key)!]?.text;
    if (value('TARGET_TYPE') !== '1' || value('PART_NUMBER')) continue;
    const id = Number(value('TARGET_LIST_NUMBER')),
      number = Number(value('TARGET_ID'));
    const status = byList.get(id) ?? { numbered: true, detailed: false };
    if (!Number.isInteger(number) || number > cueCount) status.numbered = false;
    // Extra vendor-specific timing fields are opaque. Never offer the optional
    // duration rewrite for a row carrying one, even on older Eos templates.
    if (timing.some((i) => row[i]?.text)) status.detailed = true;
    byList.set(id, status);
  }
  if (!section) return byList;
}

function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((n, i) => n === b[i]);
}

/** Offer copy-only combinations alongside the independent domain actions.
 * Neither half is downloadable until both writers and the reopen checks pass. */
export function combinedEos(show: Show, bytes: Uint8Array): CombinedCopy[] {
  try {
    const targets = scanEosTargets(bytes, show);
    if (!targets?.hasPatch) return [];
    const patch = reviewDesk(show, bytes);
    const lists = eligibility(bytes, show.cues.length);
    if (!lists) return [];
    return targets.tracks.flatMap((track) => {
      const list = lists.get(Number(track.listId));
      const fades = track.fades;
      if (
        !list ||
        (track.follows && !track.writesFollow) ||
        (track.byOrder ? track.count !== show.cues.length : !list.numbered) ||
        (fades && list.detailed)
      )
        return [];
      return [
        {
          label: 'Patch + cue fields · ' + track.name,
          prepare: () => {
            const cue = reviewEosTargets(show, bytes, track.name);
            const withCues = saveEosTargets(show, bytes, track.name);
            const data = saveDesk(show, withCues);
            // A reverse ordering must give identical bytes. Check the final copy
            // with the original matchers, allowing intentionally retained blanks.
            if (
              !same(data, saveEosTargets(show, saveDesk(show, bytes), track.name)) ||
              reviewDesk(show, data).changed ||
              !same(data, saveEosTargets(show, data, track.name))
            )
              throw Error(
                'The combined Eos revision did not reopen consistently. Review each section separately.',
              );
            const notes = [
              ...targets.warnings,
              ...cue.warnings,
              'Merge only the reviewed patch and selected cue fields into an offline copy. Check every fixture mode and address.',
              ...patch.warnings.filter(
                (w) => !w.startsWith('Only addresses') && !w.startsWith('Other sections'),
              ),
              track.follows
                ? 'Only existing F-seconds intervals with timed Studio triggers change. Fades and recorded levels stay in place.'
                : fades
                  ? 'Only eligible matching TIME_DATA and DURATION pairs change. Detailed timing and recorded levels stay in the file.'
                  : 'All fades, detailed timing and recorded levels remain unchanged.',
            ];
            return {
              data,
              summary:
                cue.rows +
                ' parent cues matched · ' +
                patch.rows +
                ' channels matched · ' +
                patch.changed +
                ' addresses revised' +
                (track.byOrder ? ' · Verify row order' : ''),
              notes,
            };
          },
        },
      ];
    });
  } catch {
    // The separate patch and target reviews retain their own diagnostics.
    return [];
  }
}
